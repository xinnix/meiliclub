# 如故 Remo 产品介绍视频 · 分镜脚本 SSOT

> 口播文案已升级为两版（流畅版/紧凑版），见 [narration.md](./narration.md)——用户自备 TTS 音频时以该文件为准；BGM 放 `assets/bgm.mp3` 自动闪避混音。

## 版本

| 版本 | 文件                        | 风格                                                                                                               | 状态         |
| ---- | --------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------ |
| v2   | `remo-intro-16x9.mp4`       | 纸面编辑风（米白底），Ken Burns + 1s 叠化，Wholesome 民谣 BGM                                                      | 归档         |
| v3   | `remo-intro-16x9-v3.mp4`    | **深色 motion graphics**（slides3/），文字逐拍砸入/划线强调/设备弹入、硬切节奏，Electrodoodle 电子 BGM             | 归档         |
| v4   | `remo-intro-16x9-v4.mp4`    | 单镜连续画布（slides4/，详见 [script-v4.md](./script-v4.md)），MiniMax 旁白，已上 landing                          | 通用主推     |
| v5   | `remo-intro-for-her-v5.mp4` | **定制推介片「为她而作」**：v4 骨架 + 定制文案皮肤（slides5/），情绪价值/信任/女性精神领袖叙事，MiniMax 女声 93.5s | 当前（定制） |

v5 说明（2026-10-12）：为向带货博主「沉默就好.」推介定制，文案见 [narration-v5.md](./narration-v5.md)，见面物料见 [meeting-chenmo-jiuhao.md](./meeting-chenmo-jiuhao.md)。婷婷速渲版保留为 `remo-intro-for-her-quick.mp4`；待办：暖色视觉重装（奶油纸底 + 衬线大字 + ambient piano BGM）。

v3 技术要点（`render-v3.sh` + `/tmp/video-tools/capture3.mjs`）：场景 = 动画 HTML（节拍延迟按 `var(--d)` 场景时长比例排布），puppeteer 逐帧 seek 截图（30fps JPEG）→ 硬切 concat → 旁白/BGM 闪避混音。场景时长 = 旁白 + 0.7s。两个必踩坑：

1. `--d` 必须由 HTML `<head>` 内联脚本从 `?d=` 设置——`evaluateOnNewDocument` 时机太早（documentElement 为 null）会静默失败，导致所有 delay 变 0、每帧都是最终状态；
2. 同一元素不要叠加两个 `a-*` 动画类（后一个 shorthand 覆盖前一个，入场动画会丢失）；纯静态子元素（如确认行文字）要单独加入场动画，否则从第 0 帧就可见。

- 成片：`remo-intro-16x9.mp4`（1920×1080 @30fps，H.264+AAC，约 45–50s）
- 源文件：`slides/scene-*.html`（1920×1080 画布，@2x 渲染为 3840×2160 PNG）
- 重渲：`./render.sh`（Chrome 截图 → TTS 旁白 → ffmpeg Ken Burns + 叠化转场 + 音轨合成）
- 品牌色：奶油底 `#FAF7F2` / 墨棕 `#1E1915` / 橄榄绿 `#2D4A3E` / 陶土橘 `#C86D51` / 酒渍梅 `#8E4553`
- 文案口径来源：`docs/product/prd.md`、`docs/product/vision.md`（旧私域 vs AI 原生公式）、官网 slogan

