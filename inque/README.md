# INQUE: a live face for a real Commodore 64

INQUE is an animatronic singer with a CRT for a head. This project is the face:
a program for a stock Commodore 64 (breadbin, 1702 monitor) that draws his
eyes, brows and mouth, sings along to a timed show, and pops Christmas scenery
on screen. It comes with a studio for animating him by hand, by script, or with
an AI.

Nothing here depends on the rest of this repository.

## What is in the box

| | |
|---|---|
| `dist/inque.prg` | the C64 program: face, drawings and shows in one file |
| `dist/inque.d64` | the same on a disk image, for the Pi1541 |
| `dist/inque-studio.html` | the studio, one page, works offline |
| `shows/` | show scripts (show 1 is F1 on the C64, show 2 is F3, show 3 is F5) |
| `face/` | every drawing: mouths, eyes, brows, props, scenes |
| `docs/ANIMATING.md` | how to write a show, for people and for AI assistants |
| `c64/` `core/` `cli/` `tools/` `tests/` | the program's source, the tools and the checks |

## The shows

| | key | |
|---|---|---|
| `shows/1-extraordinary-merry-christmas.show` | F1 | the song: INQUE and Barbara's duet, 3:42 |
| `shows/2-jingle-demo.show` | F3 | a short Jingle Bells demo with no recording, to try things out |
| `shows/3-attract.show` | F5 | a quiet loop for when nothing else is running |

### The song

INQUE stands to Barbara's left. In show 1 he sings the male lead lines and
everything the two voices sing together, and turns to watch her (his eyes go to
the right of the screen) while she sings alone:

| | | INQUE |
|---|---|---|
| 0:00 | intro | a snowy night, then he appears in his Santa hat |
| 0:09 | verse 1, first four lines | sings |
| 0:24 | verse 1, last four lines | watches Barbara, holly round the screen |
| 0:40 | chorus | sings with her, fairy lights round the screen |
| 1:08 | break | the Christmas tree |
| 1:13 | verse 2, first four lines | sings (she has a harmony over him) |
| 1:28 | verse 2, last four lines | watches Barbara, candy-cane frame |
| 1:44 | chorus | sings with her |
| 2:14 | bridge | sings with her, to her |
| 2:28 | last two choruses and ending | sings with her; snow falls, and in the last chorus the frames take turns |
| 3:40 | end | MERRY CHRISTMAS card, which stays up |

