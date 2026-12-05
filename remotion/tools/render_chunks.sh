#!/bin/bash
# Renders the 10:00 video in 3 chunks, then joins them losslessly.
cd "$(dirname "$0")/.."
mkdir -p out/chunks
for i in 0 1 2; do
  a=$((i*6000)); b=$((a+5999))
  [ -f out/chunks/part$i.mp4 ] && continue
  npx remotion render src/index.ts Stokka10 out/chunks/part$i.mp4 --frames=$a-$b --browser-executable=/opt/pw-browsers/chromium --concurrency=4 --crf=20 --log=info 2>&1 | grep -E "Rendered|Encoded|Error|error" | tail -2
  echo "chunk $i done $(date +%T)"
done
printf "file 'chunks/part0.mp4'\nfile 'chunks/part1.mp4'\nfile 'chunks/part2.mp4'\n" > out/list.txt
ffmpeg -y -loglevel error -f concat -safe 0 -i out/list.txt -c copy out/stokka-10min.mp4
echo "ALL DONE $(date +%T)"
