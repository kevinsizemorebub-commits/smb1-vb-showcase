; ============================================================================
; INQUE face engine for the Commodore 64                         (64tass syntax)
;
; The screen is 80 x 50 chunky pixels: multicolour text mode with a character
; set holding every 2 x 2 pixel combination (4 colours each). The face is a
; block of one-byte registers at $0340. Whatever writes them - the keyboard,
; a show stored in the program, or a computer poking memory through a
; TeensyROM+ - the engine just draws what they say, once per frame.
;
; This file is only the engine. Poses, scenes, key bindings and shows are a
; data block at $2000 that core/blob.mjs builds. Keep the two in step.
; ============================================================================

        .cpu "6502"

; ---- registers (see core/registers.mjs) ------------------------------------
REG       = $0340
NREG      = 27
R_MOUTH   = 0
R_EYE_L   = 1
R_EYE_R   = 2
R_BROW_L  = 3
R_BROW_R  = 4
R_FACE_X  = 5
R_FACE_Y  = 6
R_MOUTH_Y = 7
R_EYE_X   = 8
R_EYE_Y   = 9
R_BROW_LY = 10
R_BROW_RY = 11
R_PROP1   = 12                  ; three props: id, x, y each
R_SCENE   = 21
R_FX      = 22                  ; 1 snow, 2 auto blink, 4 hide face, 8 face over scene
R_COL_BG  = 23
R_COL_A   = 24
R_COL_B   = 25
R_BORDER  = 26
TRIG      = REG+27              ; change to start a show (low nibble = number, 0 = stop)
SEEK      = REG+28              ; 3 bytes: ms at which the next started show begins
ST_FRAME  = REG+32              ; 2 bytes: frame counter
ST_FLAGS  = REG+34              ; bit0 playing, bits 4-5 video standard
ST_SHOW   = REG+35
ST_TIME   = REG+36              ; 3 bytes: ms into the playing show
SIG       = REG+40              ; "INQ1"
kprev     = $0500               ; 256 bytes: key-map entry was down last frame

; ---- data block (see core/blob.mjs) ----------------------------------------
DATA      = $2000
H_NMOUTH  = DATA+5              ; counts, in "kind" order: mouth, eye, brow
H_NPROP   = DATA+8
H_NSCENE  = DATA+9
H_NSHOW   = DATA+10
H_BLINK   = DATA+11
H_DEFAULT = DATA+22
H_TPROP   = DATA+62
H_SCENES  = DATA+64
H_SHOWS   = DATA+66
H_EYEFLAG = DATA+68
H_KEYMAP  = DATA+70
H_PROPFLG = DATA+72

; ---- memory ----------------------------------------------------------------
SCR_A       = $c000
SCR_B       = $c400
CHARSET     = $c800
COLRAM      = $d800
SCENE_CODES = $e000
SCENE_COLS  = $e400
COLBUF      = $e800             ; the colours of the picture being drawn (1000 bytes)
NSNOW       = 24

; ---- zero page -------------------------------------------------------------
ptr      = $02
src      = $04
dst      = $06
csrc     = $08
cdst     = $0a
tab      = $0c
evptr    = $0e
tmp      = $10
ppx      = $12
ppy      = $13
cx       = $14
cy       = $15
pw       = $16
ph       = $17
c0       = $18
c1       = $19
rowc     = $1a
pflags   = $1b
cxhi     = $1c
backhi   = $1d
pidx     = $1e
cnt      = $1f
rem      = $20
eyeflags = $22
propflags = $24
kptr     = $26

        .virtual $0200
vars
vblflag      .byte ?
flip_pending .byte ?
faceon       .byte ?            ; 1 = this drawing includes the face
next_d018    .byte ?
next_col     .fill 4            ; bg, a, b, border
front        .byte ?            ; 0 = screen A is showing, 1 = screen B
force        .byte ?
playing      .byte ?
lasttrig     .byte ?
cur_scene    .byte ?
scene_col    .fill 4
blink_timer  .byte ?
blink_frames .byte ?
blink_on     .byte ?
blink_prev   .byte ?
seed         .byte ?
snow_on      .byte ?
snow_div     .byte ?
snow_moved   .byte ?
joy1prev     .byte ?
joy2prev     .byte ?
frame_inc    .fill 3            ; one frame in ms: fraction lo, fraction hi, whole ms
now          .fill 5            ; show clock: fraction lo, hi, then ms lo, mid, hi
tnow         .fill 3
evtime       .fill 3
keys         .fill 8
keysprev     .fill 8
shadow       .fill NREG
snap         .fill NREG
holdcount    .fill NREG
holdbase     .fill NREG
snow_x       .fill NSNOW
snow_y       .fill NSNOW
vars_end
        .endv
        .cerror vars_end > REG, "variables run into the registers"

