# 平台参数配置注入根治改造方案

> 状态：**已实施（2026-09-29）** · 验收：`nest build` 0 错误、155 测试全绿、
> 生产同形态直启验证「纯 DB 下 authorize 302 且 appid 从库读取」正确。
> 来源：生产 sidebar OAuth 故障排查（当日日志与实测证据见下）

## 一、问题背景

2026-09-28/29 生产排查 sidebar OAuth 故障（`/api/sidebar/oauth/authorize` 报
「未配置 SIDEBAR_CALLBACK_URL」），最终定位到**配置中心的核心机制（全局覆盖
ConfigService）在当前 Nest 版本下不可靠**，且该问题影响面远超 sidebar：

- 生产 `system_settings` 表中 corpId、微信支付全套参数均已存在，但
  **WechatPayService 启动仍告警「配置不完整」**；
- 配置页（直接注入 `SettingsService`）显示一切正常，而业务接口（通过
  `ConfigService` 读取）全部读不到——两条读取链结果分裂；
- 本地/开发环境因 `.env` 中存在同名兜底变量（env 层命中），**多年未暴露**。

## 二、根因分析（生产实测）

### 2.1 架构现状

`SettingsModule`（@Global）通过 re-declare 同名 token 覆盖全局 `ConfigService`：

```ts
// settings.module.ts
providers: [
  SettingsService,
  { provide: ConfigService, useClass: SettingsAwareConfigService }, // DB → env → derived 三层兜底
],
```

预期：所有业务代码 `config.get('KEY')` 自动获得「DB 配置优先」能力。

### 2.2 实测结论：同 token 双全局 provider 时，两种解析语义命中不同实例

在容器内新建干净 Nest context 并注入诊断日志，同一进程中：

```
[auth-debug]  ctor=ConfigService                corpId=""      ← SidebarAuthService（业务模块）注入的是【原始 ConfigService】
[settings-boot] svc.get="ww47..." cfg.get="ww47..." cfg.ctor=SettingsAwareConfigService same=true
                ← AppModule 层 app.get(ConfigService) 拿到的是【SettingsAwareConfigService】
```

| 注入位置                                                                | 解析语义                   | 命中实例                  |
| ----------------------------------------------------------------------- | -------------------------- | ------------------------- |
| 业务模块内构造注入（SidebarAuthService、WechatPayService 等 19 个模块） | 全局模块按**注册序先命中** | 注册序靠前的那个 provider |
| AppModule 层 `app.get(ConfigService)`                                   | 同 token **后注册者覆盖**  | 注册序靠后的那个 provider |

两种语义**不可能同时满足**——无论 `SettingsModule` 注册在 `ConfigModule.forRoot`
之前还是之后，总有一侧拿到错误实例：

- **旧顺序**（SettingsModule 在前）：业务模块 ✅ / app.get 层 ❌
- **新顺序**（commit 2ab7aa0 调换后）：业务模块 ❌ / app.get 层 ✅ ← **当天生产故障的直接原因**

### 2.3 历史时间线

| 时间           | 事件                                                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 09-17~09-21    | 配置中心落地。旧顺序下**配置页热更新正常**（直接注入 SettingsService），业务侧因 env 兜底未暴露问题                        |
| 09-28 上午     | 生产 DB 写入支付参数，但支付 WARN 依旧（业务模块读不到）                                                                   |
| 09-28 夜~09-29 | sidebar OAuth 400 排查；期间 commit 2ab7aa0 将注册顺序调换（基于被污染的本地实验），使业务模块注入劣化为原始 ConfigService |
| 09-29          | 容器内注入诊断实锤上表；确认顺序调换必须回退且**覆盖机制本身需要根治**                                                     |

### 2.4 次要问题：onModuleInit 阶段 reload 可能静默失败

生产容器内探针实测 `SettingsService.isLoaded() === false`（onModuleInit 的 reload
未生效），而**同进程手动调用 `reload()` 立即成功**。疑似 Prisma 连接时序问题
（PrismaService.onModuleInit 的 `$connect` 与 SettingsService.onModuleInit 的
`findMany` 竞争）。已通过 `main.ts` 启动监听前的兜底 reload 缓解（见 §5.4）。

### 2.5 排查过程中的教训（避免复发）

1. **多个 `pnpm dev`（nest watch）并发运行会互相抢写 `dist/`**，产生新旧混合的
   坏产物——本次排查中多个「实验结论」因此失真。本地调试前先 `pgrep -f "nest.js start"`
   确保单实例。
2. 编辑工具与 IDE 的自动格式化可能互相覆盖，**每次修改后必须 `git diff` 复核**。

## 三、根治方案：独立 token，废除全局覆盖

### 3.1 原则

- **不再覆盖 `ConfigService` token**——原始 `ConfigService` 只负责 env/基础设施；
- **DB 配置的读取显式化**：业务代码注入 `SettingsService`（其 `get()` 本身就是
  完整的 DB → env → derived 三层兜底，即今天的 `SettingsAwareConfigService.get` 语义）；
- `ENV_ONLY_KEYS` 否决清单随之废弃（不再有「误读 DB」的基础设施键风险）。

### 3.2 改动清单

