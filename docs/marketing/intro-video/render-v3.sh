#!/bin/bash
# 如故 Remo 介绍视频 v3 合成脚本（深色动态版：HTML 动画逐帧渲染 + 硬切 + 激进 BGM）
# 旁白: assets/narr-1.{mp3,wav,m4a,aiff,...}（7 段）；场景时长 = 旁白 + 0.7s
# 用法: ./render-v3.sh；OUT=remo-intro-16x9-v3.mp4；BGM_VOL=1.0
set -euo pipefail
cd "$(dirname "$0")"

FF=${FF:-/tmp/video-tools/node_modules/ffmpeg-static/ffmpeg}
OUT=${OUT:-remo-intro-16x9-v3.mp4}
FPS=30
N=7
LEAD=0.35       # 旁白滞后场景开头
PAD=0.7         # 每景在旁白外留出的呼吸
TMP=assets/tmp
mkdir -p "$TMP"

narr_file() {
  local best="" best_t=0
  for e in aiff aif wav mp3 m4a aac flac ogg; do
    local f="assets/narr-$1.$e"
    if [ -f "$f" ]; then
      local t; t=$(stat -f %m "$f")
      if [ "$t" -gt "$best_t" ]; then best="$f"; best_t=$t; fi
    fi
  done
  [ -n "$best" ] && { echo "$best"; return 0; }
  echo "narr-$1 音频缺失" >&2; return 1
}

dur_of() {
  local d
  d=$(afinfo "$1" 2>/dev/null | grep "estimated duration" | grep -oE '[0-9]+\.[0-9]+' | head -1)
  [ -z "$d" ] && d=$($FF -i "$1" 2>&1 | awk -F'[:,]' '/Duration:/{printf "%.3f", $2*3600+$3*60+$4}' | head -1)
  [ -n "$d" ] && { echo "$d"; return 0; }
  echo "无法读取时长: $1" >&2; return 1
}

# ---- 1. 场景时长清单 ----
DUR=(); TOTAL=0
: > "$TMP/scenes.txt"
for i in $(seq 1 $N); do
  f=$(narr_file "$i"); d=$(dur_of "$f")
  sd=$(awk -v d="$d" -v p="$PAD" 'BEGIN{printf "%.3f", d+p}')
  DUR+=("$sd")
  echo "$i $sd" >> "$TMP/scenes.txt"
  TOTAL=$(awk -v t="$TOTAL" -v v="$sd" 'BEGIN{printf "%.4f", t+v}')
done
echo "scene durs: $(cat "$TMP/scenes.txt" | tr '\n' ' ')"; echo "total: ${TOTAL}s"

# ---- 2. 逐帧渲染动画场景（puppeteer）----
node /tmp/video-tools/capture3.mjs "$TMP/scenes.txt"

# ---- 3. 序列帧 -> 每景 clip ----
for i in $(seq 1 $N); do
  $FF -y -loglevel error -framerate $FPS -start_number 1 -i "$TMP/seq/s$i/f%05d.jpg" \
    -frames:v $(awk -v d="${DUR[$((i-1))]}" -v fps="$FPS" 'BEGIN{printf "%d", d*fps}') \
    -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p "$TMP/clip-$i.mp4"
  echo "clip-$i ok"
done

# ---- 4. 硬切 concat（各 clip 编码参数一致，流复制拼接）----
: > "$TMP/list.txt"
for i in $(seq 1 $N); do echo "file 'clip-$i.mp4'" >> "$TMP/list.txt"; done
$FF -y -loglevel error -f concat -safe 0 -i "$TMP/list.txt" -c copy "$TMP/video.mp4"
echo "concat ok"

# ---- 5. 旁白按场景起点对位混音 ----
AIN=(); ACHAIN=""; MIXIN=""
START=0
for i in $(seq 1 $N); do
  f=$(narr_file "$i")
  AIN+=(-i "$f")
  if [ "$i" -gt 1 ]; then
    START=$(awk -v s="$START" -v d="${DUR[$((i-2))]}" 'BEGIN{printf "%.4f", s+d}')
  fi
  DELAY=$(awk -v s="$START" -v l="$LEAD" 'BEGIN{printf "%d", (s+l)*1000}')
  ACHAIN+="[$((i-1)):a]aformat=sample_rates=44100:channel_layouts=mono,adelay=$DELAY:all=1[a$((i-1))];"
  MIXIN+="[a$((i-1))]"
done
FADEA=$(awk -v t="$TOTAL" 'BEGIN{print t-1.2}')
ACHAIN+="${MIXIN}amix=inputs=$N:normalize=0,apad,atrim=0:$TOTAL,afade=t=out:st=$FADEA:d=1.2[narr]"
$FF -y -loglevel error "${AIN[@]}" -filter_complex "$ACHAIN" -map "[narr]" -c:a pcm_s16le "$TMP/narr.wav"
echo "audio ok"

# ---- 6. BGM（更激进：音量更高、闪避更浅，让音乐有推进感）----
SRC_AUDIO="$TMP/narr.wav"
BGM=""
for f in assets/bgm-energetic.mp3 assets/bgm-energetic.m4a assets/bgm.mp3 assets/bgm.m4a assets/bgm.wav; do
  [ -f "$f" ] && { BGM=$f; break; }
done
if [ -n "$BGM" ]; then
  BGM_VOL=${BGM_VOL:-0.5}
  FB=$(awk -v t="$TOTAL" 'BEGIN{print (t>6)?t-3:0}')
  $FF -y -loglevel error -stream_loop -1 -i "$BGM" -i "$TMP/narr.wav" -filter_complex \
    "[0:a]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:$TOTAL,afade=t=in:st=0:d=1.2,afade=t=out:st=$FB:d=2.5,volume=$BGM_VOL[bed];\
[bed][1:a]sidechaincompress=threshold=0.03:ratio=4:attack=120:release=800[duck];\
[duck][1:a]amix=inputs=2:normalize=0,alimiter=limit=0.89:level=disabled[mix]" \
    -map "[mix]" -c:a pcm_s16le "$TMP/mix.wav"
  SRC_AUDIO="$TMP/mix.wav"
  echo "bgm ok: $BGM (vol=$BGM_VOL)"
fi

# ---- 7. 成片 ----
FADE_OUT=$(awk -v t="$TOTAL" 'BEGIN{print t-0.8}')
$FF -y -i "$TMP/video.mp4" -i "$SRC_AUDIO" \
  -vf "fade=t=in:st=0:d=0.3,fade=t=out:st=$FADE_OUT:d=0.8" \
  -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ac 2 -movflags +faststart -shortest \
  "$OUT"
ls -la "$OUT"
echo "DONE: $OUT (${TOTAL}s)"