; Colour RAM cannot be double-buffered. So the colours of the picture being
; drawn are first worked out in COLBUF, while the old picture is still on show.
; Straight after the screen flip the rows that changed are copied to colour RAM,
; top to bottom, faster than the beam travels, so no frame ever shows a drawing
; with the wrong colours. Drawing a pose that has colours notes a "job" here.
MAXJOBS = 8
        .virtual $0400
njobs        .byte ?
nold         .byte ?
col_full     .byte ?            ; 1 = work out every colour afresh (the scene changed)
rmin         .byte ?            ; first and last screen row whose colours changed
rmax         .byte ?
cc_x         .byte ?
cc_page      .byte ?
cc_endlo     .byte ?
cc_endpg     .byte ?
cc_stop      .byte ?
job_srclo    .fill MAXJOBS
job_srchi    .fill MAXJOBS
job_pw       .fill MAXJOBS
job_ph       .fill MAXJOBS
job_cx       .fill MAXJOBS
job_cxhi     .fill MAXJOBS
job_cy       .fill MAXJOBS
job_c0       .fill MAXJOBS
job_c1       .fill MAXJOBS
old_srclo    .fill MAXJOBS
old_srchi    .fill MAXJOBS
old_ph       .fill MAXJOBS
old_cx       .fill MAXJOBS
old_cxhi     .fill MAXJOBS
old_cy       .fill MAXJOBS
old_c0       .fill MAXJOBS
old_c1       .fill MAXJOBS
        .endv

; ============================================================================
        * = $0801
        .word bas_end, 2026
        .byte $9e,$32,$30,$36,$34,0    ; SYS 2064
bas_end .word 0

        * = $0810
start   sei
        cld
        ldx #$ff
        txs
        lda #$35                ; RAM everywhere except I/O
        sta $01
        lda #$7f
        sta $dc0d
        sta $dd0d
        lda $dc0d
        lda $dd0d
        lda #0
        sta $d01a
        sta $d015
        lda #<irq
        sta $fffe
        lda #>irq
        sta $ffff
        lda #<nmi
        sta $fffa
        lda #>nmi
        sta $fffb

        ldx #0
        txa
-       sta $0200,x
        sta $0300,x
        sta $0400,x
        sta $0500,x
        inx
        bne -

        ldx #3                  ; the data block must be there
-       lda DATA,x
        cmp magic,x
        beq +
        lda #2
        sta $d020
        jmp *
+       dex
        bpl -

        jsr detect
        jsr make_charset

        ldx #NREG-1
-       lda H_DEFAULT,x
        sta REG,x
        dex
        bpl -
        ldx #3
-       lda sigtext,x
        sta SIG,x
        dex
        bpl -
        lda H_EYEFLAG
        sta eyeflags
        lda H_EYEFLAG+1
        sta eyeflags+1
        lda H_PROPFLG
        sta propflags
        lda H_PROPFLG+1
        sta propflags+1

        lda #1
        sta force
        lda #$a7
        sta seed
        lda #60
        sta blink_timer

        lda $dd02
        ora #3
        sta $dd02
        lda $dd00
        and #$fc                ; VIC sees $C000-$FFFF
        sta $dd00
        jsr clear_a
        jsr clear_b
        lda #9
        jsr fill_color
        lda #1
        sta col_full            ; the first drawing sets up COLBUF
        lda #$02                ; screen $C000, characters $C800
        sta $d018
        lda #$18                ; multicolour, 40 columns
        sta $d016
        lda REG+R_COL_BG
        sta $d021
        lda REG+R_COL_A
        sta $d022
        lda REG+R_COL_B
        sta $d023
        lda REG+R_BORDER
        sta $d020
        lda #$1b
        sta $d011

        lda #$ff                ; keyboard: port A drives, port B reads
        sta $dc02
        lda #0
        sta $dc03

        lda #251                ; one interrupt per frame, below the picture
        sta $d012
        lda #1
        sta $d01a
        asl $d019
        cli

; ---- once per frame --------------------------------------------------------
main    lda vblflag
        beq main
        lda #0
        sta vblflag
        jsr scan_keys
        jsr handle_trig
        jsr run_show
        jsr auto_blink
        jsr snow_step
        jsr check_dirty
        bcc main
        jsr compose
        jmp main

magic   .byte $49,$4e,$51,$44    ; "INQD"
sigtext .byte $49,$4e,$51,$31    ; "INQ1"

; ---- interrupt: flip to the finished screen, keep time ---------------------
irq     pha
        asl $d019
        lda flip_pending
        beq +
        lda next_d018
        sta $d018
        lda next_col
        sta $d021
        lda next_col+1
        sta $d022
        lda next_col+2
        sta $d023
        lda next_col+3
        sta $d020
        lda #0
        sta flip_pending
+       inc vblflag
        inc ST_FRAME
        bne +
        inc ST_FRAME+1
