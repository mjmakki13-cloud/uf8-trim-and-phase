<img src="icon.png" width="128" alt="UF8 Trim and Phase icon" align="right">

# UF8 Trim and Phase

**Put LUNA's console on your SSL UF8 and UF1.**

UF8 Trim and Phase puts LUNA's input trim, phase invert, tape, track delay and summing on the
knobs, keys and faders of an SSL UF8 and UF1. It covers up to 64 tracks across four pages and
ten summing buses, and a companion page puts your LUNA track names and colours on the
controllers.

> UF8 Trim and Phase is an independent project. It is not made, endorsed or supported by
> Solid State Logic or Universal Audio. SSL, UF8, UF1 and SSL 360° are trademarks of Solid
> State Logic; LUNA is a trademark of Universal Audio, Inc.; Neve, API, Studer and Ampex of
> their owners.

## What it does

| On the UF8 | In LUNA |
|---|---|
| V-Pot | Input trim of that strip's track |
| Push the V-Pot | Trim back to 0 dB |
| Soft key above the display | Phase invert on or off |
| Fader, pages 1 to 4 | Tape saturation of that strip's track |
| Moving any fader | Also selects that strip's track in LUNA (can be turned off) |
| PAGE keys, pages 1 to 4 | The next 16 tracks (the next 8 with one UF8) |
| Page 5, soft keys 1 to 8 | Tape machine of the track selected in LUNA |
| SEND/PLUG-IN 1, any page | Tape on or off for the track selected in LUNA |
| SEND/PLUG-IN 2 and 3, any page | Next and previous output for the track selected in LUNA (Main, then each bus) |
| Page 5, faders | Track delay |

| On the UF1 | In LUNA |
|---|---|
| V-Pots 1 and 2 | Headroom and trim of the page's first summing bus |
| V-Pots 3 and 4 | Headroom and trim of the page's second summing bus |
| Push V-Pot 1 or 3 | Summing on or off for that bus |
| Push V-Pot 2 or 4 | Impedance (Neve Summing) |
| Soft keys 1 to 4 | Light up in the colour of the bus below them. A press selects that bus in LUNA |
| PAGE keys, pages 1 to 5 | Two summing buses per page, ten in all |
| Fader and one key (optional) | Trim and phase of the track selected in LUNA |

The panel in LUNA shows the same strips, values and page as the hardware.

## What you need

- LUNA 3.1.2 or later. Tested on macOS; not tested on Windows.
- One or two SSL UF8s. A UF1 is optional: it adds the summing controls.
- SSL 360° running, with one layer of each controller set to MIDI CC.
- For the tape controls, a LUNA tape extension on the track. For the summing controls, Neve
  Summing or API Summing on the bus.

## Install

