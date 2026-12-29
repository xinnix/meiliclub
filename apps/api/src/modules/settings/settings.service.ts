import { BadRequestException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { llmEndpointHost } from '../../shared/utils/llm-endpoint';
import {
  DERIVED_SETTINGS,
  SETTING_GROUPS,
  SETTING_KEY_ALIASES,
  SETTING_KEY_FALLBACKS,
  SettingFieldDef,
  SettingFieldView,
} from '@meiliclub/shared';

interface CachedSetting {
  value: string;
  isSecret: boolean;
}

/**
 * 平台参数服务 —— SystemSetting 表的内存缓存读取层。
 *
 * 读取优先级（同步 get，依赖启动时预加载缓存）：
 *   1. 数据库 SystemSetting
 *   2. 环境变量
 *   3. 派生值（由 PUBLIC_API_URL 生成回调 URL 等）
 *
 * 写入（setMany）后 reload 缓存并递增 version，
 * 构造期读配置的服务（如微信支付 SDK）以 version 判断是否需要重建。
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly logger = new Logger(SettingsService.name);
  private cache = new Map<string, CachedSetting>();
  private version = 0;
  private loaded = false;
  private loading: Promise<void> | null = null;

  /** 启动重试参数（实例字段便于测试覆写）：DB 晚于 API 就绪（如容器重启顺序）的竞态兑现 */
  onInitRetryAttempts = 4;
  onInitRetryBackoffMs = 2_000;
  /** 加载失败后 get() 触发后台重载的最小间隔（自愈节流） */
  private static readonly LAZY_RELOAD_INTERVAL_MS = 5_000;
  private lastLazyReloadAt = 0;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    for (let attempt = 1; attempt <= this.onInitRetryAttempts; attempt++) {
      try {
        await this.reload();
        return;
      } catch (e) {
        if (attempt === this.onInitRetryAttempts) {
          // 配置表不可用不阻断启动（env 兜底仍然有效）；DB 可达后由懒重载自愈
          this.logger.warn(
            `SystemSetting 加载失败（已重试 ${attempt} 次），先走环境变量兜底，DB 可达后自动重载: ` +
              `${e instanceof Error ? e.message : e}`,
          );
          return;
        }
        await new Promise((r) => setTimeout(r, attempt * this.onInitRetryBackoffMs));
      }
    }
  }

  /** 全量拉取 DB → 内存缓存；每次写入后调用（version +1） */
  async reload(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const rows = await this.prisma.systemSetting.findMany();
      const next = new Map<string, CachedSetting>();
      for (const row of rows) {
        if (row.value !== null) {
          next.set(row.key, { value: row.value, isSecret: row.isSecret });
        }
      }
      this.cache = next;
      this.version++;
      this.loaded = true;
    })();
    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }

  /** 配置版本号：写入后 +1，懒初始化服务据此检测变更 */
  getVersion(): number {
    return this.version;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  /** 同步读取：DB → env → 派生 → 回退链 → undefined */
  get(key: string): string | undefined {
    this.scheduleLazyReload();
    const k = this.resolveKey(key);
    const row = this.cache.get(k);
    if (row && row.value !== '') return row.value;

    // 注意：这里直接读 process.env 而非 ConfigService，
    // 因为 ConfigService 在本模块中被覆写为 DB 优先，走它会形成回环
    const envVal = process.env[k];
    if (envVal !== undefined && envVal !== '') return envVal;

    const derivedFn = DERIVED_SETTINGS[k];
    if (derivedFn) {
      const base = this.get('PUBLIC_API_URL');
      if (base) return derivedFn(base.replace(/\/+$/, ''));
    }

    // 单应用部署：影子 Secret / 客服回调凭据未配置时回退主应用配置
    const fallbackKey = SETTING_KEY_FALLBACKS[k];
    if (fallbackKey) return this.get(fallbackKey);
    return undefined;
  }

  /** 值的实际来源（供配置页展示） */
  getSource(key: string): 'db' | 'env' | 'derived' | 'none' {
    this.scheduleLazyReload();
    const k = this.resolveKey(key);
    const row = this.cache.get(k);
    if (row && row.value !== '') return 'db';
    const envVal = process.env[k];
    if (envVal !== undefined && envVal !== '') return 'env';
    if (DERIVED_SETTINGS[k] && this.get('PUBLIC_API_URL')) return 'derived';
    const fallbackKey = SETTING_KEY_FALLBACKS[k];
    if (fallbackKey) return this.getSource(fallbackKey);
    return 'none';
  }

  /**
   * 保存一组配置（按分组目录白名单过滤）。
   * isSecret 字段传空串/undefined/null = 留空不修改；derivedOnly 字段不落库。
   * clearKeys 中的 key 直接删除已存值（恢复 SETTING_KEY_FALLBACKS 软回退继承）；
   * 只允许清除**本组**内已登记的非 derivedOnly 字段——越组删除是越权（如持 kf:update 删主应用 Secret），抛错。
   * 清除优先于 values 写入。
   */
  async setMany(
    group: string,
    values: Record<string, string | null | undefined>,
    clearKeys: string[] = [],
  ): Promise<void> {
    const groupDef = SETTING_GROUPS.find((g) => g.key === group);
    if (!groupDef) throw new BadRequestException(`未知的配置分组: ${group}`);

    const groupKeys = new Set(groupDef.fields.filter((f) => !f.derivedOnly).map((f) => f.key));
    const clearSet = new Set<string>();
    for (const key of clearKeys) {
      if (!groupKeys.has(key)) {
        throw new BadRequestException(`配置项 ${key} 不属于分组 ${group}，禁止跨组清除`);
      }
      clearSet.add(this.resolveKey(key));
    }

    this.validatePaymentCombination(group, values, clearSet);

    const writes = Object.entries(values)
      .filter(
        ([key, value]) =>
          groupKeys.has(key) &&
          !clearSet.has(this.resolveKey(key)) &&
          value !== null &&
          value !== undefined &&
          value !== '',
      )
      .map(([key, value]) => {
        const field = groupDef.fields.find((f) => f.key === key)!;
        return this.prisma.systemSetting.upsert({
          where: { key },
          update: { value: value as string, isSecret: field.isSecret, group },
          create: { key, value: value as string, isSecret: field.isSecret, group },
        });
      });

    // deleteMany（而非 delete）：目标行可能本就不存在（env-only / 未配置过），静默通过
    const deletes =
      clearSet.size > 0
        ? [this.prisma.systemSetting.deleteMany({ where: { key: { in: [...clearSet] } } })]
        : [];

    if (writes.length > 0 || deletes.length > 0) {
      await this.prisma.$transaction([...writes, ...deletes]);
    }
    await this.reload();
    this.logger.log(
      `配置分组 ${group} 已更新（写入 ${writes.length} 项 / 清除 ${clearSet.size} 项），version=${this.version}`,
    );
  }

  /**
   * 支付 / 分账跨组保存校验（在落库前基于「本次写入 + 清除 + 现有生效值」计算合并结果）：
   *   - PROFIT_SHARING_ENABLED=true 必须 WX_PAY_MODE=partner；
   *   - WX_PAY_MODE=partner 且 WX_PAY_BRAND_SHARING_ENABLED=true 时，
   *     WX_PAY_SP_BRAND_MCH_NAME 与 WX_PAY_SUB_MCH_ID 必填。
   * 仅在保存这三个相关分组时校验，避免阻断无关分组的保存。
   */
  private validatePaymentCombination(
    group: string,
    values: Record<string, string | null | undefined>,
    clearSet: Set<string>,
  ): void {
    if (!['wepay', 'wepay_sp', 'profit_sharing'].includes(group)) return;
    // 分账手续费率：仅接受 0–10000 整数 bps（留空/清除走默认值 60）
    if (group === 'wepay' && !clearSet.has('PROFIT_SHARING_FEE_BPS')) {
      const feeRaw = values['PROFIT_SHARING_FEE_BPS'];
      if (feeRaw !== null && feeRaw !== undefined && String(feeRaw).trim() !== '') {
        const feeText = String(feeRaw).trim();
        const feeNum = Number(feeText);
        if (!/^\d+$/.test(feeText) || feeNum > 10000) {
          throw new BadRequestException('分账手续费率须为 0–10000 之间的整数（bps，60 = 0.6%）');
        }
      }
    }
    const effective = (key: string): string => {
      if (clearSet.has(key)) return '';
      const incoming = values[key];
      if (incoming !== null && incoming !== undefined && incoming !== '') {
        return String(incoming).trim();
      }
      return (this.get(key) ?? '').trim();
    };
    const mode = effective('WX_PAY_MODE').toLowerCase() === 'partner' ? 'partner' : 'direct';
    const brandSharing = effective('WX_PAY_BRAND_SHARING_ENABLED').toLowerCase() === 'true';
    const profitEnabled = effective('PROFIT_SHARING_ENABLED').toLowerCase() === 'true';

    if (profitEnabled && mode !== 'partner') {
      throw new BadRequestException(
        'PROFIT_SHARING_ENABLED=true 仅支持 WX_PAY_MODE=partner（服务商模式），请先将支付接入模式切换为 partner',
      );
    }
    if (mode === 'partner' && brandSharing) {
      const missing: string[] = [];
      if (!effective('WX_PAY_SUB_MCH_ID')) missing.push('品牌主商户号（WX_PAY_SUB_MCH_ID）');
      if (!effective('WX_PAY_SP_BRAND_MCH_NAME')) {
        missing.push('品牌（服务商）商户全称（WX_PAY_SP_BRAND_MCH_NAME）');
      }
      if (missing.length > 0) {
        throw new BadRequestException(
          `开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）时必填：${missing.join('、')}`,
        );
      }
    }
  }

  /** 某分组的脱敏视图（配置页展示用，敏感值永不回传明文）；动态下拉字段就地填充 options */
  async getGroupView(group: string): Promise<SettingFieldView[]> {
    const groupDef = SETTING_GROUPS.find((g) => g.key === group);
    if (!groupDef) throw new BadRequestException(`未知的配置分组: ${group}`);
    const dynamicOptions = await this.loadDynamicOptions(groupDef.fields);
    const views = groupDef.fields.map((f) => this.fieldView(f, dynamicOptions));
    // 「对话默认接入」附场景绑定统计：Agent 配置页单独绑定接入会压住默认（specific beats general），
    // 前端据此提示「修改本项仅影响未绑定场景」，避免改了默认却「看不到效果」的困惑
    if (groupDef.key === 'llm') {
      const target = views.find((v) => v.key === 'LLM_DEFAULT_CONFIG_ID');
      if (target) {
        const [total, bound] = await Promise.all([
          this.prisma.agentProfile.count(),
          this.prisma.agentProfile.count({ where: { llmConfigId: { not: null } } }),
        ]);
        target.sceneBinding = { total, bound };
      }
    }
    return views;
  }

  /**
   * 动态下拉来源（optionsFrom）：一次查询填充该组全部动态字段。
   * 停用接入保留在选项中并标注后缀——否则已配置值在下拉里「消失」，页面上无从解读。
   */
  private async loadDynamicOptions(
    fields: SettingFieldDef[],
  ): Promise<Map<string, { label: string; value: string }[]>> {
    const map = new Map<string, { label: string; value: string }[]>();
    if (!fields.some((f) => f.optionsFrom === 'llmConfig')) return map;
    const rows = await this.prisma.llmConfig.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, model: true, enabled: true, apiUrl: true },
    });
    map.set(
      'llmConfig',
      rows.map((r) => ({
        value: r.id,
        // host 提示防环境错配：dev 专用的本机接入（localhost）在生产的下拉里一眼可辨
        label: `${r.name}（${r.enabled ? r.model : '已停用'} · ${llmEndpointHost(r.apiUrl)}）`,
      })),
    );
    return map;
  }

  private fieldView(
    f: SettingFieldDef,
    dynamicOptions: Map<string, { label: string; value: string }[]>,
  ): SettingFieldView {
    const source = this.getSource(f.key);
    const isSet = source !== 'none';
    const view: SettingFieldView = {
      key: f.key,
      label: f.label,
      type: f.type,
      isSecret: f.isSecret,
      derivedOnly: !!f.derivedOnly,
      isSet,
      source,
      options: f.optionsFrom ? dynamicOptions.get(f.optionsFrom) : f.options,
      defaultValue: f.defaultValue,
      requiresRestart: f.requiresRestart,
      help: f.help,
      placeholder: f.placeholder,
    };
    // 软回退继承信息：key 在 FALLBACKS 时返回，UI 据此区分「继承中」与「独立配置」
    // （isSet/source/maskedValue 走回退链展示的是继承目标的生效值——功能可用性口径保持不变）
    const fallbackKey = SETTING_KEY_FALLBACKS[f.key];
    if (fallbackKey) {
      const selfSet = this.getSelfSource(f.key) !== 'none';
      const active = !selfSet && this.get(fallbackKey) !== undefined;
      view.selfSet = selfSet;
      view.inherit = {
        fromKey: fallbackKey,
        fromLabel: this.findFieldDef(fallbackKey)?.label ?? fallbackKey,
        active,
        ...(active && f.isSecret ? { maskedValue: this.maskValue(this.get(f.key)!) } : {}),
      };
    }
    if (!isSet) return view;

    const raw = this.get(f.key)!;
    if (f.isSecret) {
      view.maskedValue = this.maskValue(raw);
    } else {
      view.value = raw;
    }
    return view;
  }

  /** 自身来源（不含软回退继承与派生）：供 UI 区分「继承中」与「独立配置」 */
  private getSelfSource(key: string): 'db' | 'env' | 'none' {
    this.scheduleLazyReload();
    const k = this.resolveKey(key);
    const row = this.cache.get(k);
    if (row && row.value !== '') return 'db';
    const envVal = process.env[k];
    if (envVal !== undefined && envVal !== '') return 'env';
    return 'none';
  }

  /** 全目录按 key 找字段定义（跨组；继承目标、清除校验用） */
  private findFieldDef(key: string): SettingFieldDef | undefined {
    for (const g of SETTING_GROUPS) {
      const field = g.fields.find((x) => x.key === key);
      if (field) return field;
    }
    return undefined;
  }

  /** 掩码：前 4 位 + ****（与 WecomConfigService 脱敏规则一致） */
  private maskValue(value: string): string {
    if (value.length <= 4) return '****';
    return `${value.slice(0, 4)}****`;
  }

  /**
   * 启动加载失败后的自愈：从未成功加载过时，节流触发一次后台重载。
   * 不阻塞同步读取（调用方继续拿 env 兜底值），重载失败静默——下个节流窗口再试。
   * 场景：API 先于 DB 就绪启动（容器重启竞态），此前缓存永远为空导致全链路配置丢失。
   */
  private scheduleLazyReload(): void {
    if (this.loaded) return;
    const now = Date.now();
    if (now - this.lastLazyReloadAt < SettingsService.LAZY_RELOAD_INTERVAL_MS) return;
    this.lastLazyReloadAt = now;
    void this.reload().catch(() => undefined);
  }

  private resolveKey(key: string): string {
    return SETTING_KEY_ALIASES[key] ?? key;
  }
}