+       lda playing
        beq irq_out
        clc
        lda now
        adc frame_inc
        sta now
        lda now+1
        adc frame_inc+1
        sta now+1
        lda now+2
        adc frame_inc+2
        sta now+2
        bcc irq_out
        inc now+3
        bne irq_out
        inc now+4
irq_out pla
nmi     rti

; ---- PAL or NTSC? sets the length of a frame -------------------------------
detect
-       lda $d012
-       cmp $d012
        beq -
        bmi --
        cmp #$20                ; A = low byte of the last raster line
        bcc det_ntsc
        lda #$46                ; PAL: 19.95030 ms
        ldx #$f3
        ldy #19
        bne det_set
det_ntsc
        cmp #6
        beq det_new
        lda #$20                ; old NTSC (262 lines): 16.39538 ms
        sta ST_FLAGS
        lda #$38
        ldx #$65
        ldy #16
        bne det_set
det_new lda #$10                ; NTSC: 16.71511 ms
        sta ST_FLAGS
        lda #$12
        ldx #$b7
        ldy #16
det_set sta frame_inc
        stx frame_inc+1
        sty frame_inc+2
        rts

; ---- the 256 characters: every 2 x 2 arrangement of 4 colours --------------
make_charset
        lda #<CHARSET
        sta ptr
        lda #>CHARSET
        sta ptr+1
        ldx #0
mc_loop txa
        lsr
        lsr
        lsr
        lsr
        tay
        lda nybexp,y
        ldy #3
-       sta (ptr),y
        dey
        bpl -
        txa
        and #$0f
        tay
        lda nybexp,y
        ldy #7
-       sta (ptr),y
        dey
        cpy #3
        bne -
        clc
        lda ptr
        adc #8
        sta ptr
        bcc +
        inc ptr+1
+       inx
        bne mc_loop
        rts
nybexp  .byte $00,$05,$0a,$0f,$50,$55,$5a,$5f,$a0,$a5,$aa,$af,$f0,$f5,$fa,$ff

; ---- screen helpers --------------------------------------------------------
clear_back
        lda front
        bne clear_a             ; B is showing, so A is the back screen
clear_b lda #0
        ldx #250
-       sta SCR_B-1,x
        sta SCR_B+249,x
        sta SCR_B+499,x
        sta SCR_B+749,x
        dex
        bne -
        rts
clear_a lda #0
        ldx #250
-       sta SCR_A-1,x
        sta SCR_A+249,x
        sta SCR_A+499,x
        sta SCR_A+749,x
        dex
        bne -
        rts

fill_color
        ldx #250
-       sta COLRAM-1,x
        sta COLRAM+249,x
        sta COLRAM+499,x
        sta COLRAM+749,x
        dex
        bne -
        rts

copy_scene
        lda front
        bne cs_a
        ldx #250
-       lda SCENE_CODES-1,x
        sta SCR_B-1,x
        lda SCENE_CODES+249,x
        sta SCR_B+249,x
        lda SCENE_CODES+499,x
        sta SCR_B+499,x
        lda SCENE_CODES+749,x
        sta SCR_B+749,x
        dex
        bne -
        rts
cs_a    ldx #250
-       lda SCENE_CODES-1,x
        sta SCR_A-1,x
        lda SCENE_CODES+249,x
        sta SCR_A+249,x
        lda SCENE_CODES+499,x
        sta SCR_A+499,x
        lda SCENE_CODES+749,x
        sta SCR_A+749,x
        dex
        bne -
        rts

rowlo   .for i = 0, i < 26, i += 1  ; one extra: where the last row ends
        .byte <(i*40)
        .next
rowhi   .for i = 0, i < 26, i += 1
        .byte >(i*40)
        .next

; ---- has anything changed since the last drawing? carry set = yes ----------
check_dirty
        lda force
        bne cd_yes
        ldx #NREG-1
-       lda REG,x
        cmp shadow,x
        bne cd_yes
        dex
        bpl -
        lda blink_on
        cmp blink_prev
        bne cd_yes
        lda snow_moved
        bne cd_yes
        clc
        rts
cd_yes  lda #0
        sta force
        sta snow_moved
        lda blink_on
        sta blink_prev
        sec
        rts

; ---- draw everything on the back screen, then ask for the flip -------------
compose
-       lda flip_pending        ; the last drawing must be on show first
        bne -
        ldx #NREG-1
-       lda REG,x
        sta snap,x
        sta shadow,x
        dex
        bpl -
        ldx #>SCR_B
        lda front
        beq +
        ldx #>SCR_A
+       stx backhi
        lda #0
        sta njobs
        sta faceon

        lda snap+R_SCENE
        beq co_noscene
        cmp H_NSCENE
        beq +
        bcs co_noscene
+       cmp cur_scene
        beq +
        sta cur_scene
        jsr load_scene
        lda #1
        sta col_full
+       jsr copy_scene
        ldx #3
-       lda scene_col,x
        sta next_col,x
        dex
        bpl -
        lda snap+R_FX           ; over a scene the face shows only when asked for
        and #$0c
        cmp #8
        beq co_face
        jmp co_props

