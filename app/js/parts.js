'use strict';
/* Component catalogue plus the real-world reference data the simulator needs:
   AWG wire tables, resistor colour codes, LED/diode/BJT device models. */

const Parts = (() => {

  // ------------------------------------------------------------ wire (AWG)
  // Solid copper at 20 °C (ρ = 1.724e-8 Ω·m). Ampacity columns follow the
  // widely used chassis-wiring / power-transmission convention.
  const AWG = {
    '4/0': { dia: 11.684, area: 107.2, ohmPerM: 0.0001608, chassis: 380, power: 195 },
    '2/0': { dia: 9.266, area: 67.43, ohmPerM: 0.0002557, chassis: 283, power: 145 },
    '1/0': { dia: 8.251, area: 53.48, ohmPerM: 0.0003224, chassis: 245, power: 125 },
    '2': { dia: 6.544, area: 33.63, ohmPerM: 0.0005127, chassis: 181, power: 95 },
    '4': { dia: 5.189, area: 21.15, ohmPerM: 0.0008152, chassis: 135, power: 70 },
    '6': { dia: 4.115, area: 13.30, ohmPerM: 0.001296, chassis: 101, power: 55 },
    '8': { dia: 3.264, area: 8.366, ohmPerM: 0.002061, chassis: 73, power: 40 },
    '10': { dia: 2.588, area: 5.261, ohmPerM: 0.003277, chassis: 55, power: 30 },
    '12': { dia: 2.053, area: 3.309, ohmPerM: 0.005211, chassis: 41, power: 20 },
    '14': { dia: 1.628, area: 2.081, ohmPerM: 0.008286, chassis: 32, power: 15 },
    '16': { dia: 1.291, area: 1.309, ohmPerM: 0.01317, chassis: 22, power: 10 },
    '18': { dia: 1.024, area: 0.8231, ohmPerM: 0.02095, chassis: 16, power: 7 },
    '20': { dia: 0.8118, area: 0.5176, ohmPerM: 0.03331, chassis: 11, power: 5 },
    '22': { dia: 0.6438, area: 0.3255, ohmPerM: 0.05296, chassis: 7, power: 3 },
    '24': { dia: 0.5106, area: 0.2047, ohmPerM: 0.08422, chassis: 3.5, power: 2.1 },
    '26': { dia: 0.4049, area: 0.1288, ohmPerM: 0.1339, chassis: 2.2, power: 1.3 },
    '28': { dia: 0.3211, area: 0.08098, ohmPerM: 0.2129, chassis: 1.4, power: 0.83 },
    '30': { dia: 0.2546, area: 0.05093, ohmPerM: 0.3385, chassis: 0.86, power: 0.52 }
  };
  const AWG_ORDER = ['4/0', '2/0', '1/0', '2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '22', '24', '26', '28', '30'];

  // Temperature coefficient of copper: 0.00393 /°C at 20 °C.
  const CU_ALPHA = 0.00393;

  /** Resistance of a wire run, in ohms. length in metres, temp in °C. */
  function wireResistance(gauge, lengthM, tempC = 20, material = 'copper') {
    const g = AWG[gauge] || AWG['22'];
    const matScale = material === 'aluminium' ? 1.64 : material === 'silver' ? 0.95 : 1;
    const r20 = g.ohmPerM * lengthM * matScale;
    const alpha = material === 'aluminium' ? 0.00403 : CU_ALPHA;
    return r20 * (1 + alpha * (tempC - 20));
  }

  const WIRE_COLORS = {
    red: '#e8443a', black: '#2b2f38', blue: '#3a7de8', green: '#35b35a',
    yellow: '#e8c93a', white: '#e6e9ef', orange: '#ec8a2e', purple: '#9a6ee8',
    brown: '#8a5c3a', grey: '#8b93a3'
  };

  // --------------------------------------------------- resistor colour code
  const BAND_DIGITS = ['#141414', '#7a4a1e', '#d0342c', '#e8862b', '#e8d13a',
    '#3faa54', '#3670d6', '#8b5cd6', '#9aa0aa', '#f2f4f7'];
  const TOLERANCE_BANDS = {
    0.1: '#8b5cd6', 0.25: '#3670d6', 0.5: '#3faa54',
    1: '#7a4a1e', 2: '#d0342c', 5: '#c8a02e', 10: '#b8bcc4'
  };

  /** Compute the printed colour bands for a resistance + tolerance. */
  function resistorBands(ohms, tolerance = 5) {
    if (!(ohms > 0)) return [BAND_DIGITS[0], BAND_DIGITS[0], '#c8a02e', TOLERANCE_BANDS[tolerance] || '#c8a02e'];
    const precise = tolerance <= 2;                     // 1 %/2 % parts use 5 bands
    const digits = precise ? 3 : 2;
    let exp = Math.floor(Math.log10(ohms)) - (digits - 1);
    let mant = Math.round(ohms / Math.pow(10, exp));
    if (mant >= Math.pow(10, digits)) { mant = Math.round(mant / 10); exp += 1; }
    const ds = String(mant).padStart(digits, '0').split('').map(d => BAND_DIGITS[+d]);
    const multColor = exp >= 0 && exp <= 9 ? BAND_DIGITS[exp]
      : exp === -1 ? '#c8a02e' : exp === -2 ? '#b8bcc4' : BAND_DIGITS[0];
    return [...ds, multColor, TOLERANCE_BANDS[tolerance] || '#c8a02e'];
  }

  /** Nearest E-series preferred value (E12/E24/E96). */
  const E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
    3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
  function snapE24(v) {
    if (!(v > 0)) return v;
    const exp = Math.floor(Math.log10(v));
    const mant = v / Math.pow(10, exp);
    let best = E24[0], bd = Infinity;
    for (const e of E24) { const d = Math.abs(Math.log(e / mant)); if (d < bd) { bd = d; best = e; } }
    return best * Math.pow(10, exp);
  }

  // ------------------------------------------------------------ device models
  const VT = 0.025852;                                  // kT/q at 300.15 K

  /** Back-solve a diode saturation current from a datasheet Vf @ If. */
  function isFromVf(vf, iF, n, rs) {
    const vj = vf - iF * rs;
    return iF / (Math.exp(vj / (n * VT)) - 1);
  }

  const LED_SPECS = {
    red: { vf: 2.0, n: 2.1, rs: 12, wl: 633, hex: '#ff3b30', glow: '#ff6a52' },
    amber: { vf: 2.1, n: 2.2, rs: 12, wl: 605, hex: '#ff9a1f', glow: '#ffb454' },
    yellow: { vf: 2.1, n: 2.2, rs: 12, wl: 588, hex: '#ffd21f', glow: '#ffe066' },
    green: { vf: 3.0, n: 2.4, rs: 14, wl: 525, hex: '#3ddc6b', glow: '#7dffab' },
    blue: { vf: 3.2, n: 2.6, rs: 16, wl: 470, hex: '#3d8cff', glow: '#7db4ff' },
    white: { vf: 3.2, n: 2.6, rs: 16, wl: 0, hex: '#f2f6ff', glow: '#ffffff' },
    infrared: { vf: 1.3, n: 1.9, rs: 8, wl: 940, hex: '#7a3a3a', glow: '#b05050' }
  };
  for (const k in LED_SPECS) {
    const s = LED_SPECS[k];
    s.is = isFromVf(s.vf, 0.02, s.n, s.rs);
  }

  const DIODE_MODELS = {
    '1N4148': { is: 2.52e-9, n: 1.752, rs: 0.568, bv: 75, ibv: 5e-6, cap: '4 pF signal diode' },
    '1N4001': { is: 1.41e-8, n: 1.984, rs: 0.0338, bv: 50, ibv: 1e-5, cap: '1 A rectifier' },
    '1N5817': { is: 3.1e-5, n: 1.05, rs: 0.021, bv: 20, ibv: 1e-4, cap: '1 A Schottky' },
    '1N4733A': { is: 1.4e-8, n: 1.9, rs: 0.05, bv: 5.1, ibv: 4.9e-2, cap: '5.1 V Zener' },
    '1N4740A': { is: 1.4e-8, n: 1.9, rs: 0.05, bv: 10, ibv: 2.5e-2, cap: '10 V Zener' }
  };

  const BJT_MODELS = {
    '2N3904': { type: 'npn', is: 6.734e-15, bf: 416.4, br: 0.7371, vaf: 74.03, note: '40 V / 200 mA NPN' },
    '2N2222': { type: 'npn', is: 1.4e-14, bf: 255, br: 6.0, vaf: 74, note: '40 V / 800 mA NPN' },
    'BC547': { type: 'npn', is: 7.049e-15, bf: 374.6, br: 1.0, vaf: 62.8, note: '45 V / 100 mA NPN' },
    '2N3906': { type: 'pnp', is: 1.41e-15, bf: 180.7, br: 4.977, vaf: 18.7, note: '40 V / 200 mA PNP' },
    'BC557': { type: 'pnp', is: 1.0e-14, bf: 220, br: 3.0, vaf: 45, note: '45 V / 100 mA PNP' }
  };

  const BATTERY_TYPES = {
    'AA alkaline': { v: 1.5, r: 0.15 }, 'AAA alkaline': { v: 1.5, r: 0.3 },
    '9 V alkaline': { v: 9.0, r: 1.7 }, 'CR2032 coin': { v: 3.0, r: 10 },
    'Li-ion 18650': { v: 3.7, r: 0.05 }, 'Lead-acid 12 V': { v: 12.6, r: 0.008 },
    'Bench supply': { v: 5.0, r: 0.001 }
  };

  const CAP_TYPES = {
    ceramic: { esr: 0.02, leak: 1e10, polar: false, note: 'C0G/X7R, low ESR' },
    film: { esr: 0.01, leak: 1e11, polar: false, note: 'Polyester/polypropylene' },
    electrolytic: { esr: 0.35, leak: 5e5, polar: true, note: 'Aluminium, polarised' },
    tantalum: { esr: 0.12, leak: 2e6, polar: true, note: 'Solid tantalum, polarised' }
  };

  // ---------------------------------------------------------------- crystals
  // A quartz crystal is modelled with the standard Butterworth-Van Dyke
  // equivalent: a very high-Q "motional" arm (Lm-Cm-Rm in series, representing
  // the mechanical resonance of the quartz blank) sitting in parallel with C0,
  // the static capacitance of the electrodes and holder.
  //
  // Cut/ESR/C0 figures below are representative of real parts. The tuning-fork
  // 32.768 kHz watch crystal really does have a motional inductance of several
  // thousand henries — that is not a typo, it falls straight out of
  // Lm = 1/((2*pi*f)^2 * Cm) with Cm in femtofarads.
  const CRYSTAL_TYPES = {
    '32.768 kHz watch': { freq: 32768, rm: 30000, cm: 3e-15, c0: 1.4e-12, cload: 12.5e-12 },
    '1 MHz': { freq: 1e6, rm: 340, cm: 4e-15, c0: 4e-12, cload: 20e-12 },
    '4 MHz': { freq: 4e6, rm: 100, cm: 8e-15, c0: 4.5e-12, cload: 18e-12 },
    '8 MHz': { freq: 8e6, rm: 60, cm: 15e-15, c0: 5e-12, cload: 18e-12 },
    '16 MHz': { freq: 16e6, rm: 30, cm: 25e-15, c0: 5e-12, cload: 18e-12 },
    '20 MHz': { freq: 20e6, rm: 25, cm: 28e-15, c0: 5e-12, cload: 18e-12 }
  };

  /** Motional inductance implied by a series-resonant frequency and Cm. */
  function motionalL(freq, cm) {
    const w = 2 * Math.PI * Math.max(1, freq);
    return 1 / (w * w * Math.max(1e-18, cm));
  }

  /** Series-resonant frequency of a motional arm. */
  function seriesResonance(lm, cm) {
    return 1 / (2 * Math.PI * Math.sqrt(Math.max(1e-18, lm * cm)));
  }

  /**
   * Parallel (antiresonant) frequency, which is where a Pierce oscillator
   * actually runs — pulled above fs by the load capacitance.
   * fp = fs * sqrt(1 + Cm/(C0 + CL))
   */
  function parallelResonance(freq, cm, c0, cload) {
    return freq * Math.sqrt(1 + cm / Math.max(1e-15, c0 + cload));
  }

  /** Unloaded Q of the motional arm: Q = 2*pi*f*Lm/Rm. */
  function crystalQ(freq, cm, rm) {
    return (2 * Math.PI * freq * motionalL(freq, cm)) / Math.max(1e-9, rm);
  }

  // --------------------------------------------------------------- logic ICs
  // Input thresholds and output drive per logic family. CMOS parts switch at a
  // fraction of their supply; LS-TTL has fixed absolute thresholds and can only
  // pull its output up to about 3.4 V.
  const LOGIC_FAMILIES = {
    '74HC': { vilFrac: 0.3, vihFrac: 0.7, rout: 30, vdrop: 0.05, note: 'CMOS, rail-to-rail out, 2–6 V supply' },
    '74LS': { vil: 0.8, vih: 2.0, rout: 35, vdrop: 1.6, note: 'TTL, 5 V only, VOH ≈ 3.4 V' },
    'CD4000': { vilFrac: 0.45, vihFrac: 0.55, rout: 250, vdrop: 0.05, note: 'CMOS, 3–15 V, higher output impedance' }
  };

  // 14-pin DIP: pin 1 top-left, down the left side to 7, then 8 bottom-right
  // back up to 14 — the same way round as the real package.
  const DIP14 = [
    [-3, -3], [-3, -2], [-3, -1], [-3, 0], [-3, 1], [-3, 2], [-3, 3],
    [3, 3], [3, 2], [3, 1], [3, 0], [3, -1], [3, -2], [3, -3]
  ];

  // Gate pin indices are 0-based (pin 1 = index 0).
  const LOGIC_ICS = {
    ic7400: {
      part: '7400', name: 'Quad NAND (7400)', op: 'nand', vcc: 13, gnd: 6,
      gates: [{ ins: [0, 1], out: 2 }, { ins: [3, 4], out: 5 },
      { ins: [8, 9], out: 7 }, { ins: [11, 12], out: 10 }],
      labels: ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC']
    },
    ic7408: {
      part: '7408', name: 'Quad AND (7408)', op: 'and', vcc: 13, gnd: 6,
      gates: [{ ins: [0, 1], out: 2 }, { ins: [3, 4], out: 5 },
      { ins: [8, 9], out: 7 }, { ins: [11, 12], out: 10 }],
      labels: ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC']
    },
    ic7432: {
      part: '7432', name: 'Quad OR (7432)', op: 'or', vcc: 13, gnd: 6,
      gates: [{ ins: [0, 1], out: 2 }, { ins: [3, 4], out: 5 },
      { ins: [8, 9], out: 7 }, { ins: [11, 12], out: 10 }],
      labels: ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC']
    },
    ic7486: {
      part: '7486', name: 'Quad XOR (7486)', op: 'xor', vcc: 13, gnd: 6,
      gates: [{ ins: [0, 1], out: 2 }, { ins: [3, 4], out: 5 },
      { ins: [8, 9], out: 7 }, { ins: [11, 12], out: 10 }],
      labels: ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC']
    },
    ic7402: {
      // the odd one out — the NOR chip puts each output *before* its inputs
      part: '7402', name: 'Quad NOR (7402)', op: 'nor', vcc: 13, gnd: 6,
      gates: [{ ins: [1, 2], out: 0 }, { ins: [4, 5], out: 3 },
      { ins: [7, 8], out: 9 }, { ins: [10, 11], out: 12 }],
      labels: ['1Y', '1A', '1B', '2Y', '2A', '2B', 'GND', '3A', '3B', '3Y', '4A', '4B', '4Y', 'VCC']
    },
    ic7404: {
      part: '7404', name: 'Hex NOT (7404)', op: 'not', vcc: 13, gnd: 6,
      gates: [{ ins: [0], out: 1 }, { ins: [2], out: 3 }, { ins: [4], out: 5 },
      { ins: [8], out: 7 }, { ins: [10], out: 9 }, { ins: [12], out: 11 }],
      labels: ['1A', '1Y', '2A', '2Y', '3A', '3Y', 'GND', '4Y', '4A', '5Y', '5A', '6Y', '6A', 'VCC']
    }
  };

  const LOGIC_OPS = {
    and: b => b.every(Boolean),
    nand: b => !b.every(Boolean),
    or: b => b.some(Boolean),
    nor: b => !b.some(Boolean),
    xor: b => b.reduce((a, x) => a !== x, false),
    xnor: b => !b.reduce((a, x) => a !== x, false),
    not: b => !b[0]
  };

  /** Input switching thresholds for a family at a given supply voltage. */
  function logicThresholds(family, vcc) {
    const f = LOGIC_FAMILIES[family] || LOGIC_FAMILIES['74HC'];
    return {
      vil: f.vil !== undefined ? f.vil : vcc * f.vilFrac,
      vih: f.vih !== undefined ? f.vih : vcc * f.vihFrac,
      rout: f.rout,
      vdrop: f.vdrop
    };
  }

  const isLogicIC = type => Object.prototype.hasOwnProperty.call(LOGIC_ICS, type);

  // ------------------------------------------------------------------ thermal
  const PKG_RATING = {
    '1/8 W axial': 0.125, '1/4 W axial': 0.25, '1/2 W axial': 0.5,
    '1 W axial': 1, '5 W wirewound': 5, '0805 SMD': 0.125
  };

  /** Rated continuous dissipation in watts. 0 means "not power-rated" — those
   *  parts are judged on a current limit instead (see heatFraction). */
  function ratedPower(type, props = {}) {
    switch (type) {
      case 'resistor': return PKG_RATING[props.pkg] || 0.25;
      case 'pot': return 0.25;
      case 'diode': return 0.5;
      case 'bjt': return 0.5;                       // 2N3904-class small signal
      case 'lamp': return Math.max(1e-3, +props.pnom || 5);
      case 'buzzer': return 0.5;
      case 'motor': return 5;
      case 'capacitor': return 0.25;                // ESR heating
      case 'inductor': return 0.5;                  // DCR heating
      default: return 0;
    }
  }

  /**
   * How hard a part is being pushed thermally: 1.0 means "exactly at its
   * rating". Parts limited by current (wire ampacity, fuse rating, LED forward
   * current) are judged on current; everything else on dissipation.
   * @param {string} type   component type, or 'wire'
   * @param {object} props
   * @param {{power:number, current:number}} st  live measurement
   */
  function heatFraction(type, props = {}, st = {}) {
    const i = Math.abs(st.current || 0);
    switch (type) {
      case 'wire': {
        const g = AWG[props.gauge];
        return g ? i / g.chassis : 0;
      }
      case 'fuse': return i / Math.max(1e-9, +props.rating || 1);
      case 'led': return i / Math.max(1e-9, +props.imax || 0.02);
      default: {
        const rated = ratedPower(type, props);
        return rated ? Math.abs(st.power || 0) / rated : 0;
      }
    }
  }

  /** Rough temperature rise above ambient, °C. A part at its rating sits about
   *  100 °C hot in still air, which is the usual datasheet derating basis. */
  function tempRise(frac) { return Util.clamp(frac, 0, 4) * 100; }

  // ------------------------------------------------------------- catalogue
  // pins are grid-unit offsets from the component origin.
  const H2 = [[-1, 0], [1, 0]];

  const V = (key, label, unit, def, hint) =>
    ({ key, label, type: 'value', unit, def, hint });
  const SEL = (key, label, options, def) => ({ key, label, type: 'select', options, def });
  const NUM = (key, label, unit, def, min, max, step) =>
    ({ key, label, type: 'number', unit, def, min, max, step });
  const BOOL = (key, label, def) => ({ key, label, type: 'bool', def });

  const CATALOG = {
    // -------- sources
    battery: {
      name: 'Battery', cat: 'Sources', pins: H2, symbol: 'battery',
      props: [
        SEL('cell', 'Cell', Object.keys(BATTERY_TYPES), 'AA alkaline'),
        NUM('cells', 'Cells in series', '', 1, 1, 12, 1),
        V('v', 'Voltage', 'V', 1.5),
        V('r', 'Internal resistance', 'Ω', 0.15)
      ]
    },
    vsource: {
      name: 'DC Supply', cat: 'Sources', pins: H2, symbol: 'vsource',
      props: [V('v', 'Voltage', 'V', 5), V('r', 'Output impedance', 'Ω', 0.001)]
    },
    vac: {
      name: 'AC / Function Gen', cat: 'Sources', pins: H2, symbol: 'vac',
      props: [
        SEL('wave', 'Waveform', ['sine', 'square', 'triangle', 'sawtooth', 'pulse'], 'sine'),
        V('amp', 'Amplitude', 'V', 5),
        V('freq', 'Frequency', 'Hz', 1000),
        V('offset', 'DC offset', 'V', 0),
        NUM('duty', 'Duty cycle', '%', 50, 1, 99, 1),
        NUM('phase', 'Phase', '°', 0, 0, 360, 1),
        V('r', 'Output impedance', 'Ω', 50)
      ]
    },
    isource: {
      name: 'Current Source', cat: 'Sources', pins: H2, symbol: 'isource',
      props: [V('i', 'Current', 'A', 0.001)]
    },
    ground: {
      name: 'Ground', cat: 'Sources', pins: [[0, 0]], symbol: 'ground', props: []
    },

    // -------- passives
    resistor: {
      name: 'Resistor', cat: 'Passives', pins: H2, symbol: 'resistor',
      props: [
        V('r', 'Resistance', 'Ω', 1000),
        SEL('tol', 'Tolerance', ['0.1', '0.25', '0.5', '1', '2', '5', '10'], '5'),
        SEL('pkg', 'Package', ['1/4 W axial', '1/8 W axial', '1/2 W axial', '1 W axial', '5 W wirewound', '0805 SMD'], '1/4 W axial'),
        NUM('temp', 'Temperature', '°C', 20, -55, 200, 1)
      ]
    },
    capacitor: {
      name: 'Capacitor', cat: 'Passives', pins: H2, symbol: 'capacitor',
      props: [
        V('c', 'Capacitance', 'F', 1e-6),
        SEL('kind', 'Type', Object.keys(CAP_TYPES), 'ceramic'),
        V('esr', 'ESR', 'Ω', 0.02),
        V('vmax', 'Voltage rating', 'V', 25),
        V('v0', 'Initial charge', 'V', 0)
      ]
    },
    inductor: {
      name: 'Inductor', cat: 'Passives', pins: H2, symbol: 'inductor',
      props: [
        V('l', 'Inductance', 'H', 1e-3),
        V('dcr', 'DC resistance', 'Ω', 0.5),
        V('imax', 'Saturation current', 'A', 1),
        V('i0', 'Initial current', 'A', 0)
      ]
    },
    pot: {
      name: 'Potentiometer', cat: 'Passives', pins: [[-1, 0], [1, 0], [0, -1]], symbol: 'pot',
      props: [
        V('r', 'Total resistance', 'Ω', 10000),
        NUM('pos', 'Wiper position', '%', 50, 0, 100, 1),
        SEL('taper', 'Taper', ['linear', 'logarithmic'], 'linear')
      ]
    },

    // -------- clocks
    crystal: {
      name: 'Quartz Crystal', cat: 'Clocks', pins: H2, symbol: 'crystal',
      props: [
        SEL('cut', 'Part', Object.keys(CRYSTAL_TYPES), '32.768 kHz watch'),
        V('freq', 'Series resonance', 'Hz', 32768),
        V('rm', 'ESR (Rm)', 'Ω', 30000),
        V('cm', 'Motional C (Cm)', 'F', 3e-15),
        V('c0', 'Shunt C (C0)', 'F', 1.4e-12),
        V('cload', 'Load capacitance', 'F', 12.5e-12),
        BOOL('kick', 'Seed startup energy', true)
      ]
    },
    xo: {
      // VCC top, GND bottom, EN left, OUT right — the clearest schematic
      // arrangement for a 4-pin oscillator can.
      name: 'Crystal Oscillator (XO)', cat: 'Clocks',
      pins: [[0, -2], [0, 2], [-2, 0], [2, 0]], symbol: 'xo',
      props: [
        V('freq', 'Frequency', 'Hz', 1000),
        SEL('family', 'Output levels', ['74HC', '74LS', 'CD4000'], '74HC'),
        NUM('duty', 'Duty cycle', '%', 50, 1, 99, 1)
      ]
    },

    // -------- wiring
    wire: {
      name: 'Wire', cat: 'Wiring', pins: [], symbol: 'wire',
      props: [
        SEL('gauge', 'Gauge (AWG)', AWG_ORDER, '22'),
        SEL('color', 'Insulation', Object.keys(WIRE_COLORS), 'red'),
        V('len', 'Run length', 'm', 0.1),
        SEL('material', 'Conductor', ['copper', 'aluminium', 'silver'], 'copper'),
        NUM('temp', 'Temperature', '°C', 20, -40, 200, 1)
      ]
    },
    fuse: {
      name: 'Fuse', cat: 'Wiring', pins: H2, symbol: 'fuse',
      props: [V('rating', 'Rating', 'A', 1), V('r', 'Cold resistance', 'Ω', 0.05),
      SEL('speed', 'Speed', ['fast-blow', 'slow-blow'], 'fast-blow')]
    },

    // -------- switches
    switch: {
      name: 'Switch (SPST)', cat: 'Switches', pins: H2, symbol: 'switch',
      props: [BOOL('closed', 'Closed', false), V('ron', 'On resistance', 'Ω', 0.02)]
    },
    button: {
      name: 'Push Button', cat: 'Switches', pins: H2, symbol: 'button',
      props: [BOOL('normallyClosed', 'Normally closed', false), V('ron', 'On resistance', 'Ω', 0.05)]
    },

    // -------- semiconductors
    diode: {
      name: 'Diode', cat: 'Semiconductors', pins: H2, symbol: 'diode',
      props: [SEL('model', 'Part', Object.keys(DIODE_MODELS), '1N4148')]
    },
    led: {
      name: 'LED', cat: 'Semiconductors', pins: H2, symbol: 'led',
      props: [
        SEL('color', 'Colour', Object.keys(LED_SPECS), 'red'),
        V('imax', 'Max forward current', 'A', 0.02),
        NUM('size', 'Package', 'mm', 5, 3, 10, 2)
      ]
    },
    bjt: {
      name: 'Transistor (BJT)', cat: 'Semiconductors', pins: [[-1, 0], [1, -1], [1, 1]], symbol: 'bjt',
      props: [SEL('model', 'Part', Object.keys(BJT_MODELS), '2N3904')]
    },

    // -------- output / meters
    lamp: {
      name: 'Incandescent Lamp', cat: 'Output', pins: H2, symbol: 'lamp',
      props: [V('vnom', 'Rated voltage', 'V', 12), V('pnom', 'Rated power', 'W', 5)]
    },
    buzzer: {
      name: 'Buzzer', cat: 'Output', pins: H2, symbol: 'buzzer',
      props: [V('r', 'Coil resistance', 'Ω', 40), V('vmin', 'Turn-on voltage', 'V', 3)]
    },
    motor: {
      name: 'DC Motor', cat: 'Output', pins: H2, symbol: 'motor',
      props: [V('r', 'Winding resistance', 'Ω', 8), V('l', 'Winding inductance', 'H', 2e-3),
      V('kv', 'Speed constant', 'rpm/V', 1200)]
    },
    voltmeter: {
      name: 'Voltmeter', cat: 'Meters', pins: H2, symbol: 'voltmeter',
      props: [V('rin', 'Input impedance', 'Ω', 1e7)]
    },
    ammeter: {
      name: 'Ammeter', cat: 'Meters', pins: H2, symbol: 'ammeter', props: []
    },
    probe: {
      name: 'Scope Probe', cat: 'Meters', pins: [[0, 0]], symbol: 'probe',
      props: [SEL('trace', 'Trace colour', ['amber', 'cyan', 'magenta', 'green', 'white'], 'amber')]
    },
    label: {
      name: 'Text Note', cat: 'Meters', pins: [], symbol: 'label',
      props: [{ key: 'text', label: 'Text', type: 'text', def: 'note' },
      NUM('size', 'Size', 'px', 13, 9, 40, 1)]
    }
  };

  // Logic chips all share a shape and a property set, so build their catalogue
  // entries from the pinout table rather than repeating them by hand.
  for (const [key, spec] of Object.entries(LOGIC_ICS)) {
    CATALOG[key] = {
      name: spec.name, cat: 'Logic', pins: DIP14, symbol: 'ic', ic: key,
      props: [
        SEL('family', 'Logic family', Object.keys(LOGIC_FAMILIES), '74HC'),
        BOOL('showPins', 'Show pin numbers', true)
      ]
    };
  }

  /** Default property bag for a type. */
  function defaults(type) {
    const def = CATALOG[type];
    const o = {};
    if (!def) return o;
    for (const p of def.props) o[p.key] = p.def;
    return o;
  }

  /** Pin positions in grid units after rotation (0..3, 90° CW) and flip. */
  function pinOffsets(type, rot, flip) {
    const def = CATALOG[type];
    if (!def) return [];
    return def.pins.map(([x, y]) => {
      let px = flip ? -x : x, py = y;
      for (let i = 0; i < (rot & 3); i++) { const t = px; px = -py; py = t; }
      return [px, py];
    });
  }

  const PIN_NAMES = {
    bjt: ['B', 'C', 'E'],
    pot: ['1', '2', 'W'],
    diode: ['A', 'K'], led: ['A', 'K'],
    capacitor: ['+', '−'], battery: ['+', '−'], vsource: ['+', '−'],
    xo: ['VCC', 'GND', 'EN', 'OUT']
  };
  for (const [key, spec] of Object.entries(LOGIC_ICS)) PIN_NAMES[key] = spec.labels;

  return {
    CATALOG, AWG, AWG_ORDER, WIRE_COLORS, BAND_DIGITS, TOLERANCE_BANDS,
    LED_SPECS, DIODE_MODELS, BJT_MODELS, BATTERY_TYPES, CAP_TYPES, E24, VT,
    PKG_RATING, ratedPower, heatFraction, tempRise,
    LOGIC_ICS, LOGIC_FAMILIES, LOGIC_OPS, DIP14, logicThresholds, isLogicIC,
    CRYSTAL_TYPES, motionalL, seriesResonance, parallelResonance, crystalQ,
    wireResistance, resistorBands, snapE24, defaults, pinOffsets, isFromVf, PIN_NAMES
  };
})();
