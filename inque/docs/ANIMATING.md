# Animating INQUE

This is the whole language. It is the same whether a person types it, taps it
in the studio, or an AI writes it. Hand this page (or the studio's AI tab,
which writes a shorter brief with the current drawings in it) to any assistant
and it can write a show.

## The stage

INQUE is a pixel face on a real Commodore 64 screen: 80 x 50 chunky pixels,
x from 0 (left) to 79, y from 0 (top) to 49. Cyan eyes, purple brows and mouth,
on black.

**He stands to the LEFT of Barbara.** To look at her he looks to the RIGHT of
the screen. That is built in:

    expr ather      eyes turn to her (key P on the C64)
    expr front      back to the audience (key RETURN)
    expr away       the other way

## A show script

Plain text. One line per cue: a time, then what happens.

    0:12.50          mouth ah              one moment (minutes:seconds)
    0:12.5-0:14.0    eyes closed           a stretch; afterwards it goes back to what it was
    0:20  expr ather for 1.5               the same thing, written as a length
    +0.5             blink                 half a second after the line above
    # a note                               ignored

Times can be `12.5`, `0:12.5` or `1:02.25`. Lines can be in any order.

A cue at one moment **stays** until something changes it. A cue over a stretch
is **temporary**: when it ends, the face returns to whatever it would have been.
So set the mood with moments, and layer short things (a glance, a closed-eye
note, a sung line) on top as stretches.

Lines at the top of the file:

    title Jingle Bells            a name, shown in the studio
    audio song.mp3                which sound file this is timed to (studio only)
    offset 0.15                   shift every cue later (seconds); negative = earlier
    loop on                       start again at the end

`end` marks where the show stops: `0:46.0  end`.

## Singing and talking

    0:30.0-0:33.5   sing Have your-self a mer-ry lit-tle Christ-mas
    0:40.0-0:41.2   say Hello, Barbara!

`sing` picks a mouth shape for each syllable and spreads them over the stretch.

- a hyphen splits syllables: `jin-gle`, `mer-ry`
- `~` holds the note longer: `way~`, `sleigh~~`
- `/` is a short rest with the mouth closed

Use **one line per sung phrase**, from the moment he starts the first word to
the moment he finishes the last. Short phrases give tighter sync than long ones.
`say` is the same but quicker and smaller, for spoken lines.

For one long held note, a single mouth is better than `sing`:

    1:02.0-1:05.5   mouth big

### Exact mouth shapes: `lips`

When you already know the shapes and how long each one lasts, write them out:

    0:16.24   lips ee:0.24 oh:0.44 mm:0.07 ee:0.19 -:0.18 ah:0.57

Each piece is a mouth shape and its length in seconds; `-` is the mouth closed.
The line starts at its time and runs for as long as the pieces add up to. Give
it a time range instead (`0:16.2-0:19.0 lips ...`) and the pieces are stretched
or squeezed to fit, which is a quick way to nudge a phrase that lands early or
late. When the line ends the mouth goes back to what it was, like `sing`.

`lips` is what a song timed from its recording looks like. To make those lines
for a new song, get a transcript with a start and end time for every word (most
speech-to-text tools can give one; it is more accurate on the vocals alone, with
the music split off) and run:

    node tools/words-to-lips.mjs words.json > lips.txt

It prints one `lips` line per sung phrase, with no words in it. Paste the ones
he sings into the show. Set `mouth rest` just before he starts a section and
`mouth smile` when he stops, so his mouth rests closed between phrases.

While he is singing, change his eyes and brows with `eyes`, `brows`, `look`,
`expr ather` and `expr front`. Most other `expr` names set the mouth too and
would show for a moment in the middle of a word.

The mouth shapes, if you want to place them by hand:

| shape | for |
|-------|-----|
| `rest`, `smile` | not singing |
| `mm` | M, B, P |
| `ee` | "ee", "i" as in *bells* |
| `eh` | "e", "a" as in *way* |
| `ah` | "ah", "a" as in *all* |
| `big` | a wide-open belted note |
| `oh` | "oh" |
| `oo` | "oo", W |
| `fv` | F, V |
| `l` | L, TH |
| `grin`, `smirk`, `frown`, `tiny`, `none` | acting |