co_noscene
        lda cur_scene
        beq +
        lda #0
        sta cur_scene
        lda #1
        sta col_full
+       jsr clear_back
        ldx #3
-       lda snap+R_COL_BG,x
        sta next_col,x
        dex
        bpl -
        lda snap+R_FX
        and #4
        beq co_face
        jmp co_props

co_face lda #1
        sta faceon
        ldx #0
pf_loop stx pidx
        ldy pd_tab,x
        lda DATA,y
        sta tab
        lda DATA+1,y
        sta tab+1
        ldy pd_anchor,x
        lda DATA,y
        clc
        adc snap+R_FACE_X
        ldy pd_xreg,x
        bmi +
        clc
        adc snap,y
+       sta ppx
        ldy pd_anchor,x
        lda DATA+1,y
        clc
        adc snap+R_FACE_Y
        ldy pd_yreg,x
        bmi +
        clc
        adc snap,y
+       sta ppy
        ldy pd_reg,x
        lda snap,y
        ldy pd_kind,x
        cmp H_NMOUTH,y
        bcs pf_next
        cpy #1
        bne pf_draw
        ldy blink_on            ; eyes: the automatic blink swaps in the closed pose
        beq pf_draw
        tay
        lda (eyeflags),y
        lsr
        tya
        bcc pf_draw
        lda H_BLINK
pf_draw jsr draw_part
pf_next ldx pidx
        inx
        cpx #5
        bne pf_loop

co_props
        lda H_TPROP
        sta tab
        lda H_TPROP+1
        sta tab+1
        ldx #0
pr_loop stx pidx
        lda snap+R_PROP1,x
        beq pr_next
        cmp H_NPROP
        bcs pr_next
        pha
        tay
        lda snap+R_PROP1+1,x
        sta ppx
        lda snap+R_PROP1+2,x
        sta ppy
        lda (propflags),y
        lsr
        bcc pr_free
        lda faceon              ; worn on the face (a hat): hidden whenever the face is
        bne +
        pla
        jmp pr_next
+       clc                     ; and it follows the face
        lda ppx
        adc snap+R_FACE_X
        sta ppx
        clc
        lda ppy
        adc snap+R_FACE_Y
        sta ppy
pr_free pla
        jsr draw_part
pr_next ldx pidx
        inx
        inx
        inx
        cpx #9
        bne pr_loop

        lda snap+R_FX
        lsr
        bcc co_flip
        ldx #NSNOW-1
sn_loop lda snow_y,x
        cmp #50
        bcs sn_next
        lsr
        sta cy
        lda #0
        rol
        asl
        sta tmp
        lda snow_x,x
        cmp #80
        bcs sn_next
        lsr
        sta cx
        lda tmp
        adc #0
        tay
        lda quadbits,y
        sta tmp
        ldy cy
        clc
        lda rowlo,y
        adc cx
        sta dst
        lda rowhi,y
        adc backhi
        sta dst+1
        ldy #0
        lda (dst),y
        bne sn_next             ; snow only ever lands in an empty cell (always colour 9)
        lda tmp
        sta (dst),y
sn_next dex
        bpl sn_loop

co_flip lda front
        eor #1
        sta front
        beq +
        lda #$12                ; show screen B
        bne ++
+       lda #$02                ; show screen A
+       sta next_d018
        jsr col_prep            ; the new picture's colours, worked out off screen
        lda #1
        sta flip_pending
-       lda flip_pending        ; wait for the flip, then copy them in ahead of the beam
        bne -
        jmp col_copy

quadbits .byte $c0,$30,$0c,$03

; the five face parts: brow L, brow R, eye L, eye R, mouth
pd_tab    .byte 58, 60, 54, 56, 52          ; where in the header its pose table pointer is
pd_anchor .byte 12, 14, 16, 18, 20          ; where in the header its x,y is
pd_xreg   .byte $ff, $ff, R_EYE_X, R_EYE_X, $ff
pd_yreg   .byte R_BROW_LY, R_BROW_RY, R_EYE_Y, R_EYE_Y, R_MOUTH_Y
pd_reg    .byte R_BROW_L, R_BROW_R, R_EYE_L, R_EYE_R, R_MOUTH
pd_kind   .byte 2, 2, 1, 1, 0

; ---- draw one pose ---------------------------------------------------------
; in: tab = pose table, A = pose number, ppx/ppy = position in chunky pixels.
; Each pose has four pre-shifted drawings, one per odd/even x and y.
draw_part
        sta tmp
        lda #0
        sta tmp+1
        asl tmp
        rol tmp+1
        asl tmp
        rol tmp+1
        asl tmp
        rol tmp+1
        lda ppy
        and #1
        asl
        sta c0
        lda ppx
        and #1
        ora c0
        asl
        clc
        adc tmp
        sta tmp
        bcc +
        inc tmp+1
