---
target: landing 首页
total_score: 28
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 3
target_identity: 'file:/Users/xinnix/code/weSale/apps/landing/src/app/page.tsx'
target_fingerprint: 'sha256:297585e6ea6da730c4a2ff0d39c8905959996d8a7257a9bc5c18d9b04ec984c1'
target_path: /Users/xinnix/code/weSale/apps/landing/src/app/page.tsx
timestamp: 2026-10-31T14-55-36Z
slug: src-app-page-tsx
---

# 如故 Remo Landing 首页 · 设计评审（dual-agent）

**Method: dual-agent**（A: 设计评审 sub-agent · B: 检测器+浏览器证据 sub-agent）
目标：apps/landing/src/app/page.tsx（http://localhost:3001，1440+390 逐屏目检）

## Design Health Score: 28/40 — Good

| #   | 启发式         | 分  | 关键问题                      |
| --- | -------------- | --- | ----------------------------- |
| 1   | 系统状态可见   | 3   | 缺视频可供性提示              |
| 2   | 贴近真实世界   | 4   | —                             |
| 3   | 用户控制与自由 | 2   | 移动端无导航无回顶            |
| 4   | 一致性与标准   | 3   | hero 次按钮偏离 tint 次级样式 |
| 5   | 错误预防       | 3   | —                             |
| 6   | 识别而非回忆   | 2   | 移动端全靠记忆滚动            |
| 7   | 灵活与效率     | 3   | inWechat 双版式是亮点         |
| 8   | 美学与极简     | 3   | 04+05 静态文字带 plateau      |
| 9   | 错误识别与恢复 | 2   | 打点拒绝；法务死链            |
| 10  | 帮助与文档     | 3   | 缺「产品跑在哪」一页机解释    |

## Design Specificity

专属此产品，但 North Star「记忆的轨道」兑现度六成——轨道装置弱到不可见，第一身份载体是文案声音。CLI 13 advisory（design-system-font-size）；overlay low-contrast 27 处（含 #75b2f1 on #EAF3FF 2.0:1 极端个案）。误报剔除：em-dash 中文破折号口径、numbered-section-labels 为已文档化设计模式。

## 优点

1. 「可复算」被排印真实兑现（假设全公开、口径折叠、mono 溯源）
2. 立场做成交互（确认发送按钮、AI 不替你发消息、20 轮阈值）
3. 降级路径都有判断（reduced-motion、LCP、inWechat）

## Priority Issues

1. [P1] 外链品牌污染——Header「企业主页」→ classmaster.cn（脚手架遗留）。移除或换自有主体页。→ audit
2. [P1] 移动端导航整体缺失——hidden md:flex 无汉堡；转化埋深 ~13,500px。加抽屉 + 底部 sticky CTA + 回顶。→ layout
3. [P1] 辅助灰大面积越权——#86868B 正文级 80 处，3.3-3.6:1 低于 AA；另有 2.0:1 个案。正文级升 #424245，muted 留注脚。→ polish
4. [P2] 法务死链——服务协议/隐私承诺 href="#"。上线前隐藏。→ audit
5. [P2] 首屏视频无可供性+海报发白——lg:opacity-0 播放钮。常显播放 pill + 海报暗化。→ clarify

## Persona 红旗

- Jordan：5 秒测试半过；品类词只在 11px 副行；三端到第 3 屏才可见
- Riley：ROI 极值通过；红旗=法务死链、外链污染、打点拒绝
- Casey：无汉堡/回顶/进度；断词两处（后台建记/忆、首响不排/队）；44px 全达标

## 次要观察

- 04 段一屏蓝 16+ 次，单声部语义层让位于面积层
- hero 蓝着「交易在后。」而非机制词，语义错位
- 「人工介入时机」正向绿越权（可辩护，建议 DESIGN.md 补条款）
- 11px×13 偏离 ramp（label 定义 12px）
- Persona 卡 ~80px 空洞；05 六列每列 ~185px
- dev 噪音：/api/landing/track 拒绝（api 未运行）

## 启发性问题

1. 轨道升格为结构：mini-orbit 滚动进度环，六段刻度对应六 Section——同预算解决品牌可见+长页定向
2. 收尾缺一级台阶：「把这页的账发给 AI 客服」预填话术或 60 秒自助小样
3. 蓝的语义执行：着「记得和理解」而非「交易在后。」
