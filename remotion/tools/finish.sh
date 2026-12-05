#!/bin/bash
# Waits for chunk 1, then renders chunk 2 at 15fps-equivalent (every 2nd frame) to finish in time, then joins all three at 1080p/30fps.
cd "$(dirname "$0")/.."
until [ -f out/chunks/part1.mp4 ]; do sleep 5; done
pkill -f render_rest.sh; pkill -f "remotion render"; sleep 3
npx remotion render src/index.ts Stokka10 out/chunks/part2.mp4 --frames=12000-17999 --every-nth-frame=2 --scale=0.75 --browser-executable=/opt/pw-browsers/chromium --concurrency=4 --crf=20 --log=info 2>&1 | grep -E "Encoded|Error|error" | tail -1
echo "chunk 2 done $(date +%T)"
ffmpeg -y -loglevel error -i out/chunks/part0.mp4 -i out/chunks/part1.mp4 -i out/chunks/part2.mp4 \
  -filter_complex "[0:v]fps=30,scale=1920:1080:flags=lanczos,setsar=1[a];[1:v]fps=30,scale=1920:1080:flags=lanczos,setsar=1[b];[2:v]framerate=fps=30,scale=1920:1080:flags=lanczos,setsar=1[c];[a][b][c]concat=n=3:v=1:a=0[v]" \
  -map "[v]" -c:v libx264 -preset veryfast -crf 19 -pix_fmt yuv420p out/stokka-10min.mp4
echo "ALL DONE $(date +%T)"