+       clc
        lda tab
        adc tmp
        sta ptr
        lda tab+1
        adc tmp+1
        sta ptr+1
        ldy #0
        lda (ptr),y
        sta src
        iny
        lda (ptr),y
        sta src+1

        ldy #2                  ; record: dx, dy, width, height, flags, rows
        lda (src),y
        bne +
        rts
+       sta pw
        iny
        lda (src),y
        sta ph
        iny
        lda (src),y
        sta pflags

        lda ppx
        cmp #$80
        ror
        clc
        ldy #0
        adc (src),y
        sta cx
        lda ppy
        cmp #$80
        ror
        clc
        iny
        adc (src),y
        sta cy

        lda #0                  ; clip to the 40 columns
        sta c0
        sta cxhi
        lda cx
        bpl dp_pos
        dec cxhi
        eor #$ff
        clc
        adc #1
        sta c0
        jmp dp_c1
dp_pos  cmp #40
        bcc dp_c1
        rts
dp_c1   lda #40
        sec
        sbc cx
        cmp pw
        bcc +
        lda pw
+       sta c1
        lda c0
        cmp c1
        bcc +
        rts
+       clc
        lda src
        adc #5
        sta src
        bcc +
        inc src+1
+       lda pflags              ; a drawing with colours: note it for col_prep
        lsr
        bcc dp_rows
        ldx njobs
        cpx #MAXJOBS
        bcs dp_rows
        lda src
        sta job_srclo,x
        lda src+1
        sta job_srchi,x
        lda pw
        sta job_pw,x
        lda ph
        sta job_ph,x
        lda cx
        sta job_cx,x
        lda cxhi
        sta job_cxhi,x
        lda cy
        sta job_cy,x
        lda c0
        sta job_c0,x
        lda c1
        sta job_c1,x
        inc njobs
dp_rows lda #0
        sta rowc

dp_row  lda cy
        clc
        adc rowc
        bmi dp_adv              ; above the screen
        cmp #25
        bcc +
        rts                     ; below it: nothing further can show
+       tax
        clc
        lda rowlo,x
        adc cx
        sta dst
        lda rowhi,x
        adc cxhi
        clc
        adc backhi
        sta dst+1

        ldy c0
-       lda (src),y
        beq +
        ora (dst),y
        sta (dst),y
+       iny
        cpy c1
        bne -

dp_adv  lda pflags              ; next row: codes, then colours when it has them
        lsr
        lda pw
        bcc +
        asl
+       clc
        adc src
        sta src
        bcc +
        inc src+1
+       inc rowc
        lda rowc
        cmp ph
        bne dp_row
        rts

; ---- colours ----------------------------------------------------------------
; col_prep brings COLBUF up to date for the picture just drawn and notes which
; rows changed. It runs before the flip, so it can take its time.
col_prep
        lda #$ff
        sta rmin                ; no row yet
        lda #0
        sta rmax
        lda col_full
        beq cp_cmp
        lda #0
        sta col_full
        sta nold
        sta rmin                ; a new scene: every row
        lda #24
        sta rmax
        ldx #0
        lda cur_scene
        beq cp_nine
-       lda SCENE_COLS,x
        sta COLBUF,x
        inx
        bne -
-       lda SCENE_COLS+$100,x
        sta COLBUF+$100,x
        inx
        bne -
-       lda SCENE_COLS+$200,x
        sta COLBUF+$200,x
        inx
        bne -
-       lda SCENE_COLS+$300,x
        sta COLBUF+$300,x
        inx
        cpx #$e8
        bne -
        jmp cp_apply
cp_nine lda #9
-       sta COLBUF,x
        inx
        bne -
-       sta COLBUF+$100,x
        inx
        bne -
-       sta COLBUF+$200,x
        inx
        bne -
-       sta COLBUF+$300,x
        inx
        cpx #$e8
        bne -
        jmp cp_apply

; The same coloured drawings in the same places as last time (a hat that stays
; put while the mouth sings): nothing to do.
cp_cmp  ldx njobs
        cpx nold
        bne cp_undo
        dex
        bmi cp_same
-       lda job_srclo,x
        cmp old_srclo,x
        bne cp_undo
        lda job_srchi,x
        cmp old_srchi,x
        bne cp_undo
        lda job_cx,x
        cmp old_cx,x
        bne cp_undo
        lda job_cxhi,x
        cmp old_cxhi,x
        bne cp_undo
        lda job_cy,x
        cmp old_cy,x
        bne cp_undo
        lda job_c0,x
        cmp old_c0,x
        bne cp_undo
        lda job_c1,x
        cmp old_c1,x
        bne cp_undo
        lda job_ph,x
        cmp old_ph,x
        bne cp_undo
        dex
        bpl -
cp_same rts

