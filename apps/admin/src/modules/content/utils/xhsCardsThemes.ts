/**
 * 小红书卡片组备选视觉主题(与 xhsCardsTemplate.ts 的 CARDS_CSS 配套,零依赖纯字符串)。
 *
 * 两份 CSS 与 CARDS_CSS 的选择器集合逐条一一对应、画布与纵向排版尺度逐字一致
 * (font-size / line-height / margin / padding 均不动:密度红线 overflow-flagged
 * 按现字号标定,改纵向尺寸会让溢出检测失效),只替换色板、圆角、阴影与装饰语言。
 * 渲染层按 themeId 二选一注入 <style>,HTML 结构不变;
 * 内联色(logo SVG、vs 栏 tag 的 SVG stroke)由渲染器层按主题选择处理。
 */

/** 主题一:暖调杂志 —— 奶油纸面 + 赤陶橘强调 + 衬线刊头,杂志栏式细描边卡片,种草感 */
export const WARM_MAGAZINE_CSS = `
  /* WARM_MAGAZINE 暖调杂志 —— 奶油纸面、赤陶橘强调、衬线刊头、栏式细描边(选择器集合与 CARDS_CSS 一一对应) */
  :root {
    --ink: #3E2F28;
    --ink-soft: #644E42;
    --ink-muted: #8A6F5F;
    --accent: #C4573B;
    --accent-deep: #A8462E;
    --accent-tint: #F7E8DF;
    --canvas-deep: #F3EAE0;
    --border: rgba(62, 47, 40, 0.12);
    --card-shadow: 0 2px 4px rgba(62,47,40,0.05), 0 24px 48px -12px rgba(62,47,40,0.12);
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { background: #EFE5D8; }
  body {
    font-family: system-ui, -apple-system, "SF Pro Text", "PingFang SC", "MiSans", "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif;
    color: var(--ink);
    -webkit-font-smoothing: antialiased;
  }
  .page {
    width: 1080px;
    height: 1440px;
    overflow: hidden;
    position: relative;
    background: linear-gradient(180deg, #FCF9F5 0%, #FCF9F5 56%, #F6EBDE 100%);
    display: flex;
    flex-direction: column;
    padding: 76px 76px 96px;
    margin: 0 auto 40px;
  }
  .topbar { display: flex; align-items: center; justify-content: space-between; }
  .brandline { display: flex; align-items: center; gap: 14px; }
  .brandline svg { width: 46px; height: 46px; display: block; }
  .brandline .wordmark { font-size: 24px; font-weight: 600; letter-spacing: 0.02em; }
  .issue { font-size: 22px; font-weight: 500; letter-spacing: 0.18em; color: var(--accent); }
  .eyebrow { margin-top: 54px; font-family: "Songti SC", "STSong", "Noto Serif SC", serif; font-size: 24px; font-weight: 500; letter-spacing: 0.34em; text-indent: 0.34em; color: var(--accent); text-align: center; }
  .footer { margin-top: auto; display: flex; align-items: center; justify-content: space-between; color: var(--ink-muted); font-size: 22px; letter-spacing: 0.12em; }
  .footer .dots { display: flex; gap: 10px; align-items: center; }
  .footer .dots i { width: 18px; height: 8px; border-radius: 2px; background: rgba(196,87,59,0.25); }
  .footer .dots i.on { background: var(--accent); }
  .assert { background: var(--accent); color: #FFF8F3; border-radius: 16px; padding: 34px 44px; font-size: 33px; font-weight: 600; line-height: 1.55; text-align: center; margin-bottom: 44px; }
  .assert em { font-style: normal; color: #E08B6D; }
  .cover { text-align: center; }
  .cover h1 { margin-top: 44px; font-family: "Songti SC", "STSong", "Noto Serif SC", serif; font-size: 96px; font-weight: 700; line-height: 1.3; letter-spacing: 0.02em; }
  .cover h1 .hl { color: var(--accent); position: relative; white-space: nowrap; }
  .cover .scene { margin: 58px auto 0; width: 860px; background: #FFFDFB; border: 1px solid var(--border); border-left: 4px solid var(--accent); border-radius: 18px; box-shadow: var(--card-shadow); padding: 44px 52px; text-align: left; }
  .cover .scene .k { font-size: 22px; font-weight: 600; letter-spacing: 0.28em; color: var(--ink-muted); }
  .cover .scene p { margin-top: 20px; font-size: 32px; line-height: 1.8; color: var(--ink-soft); }
  .cover .scene p strong { color: var(--ink); font-weight: 600; }
  .cover .punch { margin-top: 54px; font-size: 40px; font-weight: 600; line-height: 1.6; }
  .cover .punch .dim { color: var(--ink-muted); font-weight: 400; }
  .cover .swipe { margin-top: 30px; display: inline-flex; align-items: center; gap: 14px; color: var(--accent); font-size: 26px; font-weight: 500; letter-spacing: 0.1em; }
  .sec { flex: 1; display: flex; flex-direction: column; }
  .sec .no { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; font-size: 26px; font-weight: 500; color: var(--ink-muted); letter-spacing: 0.1em; }
  .sec h2 { margin-top: 18px; font-family: "Songti SC", "STSong", "Noto Serif SC", serif; font-size: 62px; font-weight: 700; line-height: 1.35; letter-spacing: 0.01em; }
  .sec h2 .hl { color: var(--accent); }
  .sec .lead { margin-top: 22px; font-size: 30px; line-height: 1.7; color: var(--ink-soft); }
  .vs { margin-top: 44px; display: flex; gap: 28px; }
  .vs .col { flex: 1; border-radius: 18px; padding: 38px 36px; display: flex; flex-direction: column; }
  .vs .col.ok { background: var(--canvas-deep); border: 1px solid var(--border); }
  .vs .col.no { background: var(--accent-tint); border: 1px solid rgba(196,87,59,0.22); }
  .vs .col .tag { display: inline-flex; align-self: flex-start; align-items: center; gap: 10px; font-size: 24px; font-weight: 600; letter-spacing: 0.1em; }
  .vs .col.ok .tag { color: var(--ink-muted); }
  .vs .col.no .tag { color: var(--accent-deep); }
  .vs .col .tag svg { width: 30px; height: 30px; }
  .vs .col ul { margin-top: 26px; list-style: none; }
  .vs .col li { font-size: 27px; line-height: 1.55; color: var(--ink-soft); padding: 14px 0; }
  .vs .col.ok li + li, .vs .col.no li + li { border-top: 1px dashed rgba(62,47,40,0.16); }
  .vs .col.no li { color: var(--ink); }
  .vs .col li small { display: block; margin-top: 4px; font-size: 22px; color: var(--ink-muted); }
  .vs .col .cap { margin-top: auto; padding-top: 24px; font-size: 25px; font-weight: 600; }
  .vs .col.ok .cap { color: var(--ink-muted); }
  .vs .col.no .cap { color: var(--accent-deep); }
  .chat { margin-top: 46px; display: flex; flex-direction: column; gap: 30px; }
  .msg { display: flex; gap: 18px; align-items: flex-start; }
  .msg .ava { flex: none; width: 76px; height: 76px; border-radius: 18px; background: linear-gradient(135deg, #D06A4C 0%, #A8462E 100%); color: #FFF8F3; font-size: 26px; font-weight: 600; display: flex; align-items: center; justify-content: center; letter-spacing: 0.05em; }
  .msg.cust .ava { background: linear-gradient(135deg, #B49A88 0%, #8A6F5F 100%); }
  .msg .bubble { max-width: 700px; background: #FFFDFB; border: 1px solid var(--border); border-radius: 6px 18px 18px 18px; box-shadow: 0 2px 10px rgba(62,47,40,0.06); padding: 26px 34px; font-size: 30px; line-height: 1.6; color: var(--ink-soft); }
  .msg.cust { flex-direction: row-reverse; }
  .msg.cust .bubble { border-radius: 18px 6px 18px 18px; background: #F5ECE1; }
  .msg .who { font-size: 21px; color: var(--ink-muted); margin: 0 8px 8px; }
  .msg .col { display: flex; flex-direction: column; }
  .msg.cust .col { align-items: flex-end; }
  .chat .aside { margin-top: 8px; text-align: center; font-size: 26px; color: var(--ink-muted); line-height: 1.6; }
  .chat .aside strong { color: var(--accent-deep); font-weight: 600; }
  .list { margin-top: 44px; display: flex; flex-direction: column; gap: 26px; }
  .list .item { background: #FFFDFB; border: 1px solid var(--border); border-radius: 18px; box-shadow: var(--card-shadow); padding: 34px 40px; display: flex; gap: 30px; align-items: flex-start; }
  .list .chip { flex: none; width: 66px; height: 66px; border-radius: 12px; background: linear-gradient(135deg, #D06A4C 0%, #A8462E 100%); color: #FFF8F3; font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; font-size: 27px; font-weight: 500; display: flex; align-items: center; justify-content: center; }
  .list .t { font-size: 32px; font-weight: 600; line-height: 1.5; }
  .list .d { margin-top: 10px; font-size: 26px; line-height: 1.65; color: var(--ink-muted); }
  .list .d strong { color: var(--ink-soft); font-weight: 500; }
  .list .quote { margin: 6px 0 0; padding: 14px 22px; background: var(--accent-tint); border-left: 5px solid var(--accent); border-radius: 4px 12px 12px 4px; font-size: 25px; color: var(--ink); }
  .clash { margin-top: 52px; display: flex; align-items: stretch; gap: 24px; }
  .clash .num { flex: 1; border-radius: 18px; padding: 46px 30px 40px; text-align: center; }
  .clash .num.a { background: #FFFDFB; border: 1px solid var(--border); box-shadow: var(--card-shadow); }
  .clash .num.b { background: var(--ink); color: #FFF8F3; }
  .clash .v { font-size: 108px; font-weight: 700; line-height: 1; letter-spacing: -0.01em; }
  .clash .num.a .v { color: var(--accent); }
  .clash .u { margin-top: 16px; font-size: 27px; font-weight: 600; }
  .clash .e { margin-top: 12px; font-size: 23px; line-height: 1.6; }
  .clash .num.a .e { color: var(--ink-muted); }
  .clash .num.b .e { color: rgba(251,247,242,0.66); }
  .clash .mid { flex: none; align-self: center; font-size: 34px; font-weight: 700; color: var(--ink-muted); letter-spacing: 0.08em; }
  .seq { margin-top: 40px; display: flex; align-items: center; gap: 20px; justify-content: center; }
  .lab { margin-top: 44px; background: #FFFDFB; border: 1px solid var(--border); border-radius: 18px; box-shadow: var(--card-shadow); padding: 44px 48px; }
  .lab .k { font-size: 23px; font-weight: 600; letter-spacing: 0.26em; color: var(--accent); }
  .lab h3 { margin-top: 18px; font-family: "Songti SC", "STSong", "Noto Serif SC", serif; font-size: 42px; font-weight: 700; line-height: 1.4; }
  .lab .card { margin-top: 30px; background: var(--accent-tint); border-radius: 14px; padding: 30px 36px; }
  .lab .card .row { display: flex; gap: 16px; align-items: baseline; padding: 10px 0; }
  .lab .card .q { flex: none; font-size: 26px; color: var(--accent-deep); font-weight: 700; font-family: ui-monospace, Menlo, monospace; }
  .lab .card .row p { font-size: 29px; line-height: 1.6; }
  .lab .ask { margin-top: 30px; font-size: 30px; font-weight: 600; line-height: 1.65; }
  .lab .ask .hl { color: var(--accent); }
  .lab .res { margin-top: 16px; font-size: 26px; line-height: 1.7; color: var(--ink-muted); }
  .lab .res strong { color: var(--ink-soft); font-weight: 500; }
  .brandfoot { margin-top: 46px; display: flex; align-items: center; gap: 26px; background: linear-gradient(135deg, #FBF7F2 0%, #F7E8DF 100%); box-shadow: inset 0 0 0 2px var(--accent); border-radius: 18px; padding: 34px 40px; color: var(--ink); }
  .brandfoot svg { flex: none; width: 72px; height: 72px; }
  .brandfoot .slogan { font-size: 31px; font-weight: 600; line-height: 1.55; }
  .brandfoot .sub { margin-top: 8px; font-size: 23px; color: rgba(62,47,40,0.66); letter-spacing: 0.06em; }
  .interact { margin-top: 34px; margin-bottom: 40px; text-align: center; font-size: 26px; color: var(--ink-muted); }
  .interact strong { color: var(--accent-deep); font-weight: 600; }
  .page.tight { padding-bottom: 72px; }
  .page.tight .sec h2 { font-size: 56px; }
  .page.tight .lab { margin-top: 34px; padding: 36px 44px; }
  .page.tight .lab h3 { font-size: 38px; }
  .page.tight .lab .card { margin-top: 24px; padding: 24px 32px; }
  .page.tight .lab .ask { margin-top: 24px; font-size: 28px; }
  .page.tight .lab .res { font-size: 25px; line-height: 1.62; }
  .page.tight .brandfoot { margin-top: 32px; padding: 28px 36px; }
  .page.tight .brandfoot svg { width: 62px; height: 62px; }
  .page.tight .brandfoot .slogan { font-size: 29px; }
  .page.tight .interact { margin-top: 24px; font-size: 25px; }
  .page.dense .chat { margin-top: 36px; gap: 22px; }
  .page.dense .msg .bubble { padding: 20px 30px; font-size: 28px; }
  .page.dense .msg .ava { width: 64px; height: 64px; font-size: 23px; border-radius: 14px; }
  .page.dense .sec h2 { font-size: 56px; }
  .page.dense .chat .aside { font-size: 25px; }
  .page.dense .assert { padding: 28px 40px; font-size: 31px; }
  /* 溢出检测标记(系统注入,非 skill 模板) */
  .page.overflow-flagged { outline: 6px solid #ff4d4f; outline-offset: -6px; }
`;

