---
version: 1
slug: 'sidebar'
primary_target: 'sidebar'
related_targets: []
---

# Surface brief · 主面板（跟进+推荐两 Tab）

Scope: apps/sidebar 主面板（ProfilePanel + cockpit 组件）。Visitor mode: Operate。

## Direction contract

THESIS: 主面板是「干净的驾驶舱」——类目标准的白底工作台，蓝色只给可点与强调，红色只给禁忌与风险；拒绝装饰性世界皮肤与营销化排版，节奏与字号阶梯本身就是工艺。

OWN-WORLD: 白 canvas + 白卡（1px #E5E7EB 边框 + 0 1px 3px rgba(17,24,39,.06) 轻影）；ink 三级灰 #111827 / #374151 / #6B7280；accent #2563EB 只给主按钮、选中 tab、链接与生成态；卡 10px 圆角、元素 8px；正文 14px、结论 20px/700、meta 11px；数字一律 tabular-nums；低饱和标签色板沿用 v2 语义（红=禁忌、橙=告警、绿=成功）。

STORY: 销售进来 3 秒读到「现在」结论与三维读数，话术一击递出；商品/券货源与搜索住第二个 Tab「推荐」；记录折叠成一行按需展开；每次粘贴对话入库有明确回执。

FIRST VIEWPORT: 顶部双 Tab（跟进｜推荐，选中=墨字+蓝色下划线）→ 客户头卡（头像+名+意向徽章+状态灯+行程三数 tabular）→「现在」卡（贴对话入口 → 意图读数行 → 结论 20px → 依据 chips → 主按钮+档位下拉）→ 话术卡（淡蓝内嵌面板，唯一实心「递出」）→ 记录入口行。焦点时刻=递送：话术卡贴着结论，一击完成。

FORM: canon（类目标准，用户经 decision page 主动锁定）。掷骰分配方向为「种草手记」，presented hand 含四条具名 raise（数据排印纪律/破坏性隔离/网格诚实/实体色带身份）已融入本契约的排印与色板规则。seed:7c5b4582e03e83d4

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## 约束与未决

- 红线 P1：全部发送经企微客户端逐条人工确认，界面文案与流程不变。
- 未决：真机 E2E 未跑——构建以 dev mock（#/dev）验收。