cp_undo ldx #0                  ; put back what the last drawing's colours covered
cu_job  cpx nold
        beq cp_apply
        stx pidx
        lda old_cx,x
        sta cx
        lda old_cxhi,x
        sta cxhi
        lda old_cy,x
        sta cy
        lda old_c0,x
        sta c0
        lda old_c1,x
        sta c1
        lda old_ph,x
        sta ph
        lda #0
        sta rowc
cu_row  lda cy
        clc
        adc rowc
        bmi cu_adv
        cmp #25
        bcs cu_next
        jsr col_row
        ldy c0
        lda cur_scene
        beq cu_nine
-       lda (csrc),y
        sta (cdst),y
        iny
        cpy c1
        bne -
        beq cu_adv
cu_nine lda #9
-       sta (cdst),y
        iny
        cpy c1
        bne -
cu_adv  inc rowc
        lda rowc
        cmp ph
        bne cu_row
cu_next ldx pidx
        inx
        bne cu_job

cp_apply
        ldx #0
ca_job  cpx njobs
        bne +
        jmp ca_done
+       stx pidx
        lda job_srclo,x
        sta src
        sta old_srclo,x
        lda job_srchi,x
        sta src+1
        sta old_srchi,x
        lda job_pw,x
        sta pw
        lda job_ph,x
        sta ph
        sta old_ph,x
        lda job_cx,x
        sta cx
        sta old_cx,x
        lda job_cxhi,x
        sta cxhi
        sta old_cxhi,x
        lda job_cy,x
        sta cy
        sta old_cy,x
        lda job_c0,x
        sta c0
        sta old_c0,x
        lda job_c1,x
        sta c1
        sta old_c1,x
        lda #0
        sta rowc
ca_row  clc                     ; the colours of a row follow its codes
        lda src
        adc pw
        sta src
        bcc +
        inc src+1
+       lda cy
        clc
        adc rowc
        bmi ca_adv
        cmp #25
        bcs ca_next
        jsr col_row
        ldy c0
-       lda (src),y
        beq +
        sta (cdst),y
+       iny
        cpy c1
        bne -
ca_adv  clc
        lda src
        adc pw
        sta src
        bcc +
        inc src+1
+       inc rowc
        lda rowc
        cmp ph
        bne ca_row
ca_next ldx pidx
        inx
        jmp ca_job
ca_done lda njobs
        sta nold
        rts

; A = screen row. Points cdst at COLBUF and csrc at the scene's colours for cx in
; that row, and notes the row as changed.
col_row tax
        cmp rmin
        bcs +
        sta rmin
+       cmp rmax
        bcc +
        sta rmax
+       clc
        lda rowlo,x
        adc cx
        sta cdst
        sta csrc
        lda rowhi,x
        adc cxhi
        tax
        clc
        adc #>COLBUF
        sta cdst+1
        txa
        clc
        adc #>SCENE_COLS
        sta csrc+1
        rts

; col_copy runs straight after the flip: rows rmin..rmax of COLBUF go to colour
; RAM, top to bottom. It takes about 510 cycles a row; the beam needs 8 lines a
; row and starts some 60 lines behind, so it never catches up.
col_copy
        ldx rmin
        cpx #25
        bcc +
        rts                     ; nothing changed
+       lda rowlo,x
        sta cc_x
        lda rowhi,x
        sta cc_page
        ldx rmax
        inx
        lda rowlo,x
        sta cc_endlo
        lda rowhi,x
        sta cc_endpg
cc_pg   clc
        lda cc_page
        adc #>COLBUF
        sta cc_s0+2
        sta cc_s1+2
        sta cc_s2+2
        sta cc_s3+2
        clc
        lda cc_page
        adc #>COLRAM
        sta cc_d0+2
        sta cc_d1+2
        sta cc_d2+2
        sta cc_d3+2
        ldy #0                  ; run to the end of this page ...
        lda cc_page
        cmp cc_endpg
        bne +
        ldy cc_endlo            ; ... or to where the changed rows end
+       sty cc_stop
        ldx cc_x
cc_loop
cc_s0   lda COLBUF,x
cc_d0   sta COLRAM,x
cc_s1   lda COLBUF+1,x
cc_d1   sta COLRAM+1,x
cc_s2   lda COLBUF+2,x
cc_d2   sta COLRAM+2,x
cc_s3   lda COLBUF+3,x
cc_d3   sta COLRAM+3,x
        inx
        inx
        inx
        inx
        cpx cc_stop
        bne cc_loop
        lda cc_page
        cmp cc_endpg
        beq cc_out
        inc cc_page
        lda #0
        sta cc_x
        jmp cc_pg
cc_out  rts

; ---- scenes ----------------------------------------------------------------
; A = scene number (1..). Unpacks it to SCENE_CODES / SCENE_COLS.
load_scene
        sec
        sbc #1
        asl
        tay
        lda H_SCENES
        sta ptr
        lda H_SCENES+1
        sta ptr+1
        lda (ptr),y
        sta src
        iny
        lda (ptr),y
        sta src+1
        ldy #3