| #   | 场景               | 设计最短时长 | 画面                                                                  | 旁白                                                                                                     | 素材                                                               |
| --- | ------------------ | ------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | 痛点钩子           | 6s           | 暗底字卡：客服靠人盯 / 跟进靠记忆 / 复购靠群发优惠券                  | 客服靠人盯，跟进靠记忆，复购靠群发优惠券。私域，越来越难做了？                                           | 纯排版                                                             |
| 2   | 品牌出场           | 5s           | Logo + 理解在前，交易在后 + AI 原生私域运营系统                       | 如故 Remo，AI 原生私域运营系统。理解在前，交易在后。                                                     | `apps/miniapp/src/static/logo.png`                                 |
| 3   | 微信客服 AI 接待   | 7s           | 左文右图（浏览器框）                                                  | 顾客在微信客服咨询，AI 秒回应答；识别购买意向，自动建单，支付卡片直达小程序。                            | `screenshots/kf-08-agent-profiles-4-scenes.png`                    |
| 4   | 企微侧边栏 Copilot | 7s           | 左文右双机（手机框×2）                                                | 销售打开企微侧边栏：画像、订单、积分，一目了然；理性、感性、搭售，三条话术一键发送——每一条都经销售确认。 | `screenshots/sidebar-ui-1-follow.png`、`sidebar-ui-3-customer.png` |
| 5   | 复购留存链路       | 7s           | 左文右图（浏览器框 + 手机框叠放）                                     | 订单履约后，自动生成复购任务；积分商城沉淀会员。复购，不靠优惠，靠记得。                                 | `screenshots/task-e2e-04-tasklist.png`、`home-fixed-logged-in.png` |
| 6   | 旧私域 vs AI 原生  | 8s           | 对比表（双栏）                                                        | 这不是又一个 SCRM。旧私域靠群发和优惠券；如故靠记忆、意图和时机。AI 每句话都经销售确认，数据主权归商家。 | 纯排版                                                             |
| 7   | 收尾 CTA           | 6s           | Logo + 把一次性的流量，沉淀为一段会生长的关系 + 单实例部署 · 1 天上线 | 如故 Remo——把一次性的流量，沉淀为一段会生长的关系。                                                      | logo 同 2                                                          |

合成参数：叠化转场 1.0s；每景 Ken Burns 缓推/缓拉交替；旁白起始滞后场景开头 0.4s；场景时长 = 旁白时长 + 1.0s（帧数对齐 30fps）。成片实际总长随旁白变化（当前 77.0s）；BGM 自动闪避混音。

⚠️ 合成时间线方案（v2，已验证）：**不要用链式 xfade**——多段 xfade 串联后实际转场位置会漂移且部分场景被冻结成静帧（ffmpeg 6.0 framesync 语义坑，v1 版实测第 6 场冻 17s、末转场晚 2s）。v2 改为：clip 独立烘焙 → 每个转场单独生成 1s 局部叠化段（overlay+alpha 淡出，无全局偏移）→ concat 精确拼接；转场位置用 signalstats YAVG 亮度扫描逐点验证过。

渲染工具链（本机现状）：

- 场景截图：`/tmp/video-tools/render-slides.mjs`（puppeteer-core 驱动本机 Chrome，需 `npm i puppeteer-core`；Chrome 单次 `--screenshot` 冷启在本机极慢且易挂，勿用）
- 合成：`render.sh` 依赖 `/tmp/video-tools/node_modules/ffmpeg-static/ffmpeg`（homebrew ffmpeg 7.1.1 因 libvpx/x265 断链且 Xcode license 未接受无法 brew 重装，暂不可用；`/tmp` 重启会丢，需 `npm i ffmpeg-static puppeteer-core` 重装到同路径或改脚本 FF 变量）
- 旁白重生成：`say -v Tingting -r 190 -o assets/narr-N.aiff "文案"`（文案见上表，改文案后重跑 render.sh 即可）

对比表内容（S6）：

| 旧私域                       | 如故 · AI 原生私域                      |
| ---------------------------- | --------------------------------------- |
| 好友 × 标签 × 群发 × 优惠券  | 授权 × 长期记忆 × 实时意图 × Agent 履约 |
| 无人值守群发机器人，封号风险 | AI 草稿 + 销售逐条人工确认              |
| 数据沉淀在第三方 SCRM        | 单实例独立部署，数据主权归商家          |
