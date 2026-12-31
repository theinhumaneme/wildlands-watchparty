#!/usr/bin/env bash
# Makes the test films. Every film shows, for each second of its timeline:
#   - a white flash and a 1 kHz beep during the first 100 ms (to measure audio/video sync)
#   - the second number as a 10-bit strip along the top, lowest bit on the left (to check seeks)
# Pass --large to make only the 4 GB film for the memory test.
set -euo pipefail
cd "$(dirname "$0")/.."
out=test/fixtures/media
mkdir -p "$out"
ff() { ffmpeg -hide_banner -loglevel error -y "$@"; }

if [[ "${1:-}" == "--large" ]]; then
  # 60 s of 1080p noise at about 36 Mbps, repeated without re-encoding until it passes 4 GB
  ff -f lavfi -i "testsrc2=s=1920x1080:r=24:d=60,noise=alls=40:allf=t" -f lavfi -i "sine=440:d=60:r=48000" \
    -c:v h264_videotoolbox -b:v 36M -maxrate 40M -bufsize 40M -g 48 -pix_fmt yuv420p -c:a aac "$out/large-part.mkv"
  ff -stream_loop 23 -i "$out/large-part.mkv" -c copy "$out/large.mkv"
  rm "$out/large-part.mkv"
  exit
fi

seconds=120
picture="color=black:s=640x360:r=24:d=$seconds"
picture+=",drawbox=x=0:y=80:w=640:h=280:color=white:t=fill:enable='lt(mod(t,1),0.1)'"
for bit in 0 1 2 3 4 5 6 7 8 9; do
  picture+=",drawbox=x=$((bit * 64)):y=0:w=64:h=64:color=white:t=fill:enable='gte(mod(t,$((2 << bit))),$((1 << bit)))'"
done
beep="0.5*sin(2*PI*1000*t)*lt(mod(t,1),0.1)"
low="0.5*sin(2*PI*400*t)*lt(mod(t,1),0.1)"
stereo="aevalsrc='$beep|$beep':s=48000:d=$seconds"
surround="aevalsrc='$beep|$beep|$beep|0|0|0':c=5.1:s=48000:d=$seconds"
x264=(-c:v libx264 -preset veryfast -pix_fmt yuv420p -g 48)

ff -f lavfi -i "$picture" -f lavfi -i "$stereo" "${x264[@]}" -c:a aac "$out/h264-aac.mp4"
ff -i "$out/h264-aac.mp4" -c copy "$out/h264-aac.mkv" &
ff -i "$out/h264-aac.mp4" -f lavfi -i "$surround" -map 0:v -map 1:a -c:v copy -c:a ac3 "$out/h264-ac3.mkv" &
ff -i "$out/h264-aac.mp4" -f lavfi -i "$surround" -map 0:v -map 1:a -c:v copy -c:a dca -strict -2 "$out/h264-dts.mkv" &
ff -i "$out/h264-aac.mp4" -f lavfi -i "$surround" -map 0:v -map 1:a -c:v copy -c:a truehd -strict -2 "$out/h264-truehd.mkv" &
ff -f lavfi -i "$picture" -i "$out/h264-aac.mp4" -map 0:v -map 1:a -c:v libx265 -preset veryfast -pix_fmt yuv420p10le \
  -x265-params "keyint=48:log-level=error" -c:a copy "$out/hevc10-aac.mkv" &
ff -f lavfi -i "$picture" -i "$out/h264-aac.mp4" -map 0:v -map 1:a -c:v libx264 -preset veryfast -pix_fmt yuv420p \
  -g 240 -keyint_min 240 -sc_threshold 0 -c:a copy "$out/h264-gop10.mkv" &
# Key frames further apart than anyone loads ahead
ff -f lavfi -i "$picture" -i "$out/h264-aac.mp4" -map 0:v -map 1:a -c:v libx264 -preset veryfast -pix_fmt yuv420p \
  -g 1080 -keyint_min 1080 -sc_threshold 0 -c:a copy "$out/h264-gop45.mkv" &
ff -f lavfi -i "$picture" -i "$out/h264-aac.mp4" -map 0:v -map 1:a "${x264[@]}" -x264-params "open-gop=1" -c:a copy "$out/h264-opengop.mkv" &

srt="$out/lines.srt"
: > "$srt"
for ((s = 0; s < seconds; s += 5)); do
  printf '%d\n00:%02d:%02d,000 --> 00:%02d:%02d,000\nLine at %d s\n\n' \
    $((s / 5 + 1)) $((s / 60)) $((s % 60)) $(((s + 2) / 60)) $(((s + 2) % 60)) "$s" >> "$srt"
done
ff -i "$out/h264-aac.mp4" -f lavfi -i "aevalsrc='$low|$low':s=48000:d=$seconds" -i "$srt" \
  -map 0:v -map 0:a -map 1:a -map 2 -map 2 -c:v copy -c:a aac -c:s:0 srt -c:s:1 ass \
  -metadata:s:a:0 language=eng -metadata:s:a:1 language=jpn \
  -metadata:s:s:0 language=eng -metadata:s:s:1 language=jpn "$out/h264-two-audio-subs.mkv" &

# 12 minutes, for checking that everyone stays together
ff -stream_loop 5 -i "$out/h264-aac.mkv" -c copy "$out/long.mkv" &

for job in $(jobs -p); do wait "$job"; done
# Like many films from the web: ten seconds between key frames, and sound that has to be converted
ff -i "$out/h264-gop10.mkv" -i "$out/h264-ac3.mkv" -map 0:v -map 1:a -c copy "$out/h264-gop10-ac3.mkv" &
# 10 minutes at 1.4 Mbps, for passing on between guests
ff -stream_loop 4 -i "$out/h264-dts.mkv" -c copy "$out/h264-dts-long.mkv" &

for job in $(jobs -p); do wait "$job"; done
ls -lh "$out"
