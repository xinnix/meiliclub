#!/bin/bash
# 如故 Remo 介绍视频合成脚本 v2（确定性拼装）
# 旁白: assets/narr-1.{mp3,wav,m4a,aiff,...}（同名多格式取最新，7 段）
# BGM:  assets/bgm.{mp3,m4a,wav,...} 可选，自动循环铺满 + 说话时闪避；无则纯旁白
# 用法: ./render.sh；OUT=xxx.mp4 指定输出名；BGM_VOL=0.85 调音乐音量
#
# 时线方案（无全局偏移语义，全部局部可验证）：
#   clip-i   = 单图 zoompan 动效，时长 = 旁白时长 + 1.0s
#   disolve-k = clip-k 末 1s（alpha 淡出）叠 clip-(k+1) 首 1s → 真 1s 叠化
#   成片     = clip1(去尾1s) + d1 + clip2(去首尾各1s) + d2 + ... + clip7(去头1s) 精确 concat
#   场景 i 可见起点 = Σ_{j<i} dur_j - (i-1)*T；旁白 i 起点 = 可见起点 + 0.4s
set -euo pipefail
cd "$(dirname "$0")"

FF=${FF:-/tmp/video-tools/node_modules/ffmpeg-static/ffmpeg}
OUT=${OUT:-remo-intro-16x9.mp4}
FPS=30
T=1.0          # 叠化时长(秒)
N=7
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
  echo "narr-$1 音频缺失（放 assets/narr-1.mp3 等，见 narration.md）" >&2
  return 1
}

dur_of() {
  local d
  d=$(afinfo "$1" 2>/dev/null | grep "estimated duration" | grep -oE '[0-9]+\.[0-9]+' | head -1)
  [ -z "$d" ] && d=$($FF -i "$1" 2>&1 | awk -F'[:,]' '/Duration:/{printf "%.3f", $2*3600+$3*60+$4}' | head -1)
  [ -n "$d" ] && { echo "$d"; return 0; }
  echo "无法读取时长: $1" >&2; return 1
}

# ---- 1. 旁白时长 -> 每景帧数/时长 ----
FRAMES=(); DUR=(); SUM=0
for i in $(seq 1 $N); do
  f=$(narr_file "$i")
  d=$(dur_of "$f")
  fr=$(awk -v d="$d" -v fps="$FPS" 'BEGIN{printf "%d", (d+1.0)*fps}')
  du=$(awk -v f="$fr" -v fps="$FPS" 'BEGIN{printf "%.4f", f/fps}')
  FRAMES+=("$fr"); DUR+=("$du")
  SUM=$(awk -v s="$SUM" -v v="$du" 'BEGIN{printf "%.4f", s+v}')
done
TOTAL=$(awk -v s="$SUM" -v n="$N" -v tr="$T" 'BEGIN{printf "%.4f", s-(n-1)*tr}')
echo "scene durs: ${DUR[*]}"; echo "total video: ${TOTAL}s"

# ---- 2. 每景 Ken Burns 片段 (3840x2160 -> 1920x1080) ----
for i in $(seq 1 $N); do
  frames=${FRAMES[$((i-1))]}
  if [ $((i % 2)) -eq 1 ]; then z="1+0.085*on/$frames"; else z="1.085-0.085*on/$frames"; fi
  $FF -y -loglevel error -i "assets/scene-$i.png" \
    -vf "zoompan=z='$z':x='iw/2-(iw/zoom)/2':y='ih/2-(ih/zoom)/2':d=$frames:s=1920x1080:fps=$FPS" \
    -frames:v "$frames" -r $FPS -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p "$TMP/clip-$i.mp4"
  echo "clip-$i ok (${FRAMES[$((i-1))]}f)"
done

# ---- 3. 局部叠化段 k=1..6：clip-k 末 T 秒(alpha淡出) 叠 clip-(k+1) 首 T 秒 ----
for k in $(seq 1 6); do
  $FF -y -loglevel error -i "$TMP/clip-$k.mp4" -i "$TMP/clip-$((k+1)).mp4" -filter_complex \
"[0:v]trim=start=$(awk -v d="${DUR[$((k-1))]}" -v tr="$T" 'BEGIN{printf "%.4f", d-tr}'),setpts=PTS-STARTPTS,format=yuva420p,fade=t=out:st=0:d=$T:alpha=1[a];[1:v]trim=end=$T,setpts=PTS-STARTPTS[b];[b][a]overlay=format=auto:shortest=1" \
    -frames:v 30 -r $FPS -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p "$TMP/dissolve-$k.mp4"
  echo "dissolve-$k ok"
done

