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

    // 单应用部署：影子 Secret（客服/侧边栏）未配置时回退主应用 Secret
    const fallbackKey = SETTING_KEY_FALLBACKS[k];
    if (fallbackKey) return this.get(fallbackKey);
    return undefined;
  }

  /** 值的实际来源（供配置页展示） */
  getSource(key: string): 'db' | 'env' | 'derived' | 'none' {
    this.scheduleLazyReload();
    const k = this.resolveKey(key);
    if (this.cache.has(k)) return 'db';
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
   */
  async setMany(group: string, values: Record<string, string | null | undefined>): Promise<void> {
    const groupDef = SETTING_GROUPS.find((g) => g.key === group);
    if (!groupDef) throw new BadRequestException(`未知的配置分组: ${group}`);

    const keys = new Set(groupDef.fields.filter((f) => !f.derivedOnly).map((f) => f.key));
    const writes = Object.entries(values)
      .filter(
        ([key, value]) => keys.has(key) && value !== null && value !== undefined && value !== '',
      )
      .map(([key, value]) => {
        const field = groupDef.fields.find((f) => f.key === key)!;
        return this.prisma.systemSetting.upsert({
          where: { key },
          update: { value: value as string, isSecret: field.isSecret, group },
          create: { key, value: value as string, isSecret: field.isSecret, group },
        });
      });

    if (writes.length > 0) {
      await this.prisma.$transaction(writes);
    }
    await this.reload();
    this.logger.log(`配置分组 ${group} 已更新（${writes.length} 项），version=${this.version}`);
  }

  /** 某分组的脱敏视图（配置页展示用，敏感值永不回传明文）；动态下拉字段就地填充 options */
  async getGroupView(group: string): Promise<SettingFieldView[]> {
    const groupDef = SETTING_GROUPS.find((g) => g.key === group);
    if (!groupDef) throw new BadRequestException(`未知的配置分组: ${group}`);
    const dynamicOptions = await this.loadDynamicOptions(groupDef.fields);
    return groupDef.fields.map((f) => this.fieldView(f, dynamicOptions));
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
      help: f.help,
      placeholder: f.placeholder,
    };
    if (!isSet) return view;

    const raw = this.get(f.key)!;
    if (f.isSecret) {
      view.maskedValue = this.maskValue(raw);
    } else {
      view.value = raw;
    }
    return view;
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
