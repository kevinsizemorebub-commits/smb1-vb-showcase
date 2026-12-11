#!/bin/sh
# One-time setup for rebuilding and testing INQUE on a Debian or Ubuntu machine.
# You do NOT need any of this just to use him: dist/inque.prg and dist/inque.d64
# are ready to copy to the TeensyROM or the Pi1541, and the studio page builds
# the program by itself.
#
#   sh tools/setup.sh        (asks for sudo)
set -e
cd "$(dirname "$0")/.."

sudo apt-get update
sudo apt-get install -y vice 64tass xdotool xvfb

# The VICE emulator ships without the C64's ROM images. They come from the VICE
# project's own source mirror and are not kept in this repository.
BASE=https://raw.githubusercontent.com/VICE-Team/svn-mirror/main/vice/data
for f in basic-901226-01.bin chargen-901225-01.bin kernal-901227-03.bin; do
  [ -f "/usr/share/vice/C64/$f" ] || sudo curl -fsSL "$BASE/C64/$f" -o "/usr/share/vice/C64/$f"
done
D='dos1541-325302-01+901229-05.bin'
[ -f "/usr/share/vice/DRIVES/$D" ] || sudo curl -fsSL "$BASE/DRIVES/$D" -o "/usr/share/vice/DRIVES/$D"

npm install

echo
echo "Ready. Try:  npm run build   (the C64 program)"
echo "             npm run studio  (the studio page)"
echo "             npm test        (emulator checks, a few minutes)"