His mouth was timed from the recording: the vocals were split from the music,
every word was given a start and an end time by a speech-to-text service, and
`tools/words-to-lips.mjs` turned the words into mouth shapes. Who sings which
line was worked out from the two voices' pitch, not by ear, so check it against
the recording. Every line he does not sing (Barbara's solo lines, and the
backing singers' echo lines in the choruses) is in the show file as a note
starting with `#`: take the `#` off and he sings it; put one in front of a
`lips` line and he stops. The recording itself is not in this repository.

If his mouth runs a touch early or late against your sound system, change the
one `offset` line near the top of the show (seconds; negative is earlier).

## Putting him on the C64

**TeensyROM+** (the easy way): copy `dist/inque.prg` to its SD card or USB
stick, pick it from the TeensyROM menu.

**Pi1541**: copy `dist/inque.d64` to the Pi1541's SD card (the `1541` folder),
select it on the OLED, then on the C64:

    LOAD"INQUE",8
    RUN

Either way he appears with his neutral face and waits. The program detects NTSC
or PAL by itself and keeps time accordingly.

## Running a show

| key | |
|---|---|
| F1, F3, F5 | start show 1, 2, 3 |
| F7 | stop |
| A S D F G H J K L | mouth shapes while held (ah oh ee oo eh mm big fv l) |
| SPACE | blink while held |
| 1 to 0 | expressions |
| P / RETURN | look at Barbara / look to the front |
| Z X C V | glance left, glance right, brows up, brows down, while held |
| Q W E R T | smile, rest, grin, smirk, frown |
| N / B | snow on and off / automatic blinking on and off |
| M / , | next scene / back to the face |
| Y / U / O | Santa hat on / off / show the face over a scene |

So he can be puppeteered live from the C64's own keyboard with no show at all.

### Starting in time with the music

The show keeps its own clock from the moment it starts, so it needs one cue at
the right moment. Three ways:

1. **From the show computer**, through the TeensyROM+ (see "Live control"
   below). Have whatever starts the song run this at the same moment:

       node cli/inque.mjs start --to <TeensyROM address or serial port> 1

   Add `--from 42` to start 42 seconds in, which is handy in rehearsal.
2. **A contact closure.** Anything that briefly connects pin 6 (fire) to pin 8
   (ground) of control port 1 starts show 1. A relay or opto output from the
   animatronic controller does this; so does the fire button of a joystick.
3. **Press F1** as the song starts.

If the song has a lead-in, put that silence in the script rather than starting
late: the script's times are simply seconds from the cue.

## Animating him

Open **the studio** (`dist/inque-studio.html`, or the INQUE Studio page in
Claude). Load the song, press Play, and:

- **Perform**: tap faces, hold mouth pads, like the C64 keyboard. With Record
  on, everything you do is written into the script at the song's time.
- **Lyrics**: type his lines, then hold one big button for as long as he sings
  each line. The mouth shapes are worked out from the words.
  (`tools/words-to-lips.mjs` does a whole song at once from a transcript with
  word times; see docs/ANIMATING.md.)
- **Script**: the show as plain text. Fix a time, copy a chorus, paste in what
  an AI wrote. Problems are listed with line numbers as you type.
- **Drawings**: paint new mouths, eyes, props and scenes.
- **AI**: a ready-made brief to give any assistant, so it writes cues in the
  right format.
- **C64**: saves `inque.prg` and `inque.d64` with your shows inside.

The script format is in [docs/ANIMATING.md](docs/ANIMATING.md). A taste:

    0:13.0-0:16.0   expr ather                     # sing this line to Barbara
    0:11.0-0:13.0   sing Oh what fun it
    0:16.0-0:18.5   float 1 note 64 22 70 4
    0:39.2-0:43.5   scene merry

## Live control from a computer (TeensyROM+)

With a TeensyROM+ (hardware 0.4, firmware 0.8 or newer) a computer can change
the running face directly, over USB or the network. Needs Node 20 or newer.

    node cli/inque.mjs send  --to 192.168.1.50              send the program and start it
    node cli/inque.mjs do    --to 192.168.1.50 "expr joy; mouth ah"
    node cli/inque.mjs start --to 192.168.1.50 1            start show 1 now
    node cli/inque.mjs start --to 192.168.1.50 1 --from 42  ... from 42 seconds in
    node cli/inque.mjs start --to 192.168.1.50 0            stop

Use the TeensyROM's IP address, or its serial port (`/dev/ttyACM0`) over USB.
The studio's C64 tab can do the same from Chrome or Edge on a computer.

Everything goes through 27 one-byte registers at `$0340` (mouth, eyes, brows,
positions, props, scene, effects, colours). Whatever writes them, the keyboard,
a stored show or a computer, the face follows on the next frame.

## Changing and rebuilding

    sh tools/setup.sh        once: assembler, emulator, test tools (Debian/Ubuntu)
    npm run build            shows/ and face/ -> dist/inque.prg and dist/inque.d64
    npm run studio           -> dist/inque-studio.html
    npm test                 the checks below

Shows are numbered by file name: `shows/1-...`, `shows/2-...`, `shows/3-...`.

## What has been checked, and what has not

Checked, in the VICE emulator (an accurate software C64), for both NTSC and PAL:

- The C64's screen was compared cell by cell against what the studio draws, for
  every mouth, eye, brow, scene and prop, 150 random combinations including
  drawings hanging off every edge, snow, colours and automatic blinking.
- The picture itself was watched frame by frame at real speed through a busy
  stretch (Santa hat on, singing, bobbing, props floating, snow, scenery
  changing): no frame shows a drawing in the wrong colour.
- A stored show was sampled while it played and matched its script; looping,
  starting part-way through and stopping all behave.
- The show clock gains exactly one frame of time per frame (16.715 ms NTSC,
  19.950 ms PAL), so it cannot drift against a real machine's video timing.
- Real key presses: holds, releases, two keys at once, the function keys.
- A closed contact on control port 1 starts show 1.
- `dist/inque.d64` loads and runs from an emulated 1541 drive.
- The song itself, in the finished program: started at six points through its
  length and compared with its script at about 400 moments, then left to run to
  its end.

The song's lip-sync has been checked by measurement only (word times from the
recording, and the program against the script). Nobody has yet watched it
against the music on the real screen, so expect to adjust `offset` and perhaps
a line or two by ear.

Checked against a stand-in written from the TeensyROM firmware's source, not the
device: the byte-level conversation for sending files and changing memory.

**Not yet checked on real hardware**: the program on an actual C64 and 1702,
loading from the actual Pi1541, and the live link to a TeensyROM+. First power-on is
the real test; if the live link misbehaves, the program, keyboard and contact
start do not depend on it.
