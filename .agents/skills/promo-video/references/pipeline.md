# pipeline.md · 命令级细节与工具坑

## 工具链（本机 macOS）

| 用途       | 工具                               | 备注                                                                            |
| ---------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| 画布截图   | puppeteer-core（/tmp/video-tools） | 驱动本机 Chrome，`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` |
| 视频       | ffmpeg-static（npm）               | homebrew ffmpeg 已断链勿用；无 ffprobe                                          |
| 测音频时长 | `afinfo`（系统自带）               |                                                                                 |
| 速渲 TTS   | `say -v Tingting -r 178`           | 婷婷 zh_CN，输出 aiff，约 4.2 字/秒                                             |
| 正式 TTS   | MiniMax（用户自己生成）            | 8 段同音色同语速，SSML 见 narration 文件                                        |

### /tmp/video-tools 依赖坑

- `/tmp` 重启即失。每次开工先检查，缺失则重建：
  ```bash
  mkdir -p /tmp/video-tools && cd /tmp/video-tools && \
    ([ -f package.json ] || npm init -y >/dev/null) && npm i puppeteer-core ffmpeg-static
  ```
- **两个包必须一起装**：单独 `npm i puppeteer-core` 会 prune 掉 ffmpeg-static；node_modules 可能残缺（目录在 index.js 缺，报 ERR_MODULE_NOT_FOUND）。

## 婷婷速渲 8 段

```bash
cd marketing/<客户目录>   # 自有主版本按版本归档在 intro-video/vN/
for i in 1..8: say -v Tingting -r 178 -o assets/narrN-$i.aiff "<第 $i 段文案（去 SSML、去书名号）>"
```

## 渲染脚本要改的四处

从上一版客户目录（或主管线版本文件夹 `intro-video/v4/`）复制 `render-v*-quick.sh` → 本客户目录 `render-vN-quick.sh`（脚本内 `MAIN=../intro-video` 指向主管线共享资源，保持不动）：

1. 音频前缀 `narr(N-1)-` → `narrN-`（narr_file 函数内）
2. `SLIDES_DIR=...slides(N-1)` → `slidesN`
3. `TMP=assets/tmp(N-1)` → `tmpN`
4. `OUT=remo-intro-for-<对象>-quick.mp4`；正式版用 `OUT=remo-intro-for-<对象>-vN.mp4 ./render-vN-quick.sh`

脚本逻辑（不用重写，理解即可）：旁白时长 + 0.7s 呼吸 = 节拍时长 → 生成 `?d=总秒数&t=各拍起点` → capture4.mjs 逐帧截 15360px 长画布 → 拼视频 → 旁白按节拍起点 adelay(+0.35s) 混音 → BGM 循环 + sidechain 闪避（`BGM_VOL=0.4`，暖叙事用主目录 bgm.mp3——脚本已带 `../intro-video/assets/bgm.mp3` 回退，勿用 bgm-energetic.mp3）。

## 对位验证

```bash
FF=/tmp/video-tools/node_modules/ffmpeg-static/ffmpeg
$FF -i assets/tmpN/narr.wav -af silencedetect=noise=-38dB:d=0.6 -f null - 2>&1 | grep silence_end
```

- 取 silence_end（语音起始），与渲染日志 `beats:` 逐拍比对，目标 = 拍起点 + 0.35s ± 0.25s
- **必须对混 BGM 前的 narr.wav**；成片混音里 BGM 铺底测不出段间静音
- MiniMax 音频自带 0.1–0.25s 头部静音、段内 ≥0.6s 自然停顿会产生多余 silence_end，都属正常

## 抽帧核验

```bash
$FF -y -loglevel error -ss <秒> -i <成片.mp4> -frames:v 1 /tmp/check-拍号.png
```

取各拍动画完成后的时刻（拍起点 + 最大延迟 + 1s，且 < 下一拍起点）。图片经 Read→CDN 后用视觉模型逐字转写屏上文字核对。

## 布局实测（比视觉核验可靠）

```js
const m = await page.evaluate(() =>
  [...document.querySelectorAll('.status,.brand,.member,.goods,.tabbar')].map((e) => ({
    cls: e.className.split(' ')[0],
    top: Math.round(e.getBoundingClientRect().top),
    bottom: Math.round(e.getBoundingClientRect().bottom),
  })),
);
```

固定高度 flex 容器：若某块 bottom 超出容器或高度远小于 CSS 设定，就是被子项被压缩——给 `.容器 > * { flex-shrink: 0 }`。

## 封面合成（确认用户要拼进视频后）

```bash
scripts/prepend-cover.sh <cover.png> <in.mp4> <out.mp4> [秒数=2.6]
```

等价 ffmpeg：封面 loop 出 2.6s（fade in 0.5 / out 0.4）→ concat 到片头；**音轨 adelay 同样毫秒数同移**，旁白-画面对位不变。合成后验证 Duration = 原 + 2.6s，抽帧看首帧。

## 提交规范

- mp4 不入库（历史一贯如此）；narration/slides/render 脚本/音频 aiff+mp3/PNG 入库
- commitlint：body 每行 ≤100 字符，中文也会被查
- 分组：`docs(marketing): ...`（物料）与 `chore(marketing): ...`（音频）分开