1. Download `UF8-Trim-and-Phase.lunaaddon` from the [latest release](https://github.com/mjmakki13-cloud/uf8-trim-and-phase/releases/latest).
2. Double-click it. LUNA installs it.
3. In LUNA, open it from the **Add Ons** menu. It opens as a panel in LUNA's browser. A
   green dot with your session's name means it is connected.

To update, install the newer file the same way. What the Add On has learned comes back by
itself.

## Set up, once

### Step 1: SSL 360°

1. Set **Layer 2** of each UF8, and of the UF1, to **MIDI CC**. (Layer 1 or 3 also works;
   you choose the layer in step 2.)
2. Give the UF8's controls their CC numbers. The quick way, with no typing:

   1. On SSL 360°'s UF8 page, press **SAVE AS** in the **PROFILE** box.
   2. Download `UF8-Label-Maker.html` from the [latest release](https://github.com/mjmakki13-cloud/uf8-trim-and-phase/releases/latest) and open it in
      Chrome or another Chromium browser. Nothing is uploaded.
   3. Click **CC numbers**, drop the file you just saved, choose your layer and click
      **Download profile**.
   4. In SSL 360°, press **LOAD** in the **PROFILE** box and choose the file it gave you.

   Only the CC numbers on that layer change; your soft keys and other layers stay as they
   are. Keep the file you saved first: loading it puts everything back.

   Or type them by hand. They are the same on every page; only the MIDI channel changes from
   page to page.

   | | First UF8 | Second UF8 |
   |---|---|---|
   | Faders 1 to 8 | CC 1 to 8 | CC 9 to 16 |
   | V-Pots 1 to 8 | CC 9 to 16 | CC 17 to 24 |
   | V-Pot pushes 1 to 8 | CC 17 to 24 | CC 25 to 32 |
   | Soft keys 1 to 8 | CC 25 to 32 | CC 33 to 40 |
   | MIDI channel on pages 1, 2, 3, 4, 5 | 1, 2, 3, 4, 5 | 9, 10, 11, 12, 13 |

3. Give the UF1's controls these CC numbers, all on MIDI channel 16. These are typed by
   hand: the label maker does not set them.

   | UF1 page | V-Pots 1, 2 | Pushes 1, 2 | V-Pots 3, 4 | Pushes 3, 4 | Soft keys 1 to 4 |
   |---|---|---|---|---|---|
   | 1 | CC 11, 12 | CC 13, 14 | CC 15, 16 | CC 17, 18 | CC 61 to 64 |
   | 2 | CC 21, 22 | CC 23, 24 | CC 25, 26 | CC 27, 28 | CC 71 to 74 |
   | 3 | CC 31, 32 | CC 33, 34 | CC 35, 36 | CC 37, 38 | CC 81 to 84 |
   | 4 | CC 41, 42 | CC 43, 44 | CC 45, 46 | CC 47, 48 | CC 91 to 94 |
   | 5 | CC 51, 52 | CC 53, 54 | CC 55, 56 | CC 57, 58 | CC 101 to 104 |

   For the track selected in LUNA, also give the UF1's fader CC 1 and one free key CC 2.

Other CC numbers work too, because the Add On learns whatever your controls send. Keep two
rules: each page of a UF8 sends the same CC numbers as its page 1, one MIDI channel higher
per page; and each UF1 summing control has a CC number that no other UF1 page uses.

### Step 2: teach the Add On your controls

In the panel, open **UF8 setup**.

1. **UF8 units:** choose One or Two.
2. **MIDI ports the MIDI CC layer sends on:** choose the layer you set to MIDI CC.
3. Put the UF8 on that layer, on page 1.
4. Click **V-Pots: trim**, then turn V-Pots 1 to 8 from left to right.
5. Do the same with **V-Pot push: reset** (push each one), **Soft keys: phase** (press each
   one) and **Faders: saturation** (move each one).
6. With a second UF8, repeat steps 4 and 5 in its own row.
7. Go to page 5 on the UF8. Click **Soft keys: tape 1–8**, then press soft keys 1 to 8.
8. Click **First UF8: SEND/PLUG-IN 1**, then press the UF8's **SEND/PLUG-IN 1** key on
   page 1, then once on each of pages 2, 3, 4 and 5. SSL 360° can have the key send
   something different on each page, so each page is learned. With a second UF8, its
   button is next to it.
   Out of the box SSL 360° has all eight SEND/PLUG-IN keys send the same message, so any
   of them switches the tape until you give a key a Program number of its own.
   For the output keys: in SSL 360°, give SEND/PLUG-IN 2 the Program number 1 and
   SEND/PLUG-IN 3 the Program number 2, on every page. Then click **SEND/PLUG-IN 2: next
   output** and press the key once, and the same for **SEND/PLUG-IN 3: previous output**.
   Each is learned once and works from every page.
9. On the UF1, for each of its five pages: go to the page, click that page's number in the
   three **UF1** rows, one row at a time, and move the controls the row names.
10. Optional: click **Selected trim** and move the UF1's fader, then click **Selected phase**
    and press the key you chose.

Pages 2 to 4, and page 5's faders, need no teaching: the Add On works them out from page 1.
You do this once. What it has learned is kept on your computer, so every session, new ones
included, and every later version of the Add On finds it. A copy also goes into each session
you use it in, which carries it to another computer. **Back up learned controls** gives you
a copy as text.

### Step 3: names and colours on the hardware (optional)

SSL 360° keeps each control's name and colour inside its profile file, so they are put there
with a small page that runs in your web browser. Nothing is uploaded.

SSL 360° has two boxes, each with its own **SAVE AS** and **LOAD**. Save from and load into
the same box:

| To change | Box in SSL 360° | Tab in the label maker |
|---|---|---|
| Names and colours | **MIDI CC** | **Names and colours** |
| The UF8's CC numbers (step 1) | **PROFILE** | **CC numbers** |

1. Download `UF8-Label-Maker.html` from the [latest release](https://github.com/mjmakki13-cloud/uf8-trim-and-phase/releases/latest) and open it in
   Chrome or another Chromium browser.
2. In SSL 360°, press **SAVE AS** in the **MIDI CC** box and save a new file.
3. In the panel, under **UF8 setup › SSL 360° names and colours**, click **Copy names and
   colours**.
4. In the label maker, under **Names and colours**, drop the file you just saved, paste, and
   click **Download profile**.
5. In SSL 360°, press **LOAD** in the **MIDI CC** box and choose the file it gave you.

You now have track names on the UF8's displays, LUNA's track colours on the UF8's soft keys,
and each summing bus's name and colour on the UF1.

When tracks are added, renamed, moved or recoloured, repeat steps 2 to 5. Start with a new
**SAVE AS** from the **MIDI CC** box every time, not an earlier save or download: the label
maker changes only names and colours, so an old file brings its other old settings back.

## Using it

- **Pages.** Press a PAGE key and move any control: the panel and the Add On switch to that
  page before the control acts, so the edit lands on the right track.
- **Tape on or off, from any page.** Select a track, by moving its fader or in LUNA, then
  press **SEND/PLUG-IN 1**. It is the same switch as tape key 1 on page 5.
- **Output, from any page.** Select a track, then press **SEND/PLUG-IN 2** for its next
  output or **SEND/PLUG-IN 3** for the one before. It steps through Main and then each bus,
  and goes round. The panel shows the output under the selected track, with the same two
  buttons. Hardware outputs are not in the list.
- **Tape keys (UF8 page 5).** 1 tape on or off, 2 tape type, 3 speed (IPS), 4 CAL, 5 the
  ATR-102's extra controls, 6 Auto Cal, 7 Noise, 8 NAB. They work the tape machine of the
  track selected in LUNA. Type, speed and CAL belong to the machine, so they change for
  every track on it.
- **Delay faders (UF8 page 5).** They set the delay of the 16 tracks on the page that holds
  the track selected in LUNA. A fader has 128 steps, about 8 ms each over LUNA's 0 to
  1000 ms. **Delay faders** under UF8 setup makes the full travel cover a tenth or a
  hundredth of that, for finer steps.
- **Selecting from the UF8.** Move a strip's fader and its track becomes the selected track
  in LUNA, so the tape keys and the UF1's fader work on it. The MIDI CC layer sends nothing
  for a touch alone, so it takes a small move. With Pick up, a nudge away from LUNA's value
  selects the track and changes nothing else. **Moving a fader selects its track in LUNA**
  under UF8 setup turns this off.
- **Selecting from the UF1.** Press a soft key and the bus below it becomes the selected
  one in LUNA.
- **Summing buses.** Left on Automatic, the buses that have summing fill the UF1's pages in
  order, Main first, two to a page. Under UF8 setup you can give any pair of V-Pots a bus by
  name, and change what the pushes do.
- **Pick up or Jump.** With Pick up, a knob or fader does nothing until it reaches LUNA's
  value, so nothing jumps. Jump makes it take over at once.
- **Latching or Momentary.** How the keys behave.

## Good to know

- Names and colours do not follow LUNA by themselves: SSL 360° only reads them when a
  profile is loaded.
- Colours are the nearest of SSL 360°'s twelve. Names are shortened to 8 characters; the
  label maker's Options change that.
- Selecting from the UF8 or UF1 changes only which track or bus is selected. The Add On
  has no way to scroll LUNA's window to it.
- The UF8's faders and rings do not follow changes made in LUNA unless **Send values back
  to the UF8 (experimental)** is on.
- The light of a SEND/PLUG-IN key cannot show whether the tape is on: SSL 360° lights it
  fully while it is held and dimly otherwise. The panel shows On or Off.
- The output keys step through Main and the buses. Hardware outputs are not in the list.
- If a tape or summing control does nothing, select a track with tape, click **Read** under
  **LUNA report**, and look for "not found".
- "No SSL V-MIDI port found" at the top of the panel usually means SSL 360° is not running.

## Tested with

Built and used with two UF8s and one UF1 on macOS, with SSL 360° 2.1.12. One UF8 on its
own, Windows, and other SSL 360° versions have not been tested.

## For developers

Built with `@uaudio/luna-builder-sdk`, vendored as `vendor/luna.global.js`. `logic.js` holds
the engine logic with no DOM, `main.js` wires the page, and `tests/` runs against the SDK's
mock engine with no LUNA needed. The SDK is a git submodule, so clone with it:

```sh
git clone --recurse-submodules https://github.com/mjmakki13-cloud/uf8-trim-and-phase.git
cd uf8-trim-and-phase
npm install
npm test                  # against the mock engine
npx ua-builder serve      # http://localhost:8790/ ; LUNA must be running to see live data
npm run pack              # UF8-Trim-and-Phase.lunaaddon
```

The suggested CC layout is only a starting point: every control is found by Learn, so the
names and colours text (`surface.labelSheet()` in `logic.js`) follows any layout. The label
maker is one self-contained page, `label-maker/UF8-Label-Maker.html`.

## License

Apache License 2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE).