# ---- 4. concat：clip1(去尾) + d1 + clip2..6(去首尾) + d6 + clip7(去头) ----
F="[0:v]trim=end=$(awk -v d="${DUR[0]}" -v tr="$T" 'BEGIN{printf "%.4f", d-tr}'),setpts=PTS-STARTPTS[p1];"
for k in $(seq 2 6); do
  F+="[$((k-1)):v]trim=start=$T:end=$(awk -v d="${DUR[$((k-1))]}" -v tr="$T" 'BEGIN{printf "%.4f", d-tr}'),setpts=PTS-STARTPTS[p$k];"
done
F+="[6:v]trim=start=$T,setpts=PTS-STARTPTS[p7];"
# 交错顺序: p1 d1 p2 d2 ... p6 d6 p7
CATS="[p1][d1]"
for k in $(seq 2 7); do CATS+="[p$k]"; [ "$k" -le 6 ] && CATS+="[d$k]"; done
for k in $(seq 1 6); do F+="[$((k+6)):v]setpts=PTS-STARTPTS[d$k];"; done
F+="${CATS}concat=n=13:v=1:a=0[v]"
$FF -y -loglevel error \
  -i "$TMP/clip-1.mp4" -i "$TMP/clip-2.mp4" -i "$TMP/clip-3.mp4" -i "$TMP/clip-4.mp4" \
  -i "$TMP/clip-5.mp4" -i "$TMP/clip-6.mp4" -i "$TMP/clip-7.mp4" \
  -i "$TMP/dissolve-1.mp4" -i "$TMP/dissolve-2.mp4" -i "$TMP/dissolve-3.mp4" \
  -i "$TMP/dissolve-4.mp4" -i "$TMP/dissolve-5.mp4" -i "$TMP/dissolve-6.mp4" \
  -filter_complex "$F" -map "[v]" \
  -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p "$TMP/video.mp4"
echo "concat ok"

# ---- 5. 旁白按场景起点对位混音 ----
AIN=(); ACHAIN=""; MIXIN=""
START=0
for i in $(seq 1 $N); do
  f=$(narr_file "$i")
  AIN+=(-i "$f")
  if [ "$i" -gt 1 ]; then
    START=$(awk -v s="$START" -v d="${DUR[$((i-2))]}" -v tr="$T" 'BEGIN{printf "%.4f", s+d-tr}')
  fi
  DELAY=$(awk -v s="$START" 'BEGIN{printf "%d", s*1000+400}')
  ACHAIN+="[$((i-1)):a]aformat=sample_rates=44100:channel_layouts=mono,adelay=$DELAY:all=1[a$((i-1))];"
  MIXIN+="[a$((i-1))]"
done
FADEA=$(awk -v t="$TOTAL" 'BEGIN{print t-1.2}')
ACHAIN+="${MIXIN}amix=inputs=$N:normalize=0,apad,atrim=0:$TOTAL,afade=t=out:st=$FADEA:d=1.2[narr]"
$FF -y -loglevel error "${AIN[@]}" -filter_complex "$ACHAIN" -map "[narr]" -c:a pcm_s16le "$TMP/narr.wav"
echo "audio ok"

# ---- 6. BGM（可选）：循环铺满 + 首尾淡入出 + 说话闪避 ----
SRC_AUDIO="$TMP/narr.wav"
BGM=""
for f in assets/bgm.mp3 assets/bgm.m4a assets/bgm.wav assets/bgm.aac assets/bgm.ogg assets/bgm.flac assets/bgm-synth.wav; do
  [ -f "$f" ] && { BGM=$f; break; }
done
if [ -n "$BGM" ]; then
  BGM_VOL=${BGM_VOL:-0.85}
  FB=$(awk -v t="$TOTAL" 'BEGIN{print (t>6)?t-3:0}')
  $FF -y -loglevel error -stream_loop -1 -i "$BGM" -i "$TMP/narr.wav" -filter_complex \
    "[0:a]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:$TOTAL,afade=t=in:st=0:d=2.5,afade=t=out:st=$FB:d=3,volume=$BGM_VOL[bed];\
[bed][1:a]sidechaincompress=threshold=0.02:ratio=6:attack=180:release=1000[duck];\
[duck][1:a]amix=inputs=2:normalize=0,alimiter=limit=0.95[mix]" \
    -map "[mix]" -c:a pcm_s16le "$TMP/mix.wav"
  SRC_AUDIO="$TMP/mix.wav"
  echo "bgm ok: $BGM (vol=$BGM_VOL)"
fi

# ---- 7. 成片: 全局淡入淡出 + 混流 ----
FADE_OUT=$(awk -v t="$TOTAL" 'BEGIN{print t-0.9}')
$FF -y -i "$TMP/video.mp4" -i "$SRC_AUDIO" \
  -vf "fade=t=in:st=0:d=0.5,fade=t=out:st=$FADE_OUT:d=0.9" \
  -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ac 2 -movflags +faststart -shortest \
  "$OUT"
ls -la "$OUT"
echo "DONE: $OUT (${TOTAL}s)"
