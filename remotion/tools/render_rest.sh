#!/bin/bash
# Faster render for the remaining chunks (0.75 scale), then upscale and join with chunk 0.
cd "$(dirname "$0")/.."
for i in 1 2; do
  a=$((i*6000)); b=$((a+5999))
  [ -f out/chunks/part$i.mp4 ] && continue
  npx remotion render src/index.ts Stokka10 out/chunks/part$i.mp4 --frames=$a-$b --scale=0.75 --browser-executable=/opt/pw-browsers/chromium --concurrency=4 --crf=20 --log=info 2>&1 | grep -E "Encoded|Error|error" | tail -1
  echo "chunk $i done $(date +%T)"
done
ffmpeg -y -loglevel error -i out/chunks/part0.mp4 -i out/chunks/part1.mp4 -i out/chunks/part2.mp4 \
  -filter_complex "[0:v]scale=1920:1080:flags=lanczos,setsar=1[a];[1:v]scale=1920:1080:flags=lanczos,setsar=1[b];[2:v]scale=1920:1080:flags=lanczos,setsar=1[c];[a][b][c]concat=n=3:v=1:a=0[v]" \
  -map "[v]" -c:v libx264 -preset veryfast -crf 19 -pix_fmt yuv420p out/stokka-10min.mp4
echo "ALL DONE $(date +%T)"
