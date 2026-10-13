#!/bin/bash
# 封面拼进视频片头：./prepend-cover.sh <cover.png> <in.mp4> <out.mp4> [秒数=2.6]
# 视频 concat 2.6s 封面（淡入0.5/淡出0.4），音轨同毫秒 adelay —— 旁白-画面对位不变
set -euo pipefail

FF=${FF:-/tmp/video-tools/node_modules/ffmpeg-static/ffmpeg}
[ $# -ge 3 ] || { echo "用法: $0 <cover.png> <in.mp4> <out.mp4> [秒数=2.6]"; exit 1; }
COVER=$1; IN=$2; OUT=$3; DUR=${4:-2.6}

[ -x "$FF" ] || { echo "ffmpeg 不可用: $FF（先 cd /tmp/video-tools && npm i ffmpeg-static puppeteer-core）" >&2; exit 1; }
[ -f "$COVER" ] || { echo "封面不存在: $COVER" >&2; exit 1; }
[ -f "$IN" ] || { echo "视频不存在: $IN" >&2; exit 1; }

FADE_OUT=$(awk -v d="$DUR" 'BEGIN{printf "%.2f", d-0.4}')
MS=$(awk -v d="$DUR" 'BEGIN{printf "%d", d*1000}')

$FF -y -loglevel error -loop 1 -t "$DUR" -framerate 30 -i "$COVER" -i "$IN" -filter_complex \
"[0:v]scale=1920:1080,setsar=1,format=yuv420p,fade=t=in:st=0:d=0.5,fade=t=out:st=${FADE_OUT}:d=0.4[c];\
[1:v]setsar=1,format=yuv420p[m];[c][m]concat=n=2:v=1:a=0[v];[1:a]adelay=${MS}:all=1[a]" \
-map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 19 -c:a aac -b:a 192k -ac 2 \
-movflags +faststart "$OUT"

$FF -i "$OUT" 2>&1 | grep Duration || true
echo "DONE: ${OUT}（封面 ${DUR}s 已拼入片头，音画同移）"