-       lda (src),y
        sta scene_col,y
        dey
        bpl -
        clc
        lda src
        adc #4
        sta src
        bcc +
        inc src+1
+       lda #<SCENE_CODES
        sta dst
        lda #>SCENE_CODES
        sta dst+1
        jsr unrle
        lda #<SCENE_COLS
        sta dst
        lda #>SCENE_COLS
        sta dst+1
        jmp unrle

; unpack 1000 bytes from (src) to (dst).
; control byte n < 128: n+1 bytes follow as they are; otherwise the next byte repeats (n & 127)+2 times
unrle   lda #<1000
        sta rem
        lda #>1000
        sta rem+1
ur_next ldy #0
        lda (src),y
        inc src
        bne +
        inc src+1
+       tax
        bmi ur_run
        inx
        stx cnt
-       lda (src),y
        sta (dst),y
        inc src
        bne +
        inc src+1
+       inc dst
        bne +
        inc dst+1
+       dex
        bne -
        beq ur_sub
ur_run  and #$7f
        clc
        adc #2
        sta cnt
        tax
        lda (src),y
        inc src
        bne +
        inc src+1
+
-       sta (dst),y
        inc dst
        bne +
        inc dst+1
+       dex
        bne -
ur_sub  sec
        lda rem
        sbc cnt
        sta rem
        lda rem+1
        sbc #0
        sta rem+1
        ora rem
        bne ur_next
        rts

; ---- shows -----------------------------------------------------------------
handle_trig
        lda TRIG
        cmp lasttrig
        beq ht_out
        sta lasttrig
        and #$0f
; A = show number, 0 = stop. Keeps X.
trig_show
        beq stop_show
        cmp H_NSHOW
        beq start_show
        bcc start_show
ht_out  rts

start_show
        sta ST_SHOW
        sec
        sbc #1
        asl
        tay
        lda H_SHOWS
        sta evptr
        lda H_SHOWS+1
        sta evptr+1
        lda (evptr),y
        pha
        iny
        lda (evptr),y
        sta evptr+1
        pla
        sta evptr
        lda #0
        sta playing             ; the clock stands still while it is set
        sta now
        sta now+1
        sta evtime+2
        lda SEEK
        sta now+2
        lda SEEK+1
        sta now+3
        lda SEEK+2
        sta now+4
        lda #0
        sta SEEK
        sta SEEK+1
        sta SEEK+2
        ldy #0
        lda (evptr),y
        sta evtime
        iny
        lda (evptr),y
        sta evtime+1
        lda ST_FLAGS
        ora #1
        sta ST_FLAGS
        lda #1
        sta playing
        rts

stop_show
        lda #0
        sta playing
        lda ST_FLAGS
        and #$fe
        sta ST_FLAGS
        rts

; a show is a list of: wait (2 bytes, ms), register, value
run_show
        lda playing
        bne +
        rts
+       sei
        lda now+2
        sta tnow
        lda now+3
        sta tnow+1
        lda now+4
        sta tnow+2
        cli
        lda tnow
        sta ST_TIME
        lda tnow+1
        sta ST_TIME+1
        lda tnow+2
        sta ST_TIME+2
rs_loop lda tnow
        cmp evtime
        lda tnow+1
        sbc evtime+1
        lda tnow+2
        sbc evtime+2
        bcs +
        rts
+       ldy #2
        lda (evptr),y
        cmp #$ff
        beq rs_end
        cmp #NREG
        bcs rs_skip             ; filler for waits longer than 65 seconds
        tax
        iny
        lda (evptr),y
        sta REG,x
rs_skip clc
        lda evptr
        adc #4
        sta evptr
        bcc +
        inc evptr+1
+       ldy #0
        clc
        lda (evptr),y
        adc evtime
        sta evtime
        iny
        lda (evptr),y
        adc evtime+1
        sta evtime+1
        bcc rs_loop
        inc evtime+2
        jmp rs_loop
rs_end  iny
        lda (evptr),y
        bne +
        jmp stop_show
+       lda ST_SHOW             ; a looping show starts over
        jmp start_show

; ---- automatic blink -------------------------------------------------------
auto_blink
        lda REG+R_FX
        and #2
        bne +
        sta blink_on
        rts
+       lda blink_frames
        beq ab_wait
        dec blink_frames
        bne ab_out
        lda #0
        sta blink_on
ab_out  rts
ab_wait lda ST_FRAME
        and #3
        bne ab_out
        lda blink_timer
        beq +
        dec blink_timer
        rts
+       jsr rnd
        and #$3f
        clc
        adc #30                 ; 2 to 6 seconds
        sta blink_timer
        lda #6
        sta blink_frames
        lda #1
        sta blink_on
        rts

; ---- snow ------------------------------------------------------------------
snow_step
        lda REG+R_FX
        lsr
        bcs +
        lda #0
        sta snow_on
        rts