## The face

    expr <name>       a whole expression at once:
                      neutral happy joy sly surprised serene sad angry love
                      dizzy sleepy wink ather front away santa nohat
    eyes <pose>       open wide closed happy serene sly squint lookl lookr
                      down up heart dot dizzy        (eyel / eyer for one eye)
    brows <pose>      neutral raised arc flat angry sad low none
                      (browl / browr for one brow)
    mouth <shape>     see above
    look left|right|up|down|center      or  look <x> <y>   (eyes shift, -20..20)
    blink             a quick blink (he also blinks by himself: autoblink on|off)
    browy <n>         both brows up (negative) or down; browly / browry for one
    jaw <n>           mouth lower (positive) or higher
    face <x> <y>      slide the whole face; 0 0 is the middle

## Moves

    nod <times>               head nods
    shake <times>             head shakes
    wiggle <times>            eyebrow wiggle
    bob <beat> <depth>        bounce to the beat over a stretch:
                              0:03-0:11  bob 0.5 1   = every half second, 1 pixel

Give `bob` the length of one beat in seconds (60 / tempo).

## Things on screen

Three slots, `prop1` `prop2` `prop3`, each holding one small picture:

    prop1 star 60 8           put a star at x 60, y 8
    prop1 off
    0:16-0:18.5  float 1 note 64 22 70 4      slot 1: a note drifts from 64,22 to 70,4

Props: note heart star zzz bang quest flake holly gift cane bell minitree
ornament candle santahat

`expr santa` puts the Santa hat on him; `expr nohat` takes it off. The hat is
worn on the face: it moves with him and disappears whenever the face does. It
sits low and wide across the top so his brows stay in view under the brim.

## Christmas scenery

    scene tree                full-screen picture instead of the face
    scene off                 back to the face
    snow on | off             falling snow over whatever is showing

Full pictures: tree snowman present merry (MERRY CHRISTMAS) hohoho starnight

Frames, made to go *around* the face:

    scene lights              a string of lights (also: holly, candy)
    faceover on               show the face on top of the scene

Use `hideface on` to blank the face without a scene.

Colours: `color a|b|bg <colour>` and `border <colour>`, with the C64's names
(black white red cyan purple green blue yellow orange brown pink grey ...).

## What works well

- Set `autoblink on` at the start and leave it. Add a closed-eye stretch on long
  held notes.
- A glance at Barbara lands best just before or during a line sung to her:
  `0:13-0:16  expr ather`. Return to the front for the big notes.
- One or two moves per line is plenty. `bob` through a chorus, a `nod` on the
  last word, a `wiggle` on a joke.
- Scenery belongs in the gaps: an instrumental break, her verses, the ending.
  A full `scene` hides the face, so do not put one over a line he sings; use a
  frame with `faceover on` instead.
- The C64 redraws 60 times a second (50 on a European machine). Shapes shorter
  than about 0.07 s are not worth writing.

## Checking a script

In the studio, the Script tab lists every problem with its line number as you
type, and Play shows exactly what the C64 will draw.

From a terminal:

    node cli/inque.mjs check shows/3-my-song.show
    node cli/inque.mjs render show shows/3-my-song.show strip.png --from 10 --to 20
    node cli/inque.mjs words          every name currently in the library

## New drawings

Everything he can show is drawn in `face/inque.face` and `face/xmas.face`, one
character per pixel (`.` empty, `c` eye colour, `p` mouth colour, then `w r g b
y k t v` for white, red, green, blue, yellow, black, cyan, purple):

    pose mouth smile
    ............
    p..........p
    .pp......pp.
    ...pppppp...

Add a `pose mouth`, `pose eye`, `pose brow`, `prop` or `scene` block and it
appears in the studio, the scripts and the C64 program with no other change.
The studio's Drawings tab does the same with a paint grid. One limit from the
C64 itself: each 2 x 2 block of pixels can hold only one of the extra colours
(the ones other than `.`, `c` and `p`).