/** 主题二:深色高对比 —— 近黑页面 + 薄荷绿强调 + 等宽数字,科技测评面板风 */
export const DARK_CONTRAST_CSS = `
  /* DARK_CONTRAST 深色高对比 —— 近黑页面、薄荷绿强调、等宽数字、深色面板 + 20% 强调描边(选择器集合与 CARDS_CSS 一一对应) */
  :root {
    --ink: #F5F6F7;
    --ink-soft: #C8CDD3;
    --ink-muted: #9AA0A8;
    --accent: #2BD999;
    --accent-deep: #1FA97A;
    --accent-tint: rgba(43, 217, 153, 0.10);
    --canvas-deep: #1A1E24;
    --border: rgba(255, 255, 255, 0.10);
    --card-shadow: 0 2px 4px rgba(0,0,0,0.4), 0 24px 48px -12px rgba(0,0,0,0.6);
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { background: #08090C; }
  body {
    font-family: system-ui, -apple-system, "SF Pro Text", "PingFang SC", "MiSans", "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif;
    color: var(--ink);
    -webkit-font-smoothing: antialiased;
  }
  .page {
    width: 1080px;
    height: 1440px;
    overflow: hidden;
    position: relative;
    background: linear-gradient(180deg, #0F1115 0%, #0F1115 56%, #12201B 100%);
    display: flex;
    flex-direction: column;
    padding: 76px 76px 96px;
    margin: 0 auto 40px;
  }
  .topbar { display: flex; align-items: center; justify-content: space-between; }
  .brandline { display: flex; align-items: center; gap: 14px; }
  .brandline svg { width: 46px; height: 46px; display: block; }
  .brandline .wordmark { font-size: 24px; font-weight: 600; letter-spacing: 0.02em; }
  .issue { font-size: 22px; font-weight: 500; letter-spacing: 0.18em; color: var(--accent); }
  .eyebrow { margin-top: 54px; font-size: 24px; font-weight: 500; letter-spacing: 0.34em; text-indent: 0.34em; color: var(--accent); text-align: center; }
  .footer { margin-top: auto; display: flex; align-items: center; justify-content: space-between; color: var(--ink-muted); font-size: 22px; letter-spacing: 0.12em; }
  .footer .dots { display: flex; gap: 10px; align-items: center; }
  .footer .dots i { width: 8px; height: 8px; border-radius: 50%; background: rgba(43,217,153,0.25); }
  .footer .dots i.on { background: var(--accent); }
  .assert { background: #F5F6F7; color: #0F1115; border-radius: 28px; padding: 34px 44px; font-size: 33px; font-weight: 600; line-height: 1.55; text-align: center; margin-bottom: 44px; }
  .assert em { font-style: normal; color: #1FA97A; }
  .cover { text-align: center; }
  .cover h1 { margin-top: 44px; font-size: 96px; font-weight: 700; line-height: 1.3; letter-spacing: 0.02em; }
  .cover h1 .hl { color: var(--accent); position: relative; white-space: nowrap; }
  .cover .scene { margin: 58px auto 0; width: 860px; background: #171D23; border: 1px solid rgba(43,217,153,0.2); border-radius: 32px; box-shadow: var(--card-shadow); padding: 44px 52px; text-align: left; }
  .cover .scene .k { font-size: 22px; font-weight: 600; letter-spacing: 0.28em; color: var(--ink-muted); }
  .cover .scene p { margin-top: 20px; font-size: 32px; line-height: 1.8; color: var(--ink-soft); }
  .cover .scene p strong { color: var(--ink); font-weight: 600; }
  .cover .punch { margin-top: 54px; font-size: 40px; font-weight: 600; line-height: 1.6; }
  .cover .punch .dim { color: var(--ink-muted); font-weight: 400; }
  .cover .swipe { margin-top: 30px; display: inline-flex; align-items: center; gap: 14px; color: var(--accent); font-size: 26px; font-weight: 500; letter-spacing: 0.1em; }
  .sec { flex: 1; display: flex; flex-direction: column; }
  .sec .no { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; font-size: 26px; font-weight: 500; color: var(--ink-muted); letter-spacing: 0.1em; }
  .sec h2 { margin-top: 18px; font-size: 62px; font-weight: 700; line-height: 1.35; letter-spacing: 0.01em; }
  .sec h2 .hl { color: var(--accent); }
  .sec .lead { margin-top: 22px; font-size: 30px; line-height: 1.7; color: var(--ink-soft); }
  .vs { margin-top: 44px; display: flex; gap: 28px; }
  .vs .col { flex: 1; border-radius: 32px; padding: 38px 36px; display: flex; flex-direction: column; }
  .vs .col.ok { background: var(--canvas-deep); border: 1px solid rgba(43,217,153,0.2); }
  .vs .col.no { background: var(--accent-tint); border: 1px solid rgba(43,217,153,0.2); }
  .vs .col .tag { display: inline-flex; align-self: flex-start; align-items: center; gap: 10px; font-size: 24px; font-weight: 600; letter-spacing: 0.1em; }
  .vs .col.ok .tag { color: var(--ink-muted); }
  .vs .col.no .tag { color: var(--accent); }
  .vs .col .tag svg { width: 30px; height: 30px; }
  .vs .col ul { margin-top: 26px; list-style: none; }
  .vs .col li { font-size: 27px; line-height: 1.55; color: var(--ink-soft); padding: 14px 0; }
  .vs .col.ok li + li, .vs .col.no li + li { border-top: 1px dashed rgba(255,255,255,0.12); }
  .vs .col.no li { color: var(--ink); }
  .vs .col li small { display: block; margin-top: 4px; font-size: 22px; color: var(--ink-muted); }
  .vs .col .cap { margin-top: auto; padding-top: 24px; font-size: 25px; font-weight: 600; }
  .vs .col.ok .cap { color: var(--ink-muted); }
  .vs .col.no .cap { color: var(--accent); }
  .chat { margin-top: 46px; display: flex; flex-direction: column; gap: 30px; }
  .msg { display: flex; gap: 18px; align-items: flex-start; }
  .msg .ava { flex: none; width: 76px; height: 76px; border-radius: 24px; background: linear-gradient(135deg, #2BD999 0%, #1FA97A 100%); color: #0F1115; font-size: 26px; font-weight: 600; display: flex; align-items: center; justify-content: center; letter-spacing: 0.05em; }
  .msg.cust .ava { background: linear-gradient(135deg, #3A4450 0%, #232A33 100%); color: #F5F6F7; }
  .msg .bubble { max-width: 700px; background: #171D23; border: 1px solid rgba(43,217,153,0.16); border-radius: 8px 30px 30px 30px; box-shadow: 0 2px 10px rgba(0,0,0,0.35); padding: 26px 34px; font-size: 30px; line-height: 1.6; color: var(--ink-soft); }
  .msg.cust { flex-direction: row-reverse; }
  .msg.cust .bubble { border-radius: 30px 8px 30px 30px; background: #1B2129; border: 1px solid rgba(255,255,255,0.10); }
  .msg .who { font-size: 21px; color: var(--ink-muted); margin: 0 8px 8px; }
  .msg .col { display: flex; flex-direction: column; }
  .msg.cust .col { align-items: flex-end; }
  .chat .aside { margin-top: 8px; text-align: center; font-size: 26px; color: var(--ink-muted); line-height: 1.6; }
  .chat .aside strong { color: var(--accent); font-weight: 600; }
  .list { margin-top: 44px; display: flex; flex-direction: column; gap: 26px; }
  .list .item { background: #171D23; border: 1px solid rgba(43,217,153,0.16); border-radius: 30px; box-shadow: var(--card-shadow); padding: 34px 40px; display: flex; gap: 30px; align-items: flex-start; }
  .list .chip { flex: none; width: 66px; height: 66px; border-radius: 20px; background: linear-gradient(135deg, #2BD999 0%, #1FA97A 100%); color: #0F1115; font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; font-size: 27px; font-weight: 500; display: flex; align-items: center; justify-content: center; }
  .list .t { font-size: 32px; font-weight: 600; line-height: 1.5; }
  .list .d { margin-top: 10px; font-size: 26px; line-height: 1.65; color: var(--ink-muted); }
  .list .d strong { color: var(--ink-soft); font-weight: 500; }
  .list .quote { margin: 6px 0 0; padding: 14px 22px; background: var(--accent-tint); border-left: 5px solid var(--accent); border-radius: 6px 18px 18px 6px; font-size: 25px; color: var(--ink); }
  .clash { margin-top: 52px; display: flex; align-items: stretch; gap: 24px; }
  .clash .num { flex: 1; border-radius: 32px; padding: 46px 30px 40px; text-align: center; }
  .clash .num.a { background: var(--canvas-deep); border: 1px solid rgba(43,217,153,0.2); box-shadow: var(--card-shadow); }
  .clash .num.b { background: var(--accent); color: #0F1115; }
  .clash .v { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; font-size: 108px; font-weight: 700; line-height: 1; letter-spacing: -0.01em; }
  .clash .num.a .v { color: var(--accent); }
  .clash .u { margin-top: 16px; font-size: 27px; font-weight: 600; }
  .clash .e { margin-top: 12px; font-size: 23px; line-height: 1.6; }
  .clash .num.a .e { color: var(--ink-muted); }
  .clash .num.b .e { color: rgba(15,17,21,0.66); }
  .clash .mid { flex: none; align-self: center; font-size: 34px; font-weight: 700; color: var(--ink-muted); letter-spacing: 0.08em; }
  .seq { margin-top: 40px; display: flex; align-items: center; gap: 20px; justify-content: center; }
  .lab { margin-top: 44px; background: #171D23; border: 1px solid rgba(43,217,153,0.2); border-radius: 34px; box-shadow: var(--card-shadow); padding: 44px 48px; }
  .lab .k { font-size: 23px; font-weight: 600; letter-spacing: 0.26em; color: var(--accent); }
  .lab h3 { margin-top: 18px; font-size: 42px; font-weight: 700; line-height: 1.4; }
  .lab .card { margin-top: 30px; background: var(--accent-tint); border-radius: 24px; padding: 30px 36px; }
  .lab .card .row { display: flex; gap: 16px; align-items: baseline; padding: 10px 0; }
  .lab .card .q { flex: none; font-size: 26px; color: var(--accent); font-weight: 700; font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; }
  .lab .card .row p { font-size: 29px; line-height: 1.6; }
  .lab .ask { margin-top: 30px; font-size: 30px; font-weight: 600; line-height: 1.65; }
  .lab .ask .hl { color: var(--accent); }
  .lab .res { margin-top: 16px; font-size: 26px; line-height: 1.7; color: var(--ink-muted); }
  .lab .res strong { color: var(--ink-soft); font-weight: 500; }
  .brandfoot { margin-top: 46px; display: flex; align-items: center; gap: 26px; background: var(--accent); border-radius: 30px; padding: 34px 40px; color: #0F1115; }
  .brandfoot svg { flex: none; width: 72px; height: 72px; }
  .brandfoot .slogan { font-size: 31px; font-weight: 600; line-height: 1.55; }
  .brandfoot .sub { margin-top: 8px; font-size: 23px; color: rgba(15,17,21,0.72); letter-spacing: 0.06em; }
  .interact { margin-top: 34px; margin-bottom: 40px; text-align: center; font-size: 26px; color: var(--ink-muted); }
  .interact strong { color: var(--accent); font-weight: 600; }
  .page.tight { padding-bottom: 72px; }
  .page.tight .sec h2 { font-size: 56px; }
  .page.tight .lab { margin-top: 34px; padding: 36px 44px; }
  .page.tight .lab h3 { font-size: 38px; }
  .page.tight .lab .card { margin-top: 24px; padding: 24px 32px; }
  .page.tight .lab .ask { margin-top: 24px; font-size: 28px; }
  .page.tight .lab .res { font-size: 25px; line-height: 1.62; }
  .page.tight .brandfoot { margin-top: 32px; padding: 28px 36px; }
  .page.tight .brandfoot svg { width: 62px; height: 62px; }
  .page.tight .brandfoot .slogan { font-size: 29px; }
  .page.tight .interact { margin-top: 24px; font-size: 25px; }
  .page.dense .chat { margin-top: 36px; gap: 22px; }
  .page.dense .msg .bubble { padding: 20px 30px; font-size: 28px; }
  .page.dense .msg .ava { width: 64px; height: 64px; font-size: 23px; border-radius: 20px; }
  .page.dense .sec h2 { font-size: 56px; }
  .page.dense .chat .aside { font-size: 25px; }
  .page.dense .assert { padding: 28px 40px; font-size: 31px; }
  /* 溢出检测标记(系统注入,非 skill 模板) */
  .page.overflow-flagged { outline: 6px solid #ff4d4f; outline-offset: -6px; }
`;