+       lda snow_on
        bne ss_run
        lda #1
        sta snow_on
        ldx #NSNOW-1
-       jsr rnd80
        sta snow_x,x
        jsr rnd
        and #$3f
        cmp #50
        bcc +
        sbc #50
+       sta snow_y,x
        dex
        bpl -
        inc snow_moved
        rts
ss_run  inc snow_div
        lda snow_div
        and #3
        bne ss_out
        ldx #NSNOW-1
ss_loop inc snow_y,x
        txa
        lsr
        bcc +
        lda snow_div            ; every other flake falls a little faster
        and #4
        beq +
        inc snow_y,x
+       lda snow_y,x
        cmp #50
        bcc ss_drift
        lda #0
        sta snow_y,x
        jsr rnd80
        sta snow_x,x
        jmp ss_next
ss_drift
        jsr rnd
        and #7
        bne ss_next
        jsr rnd
        bmi +
        lda snow_x,x
        cmp #79
        bcs ss_next
        inc snow_x,x
        bne ss_next
+       lda snow_x,x
        beq ss_next
        dec snow_x,x
ss_next dex
        bpl ss_loop
        inc snow_moved
ss_out  rts

rnd     lda seed
        lsr
        bcc +
        eor #$b8
+       sta seed
        eor ST_FRAME
        rts
rnd80   jsr rnd
        and #$7f
        cmp #80
        bcc +
        sbc #80
+       rts

; ---- keyboard and joysticks ------------------------------------------------
scan_keys
        lda #$ff                ; nothing selected: only control port 1 can pull lines low
        sta $dc00
        lda $dc01
        eor #$ff
        tax
        and #$10
        tay
        beq sk_j1
        lda joy1prev
        bne sk_j1
        sty joy1prev
        lda #1                  ; fire on port 1 (or a relay across it) starts show 1
        jsr trig_show
        jmp sk_j1b
sk_j1   sty joy1prev
sk_j1b  txa
        beq +
        rts                     ; port 1 is busy: the keyboard cannot be trusted
+       ldx #7
-       lda colmask,x
        sta $dc00
-       lda $dc01
        cmp $dc01
        bne -
        eor #$ff
        sta keys,x
        dex
        bpl --
        lda #$ff
        sta $dc00

        ldx #7
-       lda keys,x
        cmp keysprev,x
        bne sk_changed
        dex
        bpl -
        rts
sk_changed
        ldx #7
-       lda keys,x
        sta keysprev,x
        dex
        bpl -
        lda H_KEYMAP
        sta kptr
        lda H_KEYMAP+1
        sta kptr+1
        ldx #0
km_loop ldy #0
        lda (kptr),y
        cmp #$ff
        beq km_done
        pha
        and #7
        tay
        lda bitmask,y
        sta tmp
        pla
        lsr
        lsr
        lsr
        tay
        lda keys,y
        and tmp
        beq km_up
        lda kprev,x
        bne km_next
        lda #1
        sta kprev,x
        jsr km_press
        jmp km_next
km_up   lda kprev,x
        beq km_next
        lda #0
        sta kprev,x
        jsr km_release
km_next clc
        lda kptr
        adc #4
        sta kptr
        bcc +
        inc kptr+1
+       inx
        bne km_loop
km_done rts

; key-map entry: key, mode, register, value
;   mode 0 set   1 set while held   2 start show   3 flip bits   4 next scene
km_press
        ldy #2
        lda (kptr),y
        sta tmp
        iny
        lda (kptr),y
        sta tmp+1
        ldy #1
        lda (kptr),y
        beq kp_set
        cmp #1
        beq kp_hold
        cmp #2
        beq kp_show
        cmp #3
        beq kp_xor
        ldy REG+R_SCENE
        iny
        cpy H_NSCENE
        bcc +
        beq +
        ldy #0
+       sty REG+R_SCENE
        rts
kp_hold ldy tmp
        lda holdcount,y
        bne +
        lda REG,y
        sta holdbase,y
+       lda holdcount,y
        clc
        adc #1
        sta holdcount,y
kp_set  ldy tmp
        lda tmp+1
        sta REG,y
        rts
kp_xor  ldy tmp
        lda REG,y
        eor tmp+1
        sta REG,y
        rts
kp_show lda tmp+1
        jmp trig_show

km_release
        ldy #1
        lda (kptr),y
        cmp #1
        bne kr_out
        iny
        lda (kptr),y
        tay
        lda holdcount,y
        beq kr_out
        sec
        sbc #1
        sta holdcount,y
        bne kr_out
        lda holdbase,y          ; the last held key for this register let go
        sta REG,y
kr_out  rts

colmask .byte $fe,$fd,$fb,$f7,$ef,$df,$bf,$7f
bitmask .byte $01,$02,$04,$08,$10,$20,$40,$80

        .cerror * > DATA, "engine code runs into the data block"
