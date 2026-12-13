#!/usr/bin/env bash
# Builds public/sounds/*.mp3 from CC0 Freesound recordings (see public/sounds/CREDITS.md).
# Only trims, fades and level-matches the original recordings; nothing is synthesised.
# Usage: SRC=<dir with <freesound-id>.mp3 previews> bash scripts/make-sounds.sh
set -euo pipefail
SRC=${SRC:?set SRC}; OUT=public/sounds
cut() { # name id start duration fadeout
  local tmp; tmp=$(mktemp --suffix=.wav)
  ffmpeg -v error -y -i "$SRC/$2.mp3" -ac 1 -ar 44100 \
    -af "atrim=start=$3:duration=$4,asetpts=PTS-STARTPTS,highpass=f=70,afade=t=in:d=0.004,afade=t=out:st=$(awk "BEGIN{print $4-$5}"):d=$5" "$tmp"
  local peak; peak=$(ffmpeg -i "$tmp" -af volumedetect -f null - 2>&1 | sed -n 's/.*max_volume: \(-\?[0-9.]*\) dB/\1/p')
  local gain; gain=$(awk "BEGIN{print -3 - ($peak)}")
  ffmpeg -v error -y -i "$tmp" -af "volume=${gain}dB" -codec:a libmp3lame -b:a 96k "$OUT/$1.mp3"
  rm -f "$tmp"; echo "$1 <- $2 @$3 (+${gain}dB)"
}
cut move       366065 1.10  0.28 0.12
cut capture    629182 2.50  0.32 0.14
cut check      366065 18.67 0.34 0.15
cut castle     396705 0.00  0.73 0.15
cut promote    733927 3.80  0.72 0.18
cut start      848752 0.00  1.20 0.40
cut end        707342 0.10  1.70 0.50
cut lowtime    733929 1.82  1.10 0.25
