# Currents — Revision List

Source: `Fixes.rtf` (original free-form notes kept for reference).
Audited and fixed on 2026-08-16. Every item below is now done; each entry records
what was actually wrong and where the fix landed.

Legend: `[x]` fixed · `[~]` partially · `[ ]` outstanding

Verify with `npm test` (67 headless engine checks) and `npm run shots`.

---

## Bugs

- [x] **Status bar text jitters** — "t = x s | 23 nodes · 23 elements | Newton … dt …"
  shifted around constantly.
  *Cause:* the status spans were plain flex items with a proportional font, so
  every change in the digit count of `t` re-flowed everything to its right.
  *Fix:* `app/css/style.css` — fixed `flex-basis` slots for `#stSim`/`#stNodes`/
  `#stIter` plus `font-variant-numeric: tabular-nums`.

- [x] **Pause didn't pause the animation.** Two independent causes, both fixed:
  1. `S.phase` advanced every frame regardless of `S.running`, and the
     current-flow dots are driven purely by `phase` — so they kept crawling
     while paused. `app/js/app.js:frame()` now only advances it while running.
  2. **Space toggled run twice** — once from the Electron menu accelerator and
     once from the window `keydown` handler — so it was a no-op. See the
     shortcut fix below.
  *Verified:* phase advances while running, frozen while paused.

