'use strict';
/* Ready-made circuits used by the Examples menu and the welcome screen. */

const Examples = (() => {

  const C = (type, x, y, rot = 0, props = {}) => ({
    id: Util.uid(), type, x, y, rot, flip: false,
    props: Object.assign(Parts.defaults(type), props)
  });
  const W = (x1, y1, x2, y2, props = {}) => ({
    id: Util.uid('w'), x1, y1, x2, y2,
    props: Object.assign(Parts.defaults('wire'), props)
  });

  const RED = { color: 'red' }, BLK = { color: 'black' }, BLU = { color: 'blue' }, GRN = { color: 'green' };

  function divider() {
    return {
      name: 'Voltage Divider',
      comps: [
        C('vsource', 6, 10, 1, { v: 9 }),
        C('resistor', 16, 8, 1, { r: 10000 }),
        C('resistor', 16, 13, 1, { r: 4700 }),
        C('probe', 16, 10.5 | 0, 0, { trace: 'amber' }),
        C('voltmeter', 22, 13, 1, {}),
        C('ground', 6, 17),
        C('label', 10, 4, 0, { text: '9 V across 10k + 4k7  →  Vout = 9 · 4k7/14k7', size: 12 })
      ],
      wires: [
        W(6, 9, 6, 5, RED), W(6, 5, 16, 5, RED), W(16, 5, 16, 7, RED),
        W(16, 9, 16, 12, BLU),
        W(16, 14, 16, 17, BLK), W(16, 17, 6, 17, BLK), W(6, 11, 6, 17, BLK),
        W(16, 12, 22, 12, BLU), W(22, 12, 22, 12, BLU),
        W(22, 14, 22, 17, BLK), W(22, 17, 16, 17, BLK)
      ]
    };
  }

  function rc() {
    return {
      name: 'RC Low-Pass Filter',
      comps: [
        C('vac', 6, 10, 1, { amp: 5, freq: 1000, wave: 'square', r: 50 }),
        C('resistor', 13, 5, 0, { r: 1000 }),
        C('capacitor', 18, 8, 1, { c: 1e-7, kind: 'film' }),
        C('probe', 18, 5, 0, { trace: 'cyan' }),
        C('probe', 9, 5, 0, { trace: 'amber' }),
        C('ground', 6, 15),
        C('label', 8, 2, 0, { text: 'fc = 1/(2πRC) ≈ 1.59 kHz', size: 12 })
      ],
      wires: [
        W(6, 9, 6, 5, RED), W(6, 5, 12, 5, RED),
        W(14, 5, 18, 5, BLU), W(18, 5, 18, 7, BLU),
        W(18, 9, 18, 15, BLK), W(18, 15, 6, 15, BLK), W(6, 11, 6, 15, BLK)
      ]
    };
  }

  function led() {
    return {
      name: 'LED + Current-Limiting Resistor',
      comps: [
        C('battery', 6, 10, 1, { cell: '9 V alkaline', v: 9, r: 1.7, cells: 1 }),
        C('switch', 11, 5, 0, { closed: true }),
        C('resistor', 17, 5, 0, { r: 470 }),
        C('led', 22, 9, 1, { color: 'red' }),
        C('ammeter', 22, 13, 1, {}),
        C('ground', 6, 16),
        C('label', 8, 2, 0, { text: '(9 − 2.0) / 470 ≈ 14.9 mA', size: 12 })
      ],
      wires: [
        W(6, 9, 6, 5, RED), W(6, 5, 10, 5, RED),
        W(12, 5, 16, 5, RED),
        W(18, 5, 22, 5, RED), W(22, 5, 22, 8, RED),
        W(22, 10, 22, 12, BLK),
        W(22, 14, 22, 16, BLK), W(22, 16, 6, 16, BLK), W(6, 11, 6, 16, BLK)
      ]
    };
  }

  function rlc() {
    return {
      name: 'RLC Resonant Tank',
      comps: [
        C('vac', 6, 10, 1, { amp: 1, freq: 5000, wave: 'sine', r: 50 }),
        C('resistor', 12, 5, 0, { r: 100 }),
        C('inductor', 18, 8, 1, { l: 1e-3, dcr: 0.6 }),
        C('capacitor', 24, 8, 1, { c: 1e-6, kind: 'film' }),
        C('probe', 18, 5, 0, { trace: 'magenta' }),
        C('ground', 6, 15),
        C('label', 8, 2, 0, { text: 'f₀ = 1/(2π√LC) ≈ 5.03 kHz — sweep the generator through it', size: 12 })
      ],
      wires: [
        W(6, 9, 6, 5, RED), W(6, 5, 11, 5, RED),
        W(13, 5, 18, 5, BLU), W(18, 5, 18, 7, BLU), W(18, 5, 24, 5, BLU), W(24, 5, 24, 7, BLU),
        W(18, 9, 18, 15, BLK), W(24, 9, 24, 15, BLK),
        W(24, 15, 6, 15, BLK), W(6, 11, 6, 15, BLK)
      ]
    };
  }

  function rectifier() {
    return {
      name: 'Half-Wave Rectifier + Smoothing',
      comps: [
        C('vac', 6, 10, 1, { amp: 12, freq: 60, wave: 'sine', r: 1 }),
        C('diode', 12, 5, 0, { model: '1N4001' }),
        C('capacitor', 17, 8, 1, { c: 4.7e-4, kind: 'electrolytic', vmax: 25, esr: 0.35 }),
        C('resistor', 23, 8, 1, { r: 470, pkg: '1 W axial' }),
        C('probe', 17, 5, 0, { trace: 'green' }),
        C('probe', 8, 5, 0, { trace: 'amber' }),
        C('ground', 6, 15),
        C('label', 7, 2, 0, { text: '60 Hz, 12 V peak → 470 µF reservoir → 470 Ω load', size: 12 })
      ],
      wires: [
        W(6, 9, 6, 5, RED), W(6, 5, 11, 5, RED),
        W(13, 5, 17, 5, RED), W(17, 5, 17, 7, RED), W(17, 5, 23, 5, RED), W(23, 5, 23, 7, RED),
        W(17, 9, 17, 15, BLK), W(23, 9, 23, 15, BLK),
        W(23, 15, 6, 15, BLK), W(6, 11, 6, 15, BLK)
      ]
    };
  }

  function amp() {
    return {
      name: 'BJT Common-Emitter Amplifier',
      // Vcc rail at y=3, ground rail at y=19, base node at y=8.
      comps: [
        C('vsource', 5, 8, 1, { v: 12 }),                // pins (5,7)+ (5,9)−
        C('resistor', 16, 5, 1, { r: 47000 }),           // R1  (16,4)-(16,6)
        C('resistor', 16, 11, 1, { r: 10000 }),          // R2  (16,10)-(16,12)
        C('resistor', 24, 5, 1, { r: 2200 }),            // Rc  (24,4)-(24,6)
        C('resistor', 24, 12, 1, { r: 470 }),            // Re  (24,11)-(24,13)
        C('bjt', 21, 8, 0, { model: '2N3904' }),         // B(20,8) C(22,7) E(22,9)
        C('capacitor', 11, 8, 0, { c: 1e-6, kind: 'film' }), // (10,8)-(12,8)
        C('vac', 8, 10, 1, { amp: 0.05, freq: 1000, wave: 'sine', r: 600 }),
        C('probe', 23, 7, 0, { trace: 'cyan' }),
        C('probe', 14, 8, 0, { trace: 'amber' }),
        C('ground', 5, 19),
        C('label', 6, 2, 0, { text: '2N3904 · 12 V rail · Av ≈ −Rc/Re ≈ −4.7 (degenerated)', size: 12 })
      ],
      wires: [
        W(5, 7, 5, 3, RED), W(5, 3, 16, 3, RED), W(16, 3, 24, 3, RED),
        W(16, 3, 16, 4, RED), W(24, 3, 24, 4, RED),
        W(16, 6, 16, 8, BLU), W(16, 8, 16, 10, BLU), W(16, 8, 20, 8, BLU),
        W(16, 12, 16, 19, BLK),
        W(24, 6, 24, 7, GRN), W(24, 7, 22, 7, GRN),
        W(22, 9, 24, 9, BLK), W(24, 9, 24, 11, BLK),
        W(24, 13, 24, 19, BLK), W(24, 19, 5, 19, BLK), W(5, 9, 5, 19, BLK),
        W(8, 9, 8, 8, BLU), W(8, 8, 10, 8, BLU), W(12, 8, 16, 8, BLU),
        W(8, 11, 8, 19, BLK)
      ]
    };
  }

  function gauge() {
    return {
      name: 'Wire Gauge / Voltage Drop',
      comps: [
        C('battery', 5, 10, 1, { cell: 'Lead-acid 12 V', v: 12.6, r: 0.008 }),
        C('lamp', 26, 10, 1, { vnom: 12, pnom: 55 }),
        C('voltmeter', 31, 10, 1, {}),
        C('ground', 5, 17),
        C('label', 6, 2, 0, { text: '55 W lamp on 5 m of AWG 18 — watch the drop, then change gauge to 12', size: 12 }),
        C('label', 6, 4, 0, { text: 'Select a wire and edit gauge / run length in the inspector.', size: 11 })
      ],
      wires: [
        W(5, 9, 5, 5, { color: 'red', gauge: '18', len: 5 }),
        W(5, 5, 26, 5, { color: 'red', gauge: '18', len: 5 }),
        W(26, 5, 26, 9, { color: 'red', gauge: '18', len: 0.2 }),
        W(26, 11, 26, 17, { color: 'black', gauge: '18', len: 5 }),
        W(26, 17, 5, 17, { color: 'black', gauge: '18', len: 5 }),
        W(5, 11, 5, 17, { color: 'black', gauge: '18', len: 0.2 }),
        W(26, 5, 31, 5, { color: 'blue', gauge: '24', len: 0.1 }),
        W(31, 5, 31, 9, { color: 'blue', gauge: '24', len: 0.1 }),
        W(31, 11, 31, 17, { color: 'black', gauge: '24', len: 0.1 }),
        W(31, 17, 26, 17, { color: 'black', gauge: '24', len: 0.1 })
      ]
    };
  }

  function logic() {
    // Two switches with pull-downs into gate 1 of a 7400, output driving an LED.
    // Both switches open = both inputs low = NAND high = LED lit; close both to
    // turn it off. Ground symbols are used instead of long return runs.
    return {
      name: 'Quad NAND Gate (7400)',
      comps: [
        C('vsource', 8, 8, 1, { v: 5, r: 0.01 }),
        C('ground', 8, 10),

        C('switch', 13, 8, 0, { closed: false }),        // input A
        C('resistor', 16, 10, 1, { r: 10000 }),          // pull-down A
        C('ground', 16, 12),

        C('switch', 13, 20, 0, { closed: false }),       // input B
        C('resistor', 16, 22, 1, { r: 10000 }),          // pull-down B
        C('ground', 16, 24),

        C('ic7400', 26, 15, 0, { family: '74HC' }),
        C('ground', 21, 19),

        C('resistor', 29, 24, 0, { r: 220 }),
        C('led', 33, 24, 0, { color: 'red' }),
        C('ground', 34, 26),

        C('label', 8, 2, 0, { text: '7400 quad NAND — gate 1 drives the LED', size: 13 }),
        C('label', 8, 28, 0, { text: 'Both switches open = inputs low = NAND output HIGH = LED on.', size: 11 }),
        C('label', 8, 30, 0, { text: 'Close both switches to pull the output low. Click a switch to toggle it.', size: 11 })
      ],
      wires: [
        // supply
        W(8, 7, 8, 4, RED), W(8, 4, 31, 4, RED), W(8, 9, 8, 10, BLK),
        W(31, 4, 31, 12, RED), W(31, 12, 29, 12, RED),          // → pin 14 VCC

        // input A: VCC → switch → pin 1, with a pull-down to ground
        W(12, 8, 12, 4, RED),
        W(14, 8, 18, 8, BLU), W(16, 8, 16, 9, BLU), W(16, 11, 16, 12, BLK),
        W(18, 8, 18, 12, BLU), W(18, 12, 23, 12, BLU),

        // input B: same again, fed off the A switch's supply stub
        W(12, 20, 12, 8, RED),
        W(14, 20, 19, 20, GRN), W(16, 20, 16, 21, GRN), W(16, 23, 16, 24, BLK),
        W(19, 20, 19, 13, GRN), W(19, 13, 23, 13, GRN),

        // chip ground (pin 7)
        W(23, 18, 21, 18, BLK), W(21, 18, 21, 19, BLK),

        // gate 1 output (pin 3) round to the LED
        W(23, 14, 20, 14, { color: 'yellow' }),
        W(20, 14, 20, 24, { color: 'yellow' }),
        W(20, 24, 28, 24, { color: 'yellow' }),
        W(30, 24, 32, 24, { color: 'yellow' }),
        W(34, 24, 34, 26, BLK)
      ]
    };
  }

  function clock() {
    // A 1 kHz oscillator can driving an LED directly and a second LED through
    // an inverter, so the two blink in antiphase. EN is deliberately left
    // unconnected to show the internal pull-up keeping the can enabled.
    return {
      name: 'Crystal Oscillator Clock',
      comps: [
        C('vsource', 6, 10, 1, { v: 5, r: 0.01 }),
        C('ground', 6, 12),

        C('xo', 14, 10, 0, { freq: 1000, family: '74HC', duty: 50 }),
        C('ground', 14, 13),
        C('probe', 20, 8, 0, { trace: 'amber' }),

        C('resistor', 22, 14, 0, { r: 220 }),          // clock → LED 1
        C('led', 26, 14, 0, { color: 'red' }),
        C('ground', 27, 16),

        C('ic7404', 34, 10, 0, { family: '74HC' }),    // inverted → LED 2
        C('ground', 31, 15),
        C('resistor', 34, 18, 0, { r: 220 }),
        C('led', 38, 18, 0, { color: 'green' }),
        C('ground', 39, 20),

        C('label', 6, 2, 0, { text: '1 kHz crystal oscillator — watch the scope trace', size: 13 }),
        C('label', 6, 22, 0, { text: 'The green LED runs through a 7404 inverter, so it blinks opposite the red one.', size: 11 }),
        C('label', 6, 24, 0, { text: 'EN is left unwired: real oscillator cans pull it up internally and run.', size: 11 })
      ],
      wires: [
        // supply rail
        W(6, 9, 6, 4, RED), W(6, 4, 39, 4, RED), W(6, 11, 6, 12, BLK),
        W(14, 4, 14, 8, RED),                          // → XO VCC
        W(39, 4, 39, 7, RED), W(39, 7, 37, 7, RED),    // → 7404 VCC
        W(14, 12, 14, 13, BLK),                        // XO GND

        // clock output: to the probe, to LED 1, and up to the inverter input
        W(16, 10, 20, 10, { color: 'yellow' }),
        W(20, 10, 20, 8, { color: 'yellow' }),
        W(20, 10, 20, 14, { color: 'yellow' }),
        W(20, 14, 21, 14, { color: 'yellow' }),
        W(23, 14, 25, 14, { color: 'yellow' }),
        W(27, 14, 27, 16, BLK),
        W(20, 6, 31, 6, { color: 'yellow' }), W(20, 10, 20, 6, { color: 'yellow' }),
        W(31, 6, 31, 7, { color: 'yellow' }),

        // inverter ground and its output down to LED 2
        W(31, 13, 31, 15, BLK),
        W(31, 8, 29, 8, GRN), W(29, 8, 29, 18, GRN), W(29, 18, 33, 18, GRN),
        W(35, 18, 37, 18, GRN), W(39, 18, 39, 20, BLK)
      ]
    };
  }

  const ALL = { divider, rc, led, rlc, rectifier, amp, gauge, logic, clock };
  function get(name) { const f = ALL[name] || ALL.divider; return f(); }

  return { get, ALL };
})();
