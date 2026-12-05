#!/bin/bash
# Joins the three parts into one 1080p/30fps file once part 3 exists.
cd "$(dirname "$0")/.."
until [ -f out/chunks/part2.mp4 ]; do sleep 5; done
sleep 3
ffmpeg -y -loglevel error -i out/chunks/part0.mp4 -i out/chunks/part1.mp4 -i out/chunks/part2.mp4 \
  -filter_complex "[0:v]scale=1920:1080:flags=lanczos,setsar=1[a];[1:v]scale=1920:1080:flags=lanczos,setsar=1[b];[2:v]scale=1920:1080:flags=lanczos,setsar=1[c];[a][b][c]concat=n=3:v=1:a=0[v]" \
  -map "[v]" -c:v libx264 -preset veryfast -crf 19 -pix_fmt yuv420p out/stokka-10min.mp4
echo "JOINED $(date +%T)"
