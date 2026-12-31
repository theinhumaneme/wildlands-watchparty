#!/usr/bin/env bash
# Makes the one-second clips that show whether a browser can really play a kind of video. They're part of the app, so
# they are committed.
set -euo pipefail
cd "$(dirname "$0")/.."
out=public/codec
mkdir -p "$out"
clip() {
  local name=$1
  shift
  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=s=320x180:r=24:d=1.2" -an "$@" \
    -movflags +frag_keyframe+empty_moov+default_base_moof "$out/$name.mp4"
}
clip h264 -c:v libx264 -crf 30 -profile:v high -pix_fmt yuv420p
clip hevc -c:v libx265 -crf 32 -pix_fmt yuv420p -tag:v hvc1 -x265-params log-level=error
clip hevc10 -c:v libx265 -crf 32 -pix_fmt yuv420p10le -tag:v hvc1 -x265-params log-level=error
ls -l "$out"
