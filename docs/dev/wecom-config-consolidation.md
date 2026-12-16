# 企微后台配置功能集成评估(减少企微后台往返)

> **文档定位**:2026-10-27 用户发起「很多配置要在管理后台与企微后台两边反复配置,评估哪些企微后台功能可集成进自有后台、集成后哪些仍必须去企微做」。本文为评估结论(三档矩阵 + 路线),已挂账 [backlog「企微配置面收敛」](../product/backlog.md);排期时 P1 包单独立项,端点参数以[企微官方文档](https://developer.work.weixin.qq.com/document/)逐项核对为准。
> 方向依据:vision 红线 1「企微是通道,不是大脑」/ 红线 9「数据主权在企业后台」——把配置面收敛进自有后台正是该红线的落实,不是锦上添花。

## 一、背景与结论一句话

经过 F8 活码、朋友圈、计划群发、KF 接待等几轮建设,**配置面的「大头」其实已经在自有后台**;剩余缺口高度集中在三块:**KF 客服账号/接待人员管理**(现只读)、**企微原生标签字典**(完全未封装,还是 F8 自动打标签的前置债)、**离职继承/客户分配**(销售离职客户悬空)。这三块均有官方 API、凭据零新增,可低成本补齐;另有六类能力企微未开放 API,永远必须去企微后台。

## 二、现状盘点(代码勘察,2026-10-27)

### 2.1 基建(全部现成,新增集成零地基工作)

| 基建                     | 位置                                                                                                                                                                           | 说明                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 企微 API 单源封装        | `apps/api/src/modules/wecom/services/wecom-api.service.ts`                                                                                                                     | 30+ 端点;token/ticket Redis 缓存(secret 指纹防串用)                                                                                                                   |
| 4 把企微 secret 全 DB 化 | `infra/shared/src/settings-catalog.ts`(channel/kf/ai 域)                                                                                                                       | 主应用 `WX_WORK_SECRET`、客户联系 `WX_WORK_SIDEBAR_SECRET`、微信客服 `WX_WORK_KF_SECRET`、智能机器人 `WX_WORK_AIBOT_SECRET`;页面在 `/settings/wechat`、`/kf/settings` |
| 回调验签解密             | `wecom-crypto.service.ts` + `/api/wecom/callback`（统一端点，同时处理自建应用事件与 `kf_msg_or_event`；`/api/wecom/callback/:configId` 与 `/api/wechat-kf/callback` 兼容保留） | 回调 URL 平台参数页一键复制引导                                                                                                                                       |
| admin 权限双粒度         | `infra/shared/src/admin-nav.ts`(SSOT)+ `setting:<domain>:read\|update`                                                                                                         | 新增配置页只需在 ADMIN_NAV/GRANT_GROUPS 声明                                                                                                                          |
| KF 域包装层              | `apps/api/src/modules/wechat-kf/services/kf-api.service.ts`                                                                                                                    | sendText/Link/BusinessCard/MiniProgram、trans、upgrade_service                                                                                                        |

### 2.2 已有写能力(11 类,对应企微后台的这些配置已无需去那边做)

活码全生命周期(add/update/get/del_contact_way)、加好友欢迎语(send_welcome_msg)、客户打标(mark_tags)、KF 消息/会话流转(send_msg、send_msg_on_event、service_state/trans)、KF 升级服务(upgrade_service)、朋友圈发表任务(add_moment_task)、企业群发任务(add_msg_template)、应用消息(message/send)、素材上传(media/upload)、通讯录**同步**(只读拉取,user/simplelist+get)。

### 2.3 空白(目前必须去企微后台做的)

KF 账号增删改、KF 接待人员增删/上下线、企微原生标签字典 CRUD、客户群管理、通讯录写操作、离职继承/客户分配。注:PRD F8 承诺的「标签缺失经 `add_corp_tag` 兜底创建」代码未实现;手动标签只写自有 `Contact.tags` 不双写企微(contact-tag.router.ts 注释明示 tagId 映射缺失)。

## 三、评估矩阵(三档)

### A 档:已集成,无需再去企微后台

| 功能                          | 承载                                                                                                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 全部企微凭据/回调参数         | 平台参数页 `/settings/system`（2026-11-19 起 kf 参数回归平台参数：`/settings/system` 系统参数 Tab 收接入凭据、`/settings/business` 业务参数 Tab 收接待策略；原 `/kf/settings` 已撤销） |
| 「联系我」活码增删改查        | `/growth/live-code`(码面不变、改配置即换接待成员)                                                                                                                                      |
| 加好友欢迎语、KF 进会话欢迎语 | API 自动下发(`welcome-message.service.ts` / `send_msg_on_event`);**与企微后台原生欢迎语互斥,那边必须关**(见 §五)                                                                       |
| 朋友圈发表、计划群发          | `/content`(ContentTask)、`/moment`、`/campaign`(成员客户端确认制)                                                                                                                      |
| KF 会话转接/接管/回收         | `/kf/sessions`(trans/接单/结束状态机)                                                                                                                                                  |
| 客户打标(已有标签)            | `mark_tags` 双写(自有 `Contact.tags` 为 SSOT)                                                                                                                                          |

### B 档:可集成(有官方 API),按优先级

| 优先级 | 功能                                           | 企微 API(端点待官方文档核对)                                                                       | Secret               | 落点                                                        | 价值                                                      |
| ------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| **P1** | KF 客服账号管理(创建/改名/删除)                | `kf/account/add`、`kf/account/upd`、`kf/account/del`                                               | KF(现成)             | `KfAccountListPage` 只读 → CRUD                             | 建号/换名不再进企微后台                                   |
| **P1** | KF 接待人员管理(添加/移除接待人员、接待中开关) | `kf/servicer/add`、`kf/servicer/del`、`kf/servicer/upd`                                            | KF(现成)             | 同页扩展「接待人员」Tab                                     | 人员进出与上下线自助化                                    |
| **P1** | 企微原生标签字典管理(标签组/标签 CRUD)         | `externalcontact/get_corp_tag_list`、`add_corp_tag`、`edit_corp_tag`、`del_corp_tag`               | SIDEBAR(现成)        | 新页面或并入客户标签页;同步补 F8 的 `add_corp_tag` 自动兜底 | 解锁自动打标签完整链路;手动标签可开始双写企微(销售端可见) |
| P2     | 离职/转接继承(客户分配)                        | `externalcontact/get_unassigned_list`、`transfer_customer`、`transfer_result`;`groupchat/transfer` | SIDEBAR              | 员工页或客户页;顺带处理现在被忽略的 `del_follow_user` 回调  | 销售离职/调岗客户不悬空——真实运营缺口                     |
| P2     | 客户群基础管理(群列表/详情/「加入群聊」配置)   | `groupchat/list`、`groupchat/get`、`groupchat/add`                                                 | SIDEBAR              | 新页面                                                      | 群资产可见;群运营配置(入群欢迎语等)无 API 仍在企微后台    |
| P3     | 通讯录写(创建/编辑/禁用成员)                   | `user/create`、`user/update`、`user/delete`                                                        | 主应用(需通讯录权限) | `EmployeeListPage` 增强                                     | 低频,可选                                                 |

### C 档:无 API,必须留在企微后台(集成后仍要去企微做的)

1. **一次性初始化**(每个新部署):企业认证;创建自建应用×3(主应用/客户联系/微信客服)+ 智能机器人,拿 4 把 secret 填进平台参数页;应用可信 IP(errcode 60020 坑)。
2. **API 权限与可见范围**:各应用「客户联系/微信客服」功能开关、通讯录可见范围。
3. **回调地址首次登记**:企微无「设置回调」API;平台参数页已有 URL 一键复制引导,粘贴动作必须手工(主自建应用统一回调 `/api/wecom/callback` 同时接收自建应用与微信客服事件、侧边栏 OAuth 回调两处)。
4. **微信客服渠道入口与接待规则**:入口 URL 挂载到视频号/公众号/小程序/广告只能企微后台配;多渠道**接待规则**(分流)亦无管理 API。
5. **风控/合规配置**:敏感词、会话存档开通(付费,Phase 3 头号调研项)无 API。
6. **离职继承的单笔确认**:`transfer_customer` 调用后,客户确认环节在企微侧。

## 四、P1 实施包概要(排期后单独立项)

- **后端**:`WecomApiService` 补约 10 个方法(kf/account×3、kf/servicer×3、corp_tag×4),复用既有 token 缓存与 post helper;新增 tRPC 子路由挂 `wechatKf` 与既有客户标签路由;权限点复用/新增对齐 admin-nav。
- **前端**:`KfAccountListPage` 从手写 Table 改造为 CRUD(创建/改名/删除 + 接待人员 Tab);标签字典管理页(组/标签两级,配合既有 `contactTag` 打标链路)。
- **凭据/企微后台**:零新增(SIDEBAR、KF secret 现成);仅需确认各应用 API 权限已勾选对应域。
- **风险**:端点参数基于常识性 API 清单整理,**动工前逐项以官方文档核对**;del 类操作(删账号/删标签)做二次确认 + 影响提示。

## 五、互斥提醒(集成后企微后台要「关」的)

- **加好友欢迎语**:企微后台「客户联系→欢迎语」必须停用——API `send_welcome_msg` 与其互斥(已踩过参数坑,welcome_code 机制)。
- **微信客服原生机器人/自动回复**:API 接管后企微后台原生自动回复不生效,勿再在那边配,避免双回复排查困难。

## 六、待拍板决策点(排期时先拍)

1. 标签字典管理页独立 vs 并入既有客户标签页(建议:并入,减少页面数)。
2. 手动标签是否开始双写企微原生(tagId 映射表建不建;P1 至少做「活码自动标签缺失时 add_corp_tag 兜底」)。
3. 离职继承(P2)是否前置——若近期有销售离职计划,优先级应提。
4. KF 接待人员「上下线」是否暴露给 admin(KF 会话分配依赖它,可能直接缓解「转人工没人接」的运营问题)。
