#!/bin/bash
# 如故 Remo 推介视频 v7 速版合成脚本（「老刘护肤俱乐部」· 皮肤精老刘定制）
#   画面 = slides7/（v4 单镜画布的皮肤精老刘定制文案皮肤）
#   旁白 = assets/narr7-1..8.*（婷婷速渲或 MiniMax 正式版，见 narration-v7.md）
#   BGM 优先 bgm.mp3（暖民谣；v7 是「他在被照顾」的叙事，不用电子曲）
# 用法: ./render-v7-quick.sh          → remo-intro-for-laoliu-quick.mp4
#       OUT=remo-intro-for-laoliu-v7.mp4 ./render-v7-quick.sh
set -euo pipefail
cd "$(dirname "$0")"

FF=${FF:-/tmp/video-tools/node_modules/ffmpeg-static/ffmpeg}
OUT=${OUT:-remo-intro-for-laoliu-quick.mp4}
FPS=30
N=8
LEAD=0.35 # 旁白滞后节拍开头
PAD=0.7   # 每节拍在旁白外留出的呼吸
TMP=assets/tmp7
mkdir -p "$TMP"

[ -x "$FF" ] || {
  echo "ffmpeg 不可用: $FF" >&2
  echo "请: cd /tmp/video-tools && npm i ffmpeg-static puppeteer-core" >&2
  exit 1
}

narr_file() {
  local best="" best_t=0
  for e in aiff aif wav mp3 m4a aac flac ogg; do
    local f="assets/narr7-$1.$e"
    if [ -f "$f" ]; then
      local t; t=$(stat -f %m "$f")
      if [ "$t" -gt "$best_t" ]; then best="$f"; best_t="$t"; fi
    fi
  done
  [ -n "$best" ] && { echo "$best"; return 0; }
  echo "narr7-$1 音频缺失（见 narration-v7.md）" >&2; return 1
}

dur_of() {
  local d
  d=$(afinfo "$1" 2>/dev/null | grep "estimated duration" | grep -oE '[0-9]+\.[0-9]+' | head -1)
  [ -z "$d" ] && d=$($FF -i "$1" 2>&1 | awk -F'[:,]' '/Duration:/{printf "%.3f", $2*3600+$3*60+$4}' | head -1)
  [ -n "$d" ] && { echo "$d"; return 0; }
  echo "无法读取时长: $1" >&2; return 1
}

# ---- 1. 节拍时长清单 + 绝对开始时间 ----
DUR=(); TOTAL=0
: > "$TMP/scenes.txt"
for i in $(seq 1 $N); do
  f=$(narr_file "$i"); d=$(dur_of "$f")
  sd=$(awk -v d="$d" -v p="$PAD" 'BEGIN{printf "%.3f", d+p}')
  DUR+=("$sd")
  echo "$i $d $sd" >> "$TMP/scenes.txt"
  TOTAL=$(awk -v t="$TOTAL" -v v="$sd" 'BEGIN{printf "%.4f", t+v}')
done
echo "── 节拍清单（段 旁白 节拍）"; cat "$TMP/scenes.txt"

TIMES="0"; ACC=0
for i in $(seq 2 $N); do
  ACC=$(awk -v a="$ACC" -v d="${DUR[$((i-2))]}" 'BEGIN{printf "%.4f", a+d}')
  TIMES="$TIMES,$ACC"
done
echo "total: ${TOTAL}s · beats: $TIMES"

# ---- 2. 逐帧渲染（单镜连续画布）----
ROOT="$PWD"
cp capture4.mjs /tmp/video-tools/capture4.mjs
(cd /tmp/video-tools && SLIDES_DIR="$ROOT/slides7" node capture4.mjs "$TOTAL" "$TIMES" "$ROOT/$TMP/seq")

# ---- 3. 序列帧 → 成片视频 ----
FRAMES=$(awk -v d="$TOTAL" -v fps="$FPS" 'BEGIN{printf "%d", d*fps}')
$FF -y -loglevel error -framerate $FPS -start_number 1 -i "$TMP/seq/f%05d.jpg" \
  -frames:v "$FRAMES" -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p "$TMP/video.mp4"
echo "video ok ($FRAMES frames)"

# ---- 4. 旁白按节拍起点对位混音 ----
AIN=(); ACHAIN=""; MIXIN=""
for i in $(seq 1 $N); do
  f=$(narr_file "$i")
  AIN+=(-i "$f")
  if [ "$i" -gt 1 ]; then
    START=$(awk -v s="${START:-0}" -v d="${DUR[$((i-2))]}" 'BEGIN{printf "%.4f", s+d}')
  else
    START=0
  fi
  DELAY=$(awk -v s="$START" -v l="$LEAD" 'BEGIN{printf "%d", (s+l)*1000}')
  ACHAIN+="[$((i-1)):a]aformat=sample_rates=44100:channel_layouts=mono,adelay=$DELAY:all=1[a$((i-1))];"
  MIXIN+="[a$((i-1))]"
done
FADEA=$(awk -v t="$TOTAL" 'BEGIN{print t-1.2}')
ACHAIN+="${MIXIN}amix=inputs=$N:normalize=0,apad,atrim=0:$TOTAL,afade=t=out:st=$FADEA:d=1.2[narr]"
$FF -y -loglevel error "${AIN[@]}" -filter_complex "$ACHAIN" -map "[narr]" -c:a pcm_s16le "$TMP/narr.wav"
echo "narration ok"

# ---- 5. BGM（循环铺满 + 旁白闪避）—— v7 优先暖曲 ----
SRC_AUDIO="$TMP/narr.wav"
BGM=""
for f in assets/bgm.mp3 assets/bgm.m4a assets/bgm.wav assets/bgm-energetic.mp3; do
  [ -f "$f" ] && { BGM=$f; break; }
done
if [ -n "$BGM" ]; then
  BGM_VOL=${BGM_VOL:-0.4}
  FB=$(awk -v t="$TOTAL" 'BEGIN{print (t>6)?t-3:0}')
  $FF -y -loglevel error -stream_loop -1 -i "$BGM" -i "$TMP/narr.wav" -filter_complex \
    "[0:a]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:$TOTAL,afade=t=in:st=0:d=1.2,afade=t=out:st=$FB:d=2.5,volume=$BGM_VOL[bed];\
[bed][1:a]sidechaincompress=threshold=0.03:ratio=4:attack=120:release=800[duck];\
[duck][1:a]amix=inputs=2:normalize=0,alimiter=limit=0.89:level=disabled[mix]" \
    -map "[mix]" -c:a pcm_s16le "$TMP/mix.wav"
  SRC_AUDIO="$TMP/mix.wav"
  echo "bgm ok: $BGM (vol=$BGM_VOL)"
else
  echo "bgm: 未找到 assets/bgm*.mp3，仅旁白"
fi

# ---- 6. 成片 ----
FADE_OUT=$(awk -v t="$TOTAL" 'BEGIN{print t-0.8}')
$FF -y -i "$TMP/video.mp4" -i "$SRC_AUDIO" \
  -vf "fade=t=in:st=0:d=0.3,fade=t=out:st=$FADE_OUT:d=0.8" \
  -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ac 2 -movflags +faststart -shortest \
  "$OUT"
ls -la "$OUT"
echo "DONE: $OUT (${TOTAL}s)"