- [x] **Dropping an unconnected part stopped the whole sim.**
  *Cause:* a part with no DC path to ground left an all-zero matrix row, the LU
  factorisation reported singular, and `step()` responded by zeroing **every**
  node voltage — the entire circuit died.
  *Fix:* `app/js/engine.js` — `GSHUNT` (1 TΩ, SPICE's `gmin` convention) shunts
  every node to ground in `buildMatrix`, so floating sections are solvable
  instead of fatal. 1 TΩ is far too weak to disturb real readings (a voltmeter
  is 10 MΩ).
  *Verified:* new test drops a floating resistor and an orphan wire on a working
  divider; it still reads 4.5 V and survives 50 steps. With `GSHUNT` forced to 0
  the same test collapses to 0 V, i.e. it reproduces the original bug.

- [x] **Sliders only moved one step per drag.**
  *Cause:* the slider's `input` handler called `markDirty()`, so the next frame
  ran `rebuild()`, which ended with `renderInspector()`. That wiped and rebuilt
  `inspBody`, destroying the `<input type="range">` mid-drag — which cancels the
  browser's drag.
  *Fix:* `rebuild()` now refreshes only the live numbers (`renderReadout()` /
  `renderSummary()`); the inspector is rebuilt only on selection changes.
  *Verified:* a driven drag keeps the *same* DOM element across 5 rebuilds and
  tracks 50 → 88. Reverted, the element is detached from the DOM on step 1.

- [x] **Rotation: some parts only offered one orientation, no vertical.**
  *Cause:* `R` was registered both as an Electron menu accelerator and in the
  window `keydown` handler, so each press rotated **180°** — the two vertical
  orientations were unreachable. `F` (flip) fired twice too, so it looked dead.
  `Space` and `Backspace` had the same problem.
  *Fix:* `main.js` — those four menu items now use `registerAccelerator: false`,
  so the shortcut is still *shown* in the menu but the renderer owns the key.
  That also means the keys correctly do nothing while a text field has focus,
  which a menu accelerator would have stolen.
  *Verified:* one `R` = one 90° step; one `F` = one flip; `R` typed into the
  parts-search box no longer rotates.

- [x] **Electricity didn't take all paths.**
  The physics was already right — wires are split at every pin and endpoint that
  lands on them, so T-junctions and parallel branches solve correctly. The
  *display* was the problem, in two ways, both fixed:
  - Dot speed was log-compressed against an absolute scale with a hard floor, so
    a branch carrying a tenth of the main current crawled imperceptibly and read
    as dead. Speed, size and opacity are now scaled against the largest current
    in the circuit (gamma-compressed), so a smaller branch reads as *slower*.
  - One wire object showed a single current along its whole length. Wire
    segments now carry their own geometry through the netlist, and the flow dots
    are drawn per segment — so a wire tapped mid-run visibly splits.
  *Verified:* new test taps a rail in the middle and asserts the feed segment
  carries 20 mA while the far segment carries 10 mA.

## Features

- [x] **Seeing heat.** There was a thermal model in there already (lamp filament
  resistance, fuses heating and blowing, a resistor dissipation glow, wire
  over-ampacity glow) but nothing was labelled and there was no way to ask for
  it.
  *Added:* a **Heat** view — the 🌡 toggle in the toolbar (⌘5, or View menu).
  Every part gets a halo coloured by how hard it is being pushed *relative to
  its own rating*: dissipation vs package rating for resistors and
  semiconductors, current vs ampacity for wires, current vs rated forward
  current for LEDs, current vs rating for fuses. A legend explains the ramp, and
  the inspector gained "Thermal load" and "Temp rise (est.)" rows for every part
  that has a rating. Ratings live in `Parts.ratedPower` / `Parts.heatFraction`.

- [x] **Multi-click wire drawing.** The wire tool was press-drag-release, one
  elbow only.
  *Added:* click once to start, then click each corner to extend; finish with
  Esc, Enter, double-click or right-click. The anchor is marked on the canvas
  and the next segment previews from it. Press-drag-release still works exactly
  as before and auto-finishes, so existing muscle memory is intact. Shift still
  swaps which leg of the elbow goes first.
  *Verified:* a driven 4-click run produces `(0,0)→(6,0) (6,0)→(6,4) (6,4)→(12,4)`
  and Esc ends the run while keeping the tool active.

- [x] **Quad-gate logic chips.** There were no logic parts at all.
  *Added:* a **Logic** category with six 14-pin DIPs, real pinouts and all:
  - `7400` quad NAND, `7408` quad AND, `7432` quad OR, `7486` quad XOR
  - `7402` quad NOR (correctly pinned with each output *before* its inputs)
  - `7404` hex inverter

  Selectable logic family (`74HC`, `74LS`, `CD4000`) sets input thresholds and
  output drive. There is a new "Quad NAND Gate (7400)" example under the
  Examples menu.

  **How they're modelled.** Each gate's output is a real totem pole: one
  switched resistance to the VCC pin, one to the GND pin, only ever one
  conducting. That means the load current is genuinely drawn *through the chip's
  VCC pin*, so supply readings and fan-out behave properly, and an unpowered
  chip goes high-Z instead of driving. Inputs latch with hysteresis so a signal
  drifting through the threshold band doesn't chatter. Gate outputs are
  re-evaluated between solves rather than inside the Newton loop, which keeps
  every solve linear at the cost of one timestep of propagation delay per gate —
  which is realistic anyway. TTL's fixed VOH offset gets an extra internal node;
  CMOS doesn't need one, so it doesn't pay for it.
  *Verified:* 18 new tests — full truth tables for all six chips, both CMOS and
  TTL output levels, CD4000 at 12 V, chained inverters, unpowered high-Z, and a
  check that a gate driving a 1 kΩ load pulls that current from the supply.

---

## Notes

**One root cause covered three complaints.** Pause, rotate and flip were all the
same defect: every shortcut that existed both as an Electron menu accelerator and
as a `keydown` case fired twice. Worth remembering — the general rule now is that
a menu item may *display* a bare-key accelerator but must not register it.

**Two bugs were found by looking at the app, not the code.** A screenshot showed
supply current reading 10 nA on the logic example, which is how the first
(ideal-source) gate model was caught taking its load current from nowhere. A
second screenshot showed a ghost copy of the circuit offset down-right, which was
an unbalanced `ctx.save()` in the new chip symbol — `upright()` performs the save
itself, and the new code had added another. Both are fixed; the second is a good
argument for always rendering a new symbol before trusting it.

---

# Follow-up requests (2026-08-16, later)

- [x] **Clock sources.** Added a **Clocks** palette group with two parts:
  - **Quartz Crystal** — the passive 2-pin resonator, modelled with the full
    Butterworth-Van Dyke equivalent (motional Lm-Cm-Rm arm across the holder
    capacitance C0). Six presets from a 32.768 kHz watch crystal to 20 MHz, with
    ESR/Cm/C0 figures taken from real datasheets. Lm falls out of the rated
    frequency, so the watch crystal lands at ~7.9 kH with Q ≈ 54,000, as it
    should. The inspector shows fs, fp, pull range in ppm, Lm, Q and the
    timestep the part needs.
  - **Crystal Oscillator (XO)** — the 4-pin can (VCC/GND/EN/OUT) that actually
    produces a clock. It reuses the logic totem-pole output, so it emits a real
    logic-level square wave, sources its load current through its own VCC pin,
    and tri-states when EN is pulled low. EN has an internal pull-up like the
    real part, so leaving it unwired means "running".

  The automatic timestep now counts crystals and oscillators as fast sources,
  with the floor dropped from 20 ns to 0.1 ns so an MHz part still gets ~500
  points per cycle. New example: *Crystal Oscillator Clock*.

  *Verified:* 11 new tests — crystals ring at fs within 1 Hz (32.768 kHz) and
  30 Hz (1 MHz), XO frequency/duty/output level are exact, EN low tri-states,
  and the load current is sourced from the supply.

- [x] **Change the colour of several wires at once.** The inspector used to go
  inert on a multi-selection ("press R to rotate…"). It is now fully editable:
  the property fields drive every selected object at once, so rubber-banding a
  bundle of wires and clicking one swatch recolours all of them — as do gauge,
  run length, conductor and temperature. Any property where the selection
  doesn't already agree is tagged **mixed**. A uniform selection of components
  works the same way; a mixed selection still offers the wire fields, applied to
  just the wires.
  *Verified:* driven test recolours 4 of 5 selected wires (the 5th deliberately
  deselected) and leaves the odd one out untouched.

## Known limitation, found while testing

**A Pierce oscillator built from a crystal + 7404 is not crystal-controlled.**
A real Pierce circuit biases the inverter into its *linear* region with the 1 MΩ
feedback resistor and uses it as a high-gain analogue amplifier. The logic-gate
model here is a hard-switching comparator with hysteresis and has no linear
region, so the loop free-runs as an RC relaxation oscillator on the bias resistor
and load caps instead — measured at ~28 kHz with a 32.768 kHz crystal, with the
motional current stuck in the nanoamps. The crystal model itself is accurate; it
is the gate that can't act as an analogue amplifier. Use the **XO** to clock a
digital circuit. Giving the logic gates a linear region would fix it, but that
is a real change to the digital model and was not attempted here.