1. **`settings.module.ts`**：删除 `{ provide: ConfigService, useClass: SettingsAwareConfigService }`；
   `SettingsAwareConfigService` 类删除（其逻辑与 `SettingsService.get` 完全等价）。
2. **调用点迁移（机械替换）**，全部 19 个模块（grep 依据：构造函数注入
   `ConfigService` 且调用 `.get()` 读业务配置键）：

   ```diff
   - private readonly config: ConfigService,
   + private readonly settings: SettingsService,

   - this.config.get<string>('WX_WORK_CORP_ID', '')
   + this.settings.get('WX_WORK_CORP_ID') ?? ''
   ```

   注意保留语义差异：原 `config.get(KEY, DEFAULT)` 的默认值行为
   ≙ `settings.get(KEY) ?? DEFAULT`（`SettingsService.get` miss 时返回 `undefined`）。

3. **基础设施键**（`DATABASE_URL`、`JWT_SECRET`、`PORT` 等）继续走 `ConfigService`
   （原始实例只读 env，本就是正确行为），无需改动。
4. **`main.ts` 兜底 reload 保留**（§2.4 的双保险）。
5. **`app.module.ts` 注册顺序**：改造后顺序不再影响行为；建议恢复
   `SettingsModule` 在前并加注释说明历史（或直接删注释）。

### 3.3 模块迁移清单（19 个，按批次）

| 批次 | 模块                                    | 关键配置键                                                                                   | 优先级           |
| ---- | --------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------- |
| P0   | sidebar                                 | `SIDEBAR_CALLBACK_URL`、`WX_WORK_CORP_ID`、`WX_WORK_SIDEBAR_SECRET`、`MEMBER_JWT_EXPIRES_IN` | 高（当前故障）   |
| P0   | wecom                                   | `WX_WORK_CORP_ID`、`WX_WORK_SECRET`、`WX_WORK_AGENT_ID`、access_token 相关                   | 高（企微全功能） |
| P0   | payment                                 | `WX_PAY_*`（9 项）、`WX_PAY_NOTIFY_URL` 派生                                                 | 高（交易）       |
| P1   | wechat-kf                               | `WX_WORK_KF_*`                                                                               | 中               |
| P1   | wechat                                  | `WX_APP_ID`、`WX_APP_SECRET`                                                                 | 中               |
| P1   | settings（自身）                        | `SETTING_ENCRYPTION_KEY`（保留 env-only）                                                    | —                |
| P2   | upload / file-storage                   | `FILE_STORAGE_PROVIDER`、`UPLOAD_PATH`、OSS                                                  | 中               |
| P2   | llm / copilot 相关                      | `LLM_*`                                                                                      | 中               |
| P2   | 其余（points、mall、task、livecode 等） | 按实际 grep 结果                                                                             | 低               |

> 实施时以 `grep -rln "ConfigService" apps/api/src --include="*.service.ts"` 的
> 实时结果为准，逐文件核对「读的是业务配置键还是基础设施键」。

### 3.4 验证清单

- [ ] `sidebar authorize` 302 且 `appid`、`redirect_uri` 正确（生产）
- [ ] WechatPayService 启动无「配置不完整」WARN；发起一笔真实支付
- [ ] 配置页修改 `WX_WORK_AGENT_ID` → access_token 缓存 version 递增并重建（热更新）
- [ ] `system 体检`接口各分组 configured 全绿
- [ ] 本地 `.env` 清空业务键后全功能回归（模拟生产纯 DB 形态）
- [ ] `pnpm test` 全绿（现有 162 用例）

## 四、临时缓解（生产不等改造时）

`.env.prod` 直接补齐业务键（原始 ConfigService 读 env 可靠），代价是 DB 配置中心
对这些键失去热更能力：

```
WX_WORK_CORP_ID=ww47bfd38cf2c9ac4f
WX_WORK_SECRET=<从 system_settings 抄>
WX_WORK_AGENT_ID=<同上>
WX_WORK_SIDEBAR_SECRET=<同上>
SIDEBAR_EXTERNAL_URL=https://remo.classmaster.cn/sidebar/
SIDEBAR_CALLBACK_URL=https://remo.classmaster.cn/api/sidebar/oauth/callback
PUBLIC_API_URL=https://remo.classmaster.cn
WX_PAY_APP_ID / WX_PAY_MCH_ID / WX_PAY_API_KEY / WX_PAY_SERIAL_NO / WX_PAY_PRIVATE_KEY_PEM / WX_PAY_PUBLIC_KEY_PEM
```

（值可用 `SELECT key, value FROM system_settings;` 从生产库导出）
改完 `docker compose -f docker-compose.prod.yml up -d api` 生效。

## 五、附：已落地的中间修复（随本改造保留或合并）

- `main.ts`：启动监听前 `await app.get(SettingsService).reload()` 兜底（§2.4）。
- `app.module.ts`：`SettingsModule` 已恢复注册在 `ConfigModule.forRoot` 之前
  （旧顺序下配置页/SettingsService 链路行为与历史一致；改造完成后此顺序无关紧要）。

## 六、工时估算

- P0 三模块迁移 + 验证：0.5 天
- P1/P2 批量迁移：0.5 天
- 生产部署与回归：0.5 天
- 合计约 1.5 天
