'use strict';
/* Modified Nodal Analysis engine.
   - Linear elements stamped directly.
   - Reactive elements use trapezoidal companion models (with ESR / DCR folded in).
   - Nonlinear elements (diodes, LEDs, BJTs) solved by damped Newton-Raphson
     with SPICE-style pn-junction voltage limiting and gmin.                     */

const Engine = (() => {

  const VT = Parts.VT;
  const GMIN = 1e-12;
  // Every node leaks to ground through 1 TΩ. Without it a section with no DC
  // path to ground gives an all-zero matrix row, the factorisation reports
  // singular, and the whole circuit collapses to 0 V — so dropping an
  // unconnected part on the sheet would stop the entire simulation.
  const GSHUNT = 1e-12;
  const ABSTOL = 1e-9;
  const RELTOL = 1e-4;
  const VNTOL = 1e-6;
  const MAX_ITER = 120;

  const GOFF = 1e-9;                    // 1 GΩ — a logic output switch that is off

  const key = (x, y) => x + ',' + y;

  /** Point a gate's totem-pole output at VCC ('hi'), GND ('lo') or neither. */
  function setDrive(e, mode) {
    const on = 1 / e.rout;
    e.g = mode === 'hi' ? on : GOFF; e.r = 1 / e.g;
    e.pair.g = mode === 'lo' ? on : GOFF; e.pair.r = 1 / e.pair.g;
    e.drive = mode;
  }

  // ------------------------------------------------------------- union-find
  function makeUF() {
    const parent = new Map();
    function find(a) {
      if (!parent.has(a)) { parent.set(a, a); return a; }
      let r = a;
      while (parent.get(r) !== r) r = parent.get(r);
      while (parent.get(a) !== r) { const n = parent.get(a); parent.set(a, r); a = n; }
      return r;
    }
    function union(a, b) { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); }
    return { find, union, parent };
  }

  // ============================================================== NETLIST ===
  /**
   * Turn the schematic into a netlist.
   * @param {{comps:Array, wires:Array}} doc
   * @param {{idealWires:boolean}} opts
   */
  function build(doc, opts = {}) {
    const idealWires = !!opts.idealWires;
    const uf = makeUF();
    const pointSet = new Set();

    // 1. every component pin becomes a point
    const compPins = new Map();                 // comp.id -> [pointKey,...]
    for (const c of doc.comps) {
      const offs = Parts.pinOffsets(c.type, c.rot, c.flip);
      const keys = offs.map(([dx, dy]) => {
        const k = key(c.x + dx, c.y + dy);
        pointSet.add(k); uf.find(k);
        return k;
      });
      compPins.set(c.id, keys);
    }
    for (const w of doc.wires) {
      pointSet.add(key(w.x1, w.y1)); uf.find(key(w.x1, w.y1));
      pointSet.add(key(w.x2, w.y2)); uf.find(key(w.x2, w.y2));
    }

    // 2. split each wire at every point that lands on it, so T-junctions and
    //    mid-run taps get their own node (and their share of the resistance)
    const wireSegs = [];
    const allPts = [...pointSet].map(k => { const [x, y] = k.split(',').map(Number); return { k, x, y }; });

    for (const w of doc.wires) {
      const dx = w.x2 - w.x1, dy = w.y2 - w.y1;
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) continue;
      const on = [];
      for (const p of allPts) {
        const t = ((p.x - w.x1) * dx + (p.y - w.y1) * dy) / len2;
        if (t < -1e-9 || t > 1 + 1e-9) continue;
        // perpendicular distance must be zero (grid-aligned geometry)
        const px = w.x1 + dx * t, py = w.y1 + dy * t;
        if (Math.abs(px - p.x) > 1e-6 || Math.abs(py - p.y) > 1e-6) continue;
        on.push({ t: Math.min(1, Math.max(0, t)), k: p.k });
      }
      on.sort((a, b) => a.t - b.t);
      const uniq = [];
      for (const o of on) if (!uniq.length || o.k !== uniq[uniq.length - 1].k) uniq.push(o);
      for (let i = 0; i + 1 < uniq.length; i++) {
        const a = uniq[i], b = uniq[i + 1];
        if (a.k === b.k) continue;
        if (idealWires) { uf.union(a.k, b.k); continue; }
        const frac = Math.max(1e-4, b.t - a.t);
        wireSegs.push({ wire: w, a: a.k, b: b.k, frac });
      }
    }

    // 3. number the nodes; ground first
    const rootIndex = new Map();
    let nodeCount = 0;
    const nodeOfKey = new Map();

    const groundRoots = new Set();
    for (const c of doc.comps) {
      if (c.type !== 'ground') continue;
      groundRoots.add(uf.find(compPins.get(c.id)[0]));
    }
    // merge all ground symbols into node 0
    let gRoot = null;
    for (const r of groundRoots) { if (gRoot === null) gRoot = r; else uf.union(r, gRoot); }
    if (gRoot !== null) { rootIndex.set(uf.find(gRoot), 0); nodeCount = 1; }

    const nodeNumber = (k) => {
      const r = uf.find(k);
      let n = rootIndex.get(r);
      if (n === undefined) { n = nodeCount++; rootIndex.set(r, n); }
      return n;
    };
    if (gRoot === null) nodeCount = 0;

    for (const k of pointSet) nodeOfKey.set(k, nodeNumber(k));

    const elements = [];
    let extra = 0;                                  // internal nodes
    let vsCount = 0;
    const newInternal = () => nodeCount + (extra++);
    const newVS = () => vsCount++;

    // ---- wires
    for (const s of wireSegs) {
      const p = s.wire.props;
      const R = Math.max(1e-7, Parts.wireResistance(p.gauge, (+p.len || 0.1) * s.frac, +p.temp || 20, p.material));
      const [ax, ay] = s.a.split(',').map(Number);
      const [bx, by] = s.b.split(',').map(Number);
      elements.push({
        kind: 'R', id: s.wire.id, sub: true, n: [nodeOfKey.get(s.a), nodeOfKey.get(s.b)],
        g: 1 / R, r: R, ampacity: Parts.AWG[p.gauge] ? Parts.AWG[p.gauge].chassis : 5,
        // geometry so current can be drawn per segment: after a mid-run tap the
        // two halves of one wire carry different currents
        seg: [ax, ay, bx, by]
      });
    }

    // ---- components
    for (const c of doc.comps) {
      const P = c.props;
      const pins = (compPins.get(c.id) || []).map(k => nodeOfKey.get(k));
      const E = (o) => { o.id = c.id; o.comp = c; elements.push(o); return o; };

      switch (c.type) {
        case 'ground': break;
        case 'label': break;

        case 'resistor': {
          let r = Math.max(1e-9, +P.r || 0);
          // metal-film tempco ≈ 50 ppm/°C; carbon composition much worse
          const tc = P.pkg && P.pkg.includes('SMD') ? 100e-6 : 50e-6;
          r *= (1 + tc * ((+P.temp || 20) - 20));
          E({ kind: 'R', n: pins, g: 1 / r, r });
          break;
        }

        case 'capacitor': {
          const C = Math.max(1e-15, +P.c || 1e-12);
          const kind = Parts.CAP_TYPES[P.kind] || Parts.CAP_TYPES.ceramic;
          const esr = P.esr !== undefined ? Math.max(0, +P.esr) : kind.esr;
          // carry live charge across netlist rebuilds so editing doesn't reset it
          const vc0 = c.vc !== undefined ? c.vc : (+P.v0 || 0);
          E({ kind: 'C', n: pins, C, esr, leak: kind.leak, vc: vc0, i: 0 });
          break;
        }

        case 'inductor': {
          const L = Math.max(1e-12, +P.l || 1e-6);
          const i0 = c.iL !== undefined ? c.iL : (+P.i0 || 0);
          E({ kind: 'L', n: pins, L, dcr: Math.max(1e-6, +P.dcr || 0.001), i: i0, vl: 0 });
          break;
        }

        case 'pot': {
          const total = Math.max(1, +P.r || 1000);
          let f = Util.clamp((+P.pos || 0) / 100, 0, 1);
          if (P.taper === 'logarithmic') f = Math.pow(f, 2.5);
          const r1 = Math.max(0.05, total * f);
          const r2 = Math.max(0.05, total * (1 - f));
          E({ kind: 'R', n: [pins[0], pins[2]], g: 1 / r1, r: r1, part: 'a' });
          E({ kind: 'R', n: [pins[2], pins[1]], g: 1 / r2, r: r2, part: 'b' });
          break;
        }

        case 'battery': {
          const cell = Parts.BATTERY_TYPES[P.cell];
          const v = P.v !== undefined ? +P.v : (cell ? cell.v : 1.5);
          const rInt = Math.max(1e-6, P.r !== undefined ? +P.r : (cell ? cell.r : 0.1));
          const n = +P.cells || 1;
          const mid = newInternal();
          E({ kind: 'R', n: [pins[0], mid], g: 1 / (rInt * n), r: rInt * n, part: 'esr' });
          E({ kind: 'V', n: [mid, pins[1]], vs: newVS(), dc: v * n });
          break;
        }

        case 'vsource': {
          const rOut = Math.max(1e-6, +P.r || 1e-3);
          const mid = newInternal();
          E({ kind: 'R', n: [pins[0], mid], g: 1 / rOut, r: rOut, part: 'esr' });
          E({ kind: 'V', n: [mid, pins[1]], vs: newVS(), dc: +P.v || 0 });
          break;
        }

        case 'vac': {
          const rOut = Math.max(1e-6, +P.r || 50);
          const mid = newInternal();
          E({ kind: 'R', n: [pins[0], mid], g: 1 / rOut, r: rOut, part: 'esr' });
          E({
            kind: 'V', n: [mid, pins[1]], vs: newVS(), dc: 0,
            wave: P.wave || 'sine', amp: +P.amp || 0, freq: Math.max(1e-6, +P.freq || 1),
            offset: +P.offset || 0, duty: Util.clamp((+P.duty || 50) / 100, 0.01, 0.99),
            phase: ((+P.phase || 0) * Math.PI) / 180
          });
          break;
        }

        case 'isource':
          E({ kind: 'I', n: pins, dc: +P.i || 0 });
          break;

        case 'switch': case 'button': {
          const closed = c.type === 'switch'
            ? !!P.closed
            : (P.normallyClosed ? !c.pressed : !!c.pressed);
          const r = closed ? Math.max(1e-4, +P.ron || 0.02) : 1e9;
          E({ kind: 'R', n: pins, g: 1 / r, r, isSwitch: true, closed });
          break;
        }

        case 'fuse': {
          const r = c.blown ? 1e9 : Math.max(1e-4, +P.r || 0.05);
          E({ kind: 'R', n: pins, g: 1 / r, r, fuse: true, rating: +P.rating || 1, speed: P.speed });
          break;
        }

        case 'diode': {
          const m = Parts.DIODE_MODELS[P.model] || Parts.DIODE_MODELS['1N4148'];
          const mid = m.rs > 1e-4 ? newInternal() : pins[0];
          if (mid !== pins[0]) E({ kind: 'R', n: [pins[0], mid], g: 1 / m.rs, r: m.rs, part: 'rs' });
          E({ kind: 'D', n: [mid, pins[1]], is: m.is, nEm: m.n, bv: m.bv, ibv: m.ibv, vd: 0.6 });
          break;
        }

        case 'led': {
          const s = Parts.LED_SPECS[P.color] || Parts.LED_SPECS.red;
          const mid = newInternal();
          E({ kind: 'R', n: [pins[0], mid], g: 1 / s.rs, r: s.rs, part: 'rs' });
          E({ kind: 'D', n: [mid, pins[1]], is: s.is, nEm: s.n, bv: 5, ibv: 1e-4, vd: s.vf, led: true });
          break;
        }

        case 'bjt': {
          const m = Parts.BJT_MODELS[P.model] || Parts.BJT_MODELS['2N3904'];
          E({
            kind: 'Q', n: pins, is: m.is, bf: m.bf, br: m.br, vaf: m.vaf,
            sign: m.type === 'pnp' ? -1 : 1, vbe: 0.6, vbc: -0.5
          });
          break;
        }

        case 'lamp': {
          const vn = Math.max(0.1, +P.vnom || 12), pn = Math.max(1e-3, +P.pnom || 5);
          const rHot = (vn * vn) / pn;
          // tungsten cold resistance is roughly 1/12 of hot; track it thermally
          if (c.rLamp === undefined) c.rLamp = rHot / 12;
          E({ kind: 'R', n: pins, g: 1 / c.rLamp, r: c.rLamp, lamp: true, rHot, rCold: rHot / 12, pnom: pn });
          break;
        }

        case 'buzzer':
          E({ kind: 'R', n: pins, g: 1 / Math.max(1, +P.r || 40), r: +P.r || 40, buzzer: true, vmin: +P.vmin || 3 });
          break;

        case 'motor': {
          const r = Math.max(0.01, +P.r || 8);
          const mid = newInternal();
          E({ kind: 'R', n: [pins[0], mid], g: 1 / r, r, part: 'winding' });
          E({ kind: 'L', n: [mid, pins[1]], L: Math.max(1e-9, +P.l || 2e-3), dcr: 1e-3, i: 0, vl: 0, motor: true });
          break;
        }

        case 'voltmeter': {
          const r = Math.max(1000, +P.rin || 1e7);
          E({ kind: 'R', n: pins, g: 1 / r, r, meter: 'v' });
          break;
        }

        case 'ammeter':
          E({ kind: 'V', n: pins, vs: newVS(), dc: 0, meter: 'a' });
          break;

        case 'probe':
          E({ kind: 'PROBE', n: pins });
          break;

        case 'crystal': {
          // Butterworth-Van Dyke: motional arm (Lm-Cm-Rm) across C0.
          // Rm rides along as the inductor's series resistance, which saves an
          // element and a node without changing the network.
          const cut = Parts.CRYSTAL_TYPES[P.cut];
          const freq = Math.max(1, +P.freq || (cut ? cut.freq : 32768));
          const cm = Math.max(1e-18, +P.cm || (cut ? cut.cm : 3e-15));
          const rm = Math.max(1e-3, +P.rm || (cut ? cut.rm : 100));
          const c0 = Math.max(1e-15, +P.c0 || (cut ? cut.c0 : 2e-12));
          const lm = Parts.motionalL(freq, cm);
          // A real crystal starts from thermal noise; a deterministic solver
          // needs a nudge or the oscillator sits at DC forever. The seed goes on
          // the motional capacitor rather than the inductor because the DC
          // operating point resolves an inductor to vd/dcr and would wipe an
          // initial current, while capacitor voltage survives it.
          const i0 = c.iL !== undefined ? c.iL : 0;
          const vc0 = c.vc !== undefined ? c.vc : (P.kick === false ? 0 : 1e-3);
          const mid = newInternal();
          E({ kind: 'L', n: [pins[0], mid], L: lm, dcr: rm, i: i0, vl: 0, xtal: true });
          E({ kind: 'C', n: [mid, pins[1]], C: cm, esr: 0, leak: 1e14, vc: vc0, i: 0 });
          E({ kind: 'C', n: pins, C: c0, esr: 0, leak: 1e14, vc: 0, i: 0, noState: true });
          break;
        }

        case 'xo': {
          // Same totem-pole output as a logic gate, so the clock really sources
          // its load current from the VCC pin and can drive logic properly.
          const family = P.family || '74HC';
          const fam = Parts.logicThresholds(family, 5);
          const [vccPin, gndPin, enPin, outPin] = pins;
          let hiNode = vccPin;
          if (fam.vdrop > 0.1) {
            const mid = newInternal();
            E({ kind: 'V', n: [vccPin, mid], vs: newVS(), dc: fam.vdrop });
            hiNode = mid;
          }
          const up = E({ kind: 'R', n: [hiNode, outPin], g: GOFF, r: 1 / GOFF, part: 'pullup' });
          const dn = E({ kind: 'R', n: [outPin, gndPin], g: 1 / fam.rout, r: fam.rout, part: 'pulldown' });
          // real oscillator cans pull EN up internally, so leaving it
          // unconnected means "running" rather than "disabled"
          E({ kind: 'R', n: [enPin, vccPin], g: 1 / 100e3, r: 100e3, part: 'enpull' });
          up.clock = {
            freq: Math.max(1e-6, +P.freq || 1000), family,
            duty: Util.clamp((+P.duty || 50) / 100, 0.01, 0.99),
            vcc: vccPin, gnd: gndPin, en: enPin
          };
          up.pair = dn; up.rout = fam.rout;
          up.state = false; up.drive = 'lo'; up.enState = true;
          break;
        }

        default: {
          if (!Parts.isLogicIC(c.type)) break;
          // Each gate is a voltage source referred to the chip's own GND pin,
          // behind the family's output impedance. The source value is refreshed
          // from the previous solve (see updateLogic) rather than inside the
          // Newton loop, which keeps every solve linear — the cost is one
          // timestep of propagation delay per gate, which is realistic anyway.
          const spec = Parts.LOGIC_ICS[c.type];
          const family = P.family || '74HC';
          const fam = Parts.logicThresholds(family, 5);
          const vccPin = pins[spec.vcc], gndPin = pins[spec.gnd];
          spec.gates.forEach((gate, gi) => {
            // Totem-pole output: one switch to VCC, one to GND, only ever one
            // of them conducting. Modelling it this way (rather than as an
            // ideal source) means the load current is really drawn through the
            // chip's VCC pin, so supply readings and fan-out behave properly.
            let hiNode = vccPin;
            if (fam.vdrop > 0.1) {
              // TTL's high side sits a fixed drop below the rail; CMOS doesn't
              // need the extra node, so only pay for it where it is real.
              const mid = newInternal();
              E({ kind: 'V', n: [vccPin, mid], vs: newVS(), dc: fam.vdrop });
              hiNode = mid;
            }
            const up = E({
              kind: 'R', n: [hiNode, pins[gate.out]],
              g: GOFF, r: 1 / GOFF, part: 'pullup', gate: gi
            });
            const dn = E({
              kind: 'R', n: [pins[gate.out], gndPin],
              g: 1 / fam.rout, r: fam.rout, part: 'pulldown', gate: gi
            });
            // state/topology start out consistent: driving low
            up.logic = {
              op: spec.op, family,
              ins: gate.ins.map(i => pins[i]), vcc: vccPin, gnd: gndPin
            };
            up.pair = dn; up.rout = fam.rout;
            up.state = false; up.drive = 'lo'; up.inState = [];
          });
          break;
        }
      }
    }

    const total = nodeCount + extra;
    return {
      elements, nodeCount: total, groundNodes: total > 0 ? 1 : 0,
      vsCount, size: Math.max(0, total - 1) + vsCount,
      nodeOfKey, hasGround: gRoot !== null,
      compPins
    };
  }

  // ============================================================ SIMULATOR ===
  class Sim {
    constructor(netlist) {
      this.net = netlist;
      this.n = Math.max(0, netlist.nodeCount - 1);      // unknown node voltages
      this.m = netlist.vsCount;
      this.size = this.n + this.m;
      this.A = Util.zeros2(this.size || 1);
      this.b = new Float64Array(this.size || 1);
      this.x = new Float64Array(this.size || 1);
      this.xPrev = new Float64Array(this.size || 1);
      this.pivot = new Int32Array(this.size || 1);
      this.v = new Float64Array(netlist.nodeCount || 1); // node voltages incl. gnd
      this.t = 0;
      this.iterations = 0;
      this.converged = true;
      this.singular = false;
      this.currents = new Map();
      this.stats = { steps: 0, avgIter: 0 };
    }

    // index into A/b for node k (node 0 is ground and is eliminated)
    ni(k) { return k - 1; }

    stampG(a, b, g) {
      const A = this.A, ia = this.ni(a), ib = this.ni(b);
      if (ia >= 0) A[ia][ia] += g;
      if (ib >= 0) A[ib][ib] += g;
      if (ia >= 0 && ib >= 0) { A[ia][ib] -= g; A[ib][ia] -= g; }
    }
    /** element current a->b modelled as i = g*(va-vb) + ieq */
    stampCur(a, b, g, ieq) {
      this.stampG(a, b, g);
      const ia = this.ni(a), ib = this.ni(b);
      if (ia >= 0) this.b[ia] -= ieq;
      if (ib >= 0) this.b[ib] += ieq;
    }
    /** current out of node p into node q equal to gm*(vc - vd) */
    stampVCCS(p, q, cN, dN, gm) {
      const A = this.A, ip = this.ni(p), iq = this.ni(q), ic = this.ni(cN), id = this.ni(dN);
      if (ip >= 0 && ic >= 0) A[ip][ic] += gm;
      if (ip >= 0 && id >= 0) A[ip][id] -= gm;
      if (iq >= 0 && ic >= 0) A[iq][ic] -= gm;
      if (iq >= 0 && id >= 0) A[iq][id] += gm;
    }
    stampV(a, b, k, value) {
      const A = this.A, row = this.n + k, ia = this.ni(a), ib = this.ni(b);
      if (ia >= 0) { A[row][ia] += 1; A[ia][row] += 1; }
      if (ib >= 0) { A[row][ib] -= 1; A[ib][row] -= 1; }
      this.b[row] += value;
    }
    stampI(a, b, value) {   // current source pushing `value` from a to b
      const ia = this.ni(a), ib = this.ni(b);
      if (ia >= 0) this.b[ia] -= value;
      if (ib >= 0) this.b[ib] += value;
    }

    nodeV(k) { return k === 0 ? 0 : (this.x[k - 1] || 0); }

    sourceValue(e, t) {
      if (e.wave === undefined) return e.dc;
      const ph = 2 * Math.PI * e.freq * t + e.phase;
      const frac = ((ph / (2 * Math.PI)) % 1 + 1) % 1;
      let s;
      switch (e.wave) {
        case 'square': s = frac < e.duty ? 1 : -1; break;
        case 'triangle': s = frac < 0.5 ? (4 * frac - 1) : (3 - 4 * frac); break;
        case 'sawtooth': s = 2 * frac - 1; break;
        case 'pulse': s = frac < e.duty ? 1 : 0; break;
        default: s = Math.sin(ph);
      }
      return e.offset + e.amp * s;
    }

    /** SPICE pn-junction limiting; keeps exp() from exploding between iterations.
     *  Sets `limited` so Newton is not allowed to declare convergence while the
     *  junction voltage is still being artificially held back. */
    limitPN(vnew, vold, vt, vcrit) {
      if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
        this.limited = true;
        if (vold > 0) {
          const arg = 1 + (vnew - vold) / vt;
          vnew = arg > 0 ? vold + vt * Math.log(arg) : vcrit;
        } else {
          vnew = vt * Math.log(Math.max(vnew / vt, 1e-12));
        }
      }
      return vnew;
    }

    /** As above, but also limits travel into the reverse-breakdown region by
     *  applying the same log-damping to (-v - BV). */
    limitJunction(vnew, vold, vt, vcrit, bv, ibv) {
      if (bv) {
        const nn = -vnew - bv, oo = -vold - bv;
        if (nn > -5 || oo > -5) {
          const vcb = VT * Math.log(VT / (Math.SQRT2 * Math.max(ibv || 1e-9, 1e-15)));
          return Math.max(-(this.limitPN(nn, oo, VT, vcb) + bv), -1e4);
        }
      }
      return Math.max(this.limitPN(vnew, vold, vt, vcrit), -1e4);
    }

    diodeStamp(e, gmin) {
      const vt = e.nEm * VT;
      const vcrit = vt * Math.log(vt / (Math.SQRT2 * e.is));
      let vd = this.nodeV(e.n[0]) - this.nodeV(e.n[1]);
      vd = this.limitJunction(vd, e.vd, vt, vcrit, e.bv, e.ibv);
      e.vd = vd;

      let i, g;
      if (vd >= -3 * vt) {
        const ex = Math.exp(Math.min(vd / vt, 80));
        i = e.is * (ex - 1);
        g = (e.is / vt) * ex;
      } else {
        // reverse: leakage plus soft breakdown
        i = -e.is;
        g = 0;
        if (e.bv && vd < -e.bv * 0.7) {
          const ex = Math.exp(Math.min((-e.bv - vd) / VT, 80));
          const ib = e.ibv * ex;
          i -= ib;
          g += (e.ibv / VT) * ex;
        }
      }
      i += gmin * vd;
      g += gmin;
      e.i = i;
      e.g = g;
      this.stampCur(e.n[0], e.n[1], g, i - g * vd);
    }

    bjtStamp(e, gmin) {
      const s = e.sign;
      const [B, C, Emt] = e.n;
      const vcritBE = VT * Math.log(VT / (Math.SQRT2 * e.is));
      let vbe = s * (this.nodeV(B) - this.nodeV(Emt));
      let vbc = s * (this.nodeV(B) - this.nodeV(C));
      vbe = this.limitPN(vbe, e.vbe, VT, vcritBE);
      vbc = this.limitPN(vbc, e.vbc, VT, vcritBE);
      e.vbe = vbe; e.vbc = vbc;

      const exbe = Math.exp(Util.clamp(vbe / VT, -80, 80));
      const exbc = Math.exp(Util.clamp(vbc / VT, -80, 80));

      // Early effect on the forward transport current
      const qb = 1 / Math.max(0.2, 1 - vbc / (e.vaf || 1e6));

      const ibe = (e.is / e.bf) * (exbe - 1) + gmin * vbe;
      const gbe = (e.is / (e.bf * VT)) * exbe + gmin;
      const ibc = (e.is / e.br) * (exbc - 1) + gmin * vbc;
      const gbc = (e.is / (e.br * VT)) * exbc + gmin;

      const it = e.is * qb * (exbe - exbc);
      const gm = (e.is * qb / VT) * exbe;
      const go = (e.is * qb / VT) * exbc;

      e.ib = s * (ibe + ibc);
      e.ic = s * (it - ibc);
      e.ie = -(e.ib + e.ic);
      e.vbeOut = s * vbe; e.vbcOut = s * vbc;
      e.vce = s * (vbe - vbc);
      e.beta = Math.abs(e.ib) > 1e-15 ? e.ic / e.ib : 0;

      // stamps are written in device-internal polarity then mapped back
      const Bn = B, Cn = C, En = Emt;
      // base-emitter junction
      this.stampG(Bn, En, gbe);
      const ibeEq = s * (ibe - gbe * vbe);
      { const i0 = this.ni(Bn), i1 = this.ni(En); if (i0 >= 0) this.b[i0] -= ibeEq; if (i1 >= 0) this.b[i1] += ibeEq; }
      // base-collector junction
      this.stampG(Bn, Cn, gbc);
      const ibcEq = s * (ibc - gbc * vbc);
      { const i0 = this.ni(Bn), i1 = this.ni(Cn); if (i0 >= 0) this.b[i0] -= ibcEq; if (i1 >= 0) this.b[i1] += ibcEq; }
      // transport current C -> E, controlled by vbe and vbc
      this.stampVCCS(Cn, En, Bn, En, gm);
      this.stampVCCS(Cn, En, Bn, Cn, -go);
      const itEq = s * (it - gm * vbe + go * vbc);
      { const i0 = this.ni(Cn), i1 = this.ni(En); if (i0 >= 0) this.b[i0] -= itEq; if (i1 >= 0) this.b[i1] += itEq; }
    }

    buildMatrix(dt, gmin) {
      const A = this.A, b = this.b, size = this.size;
      for (let i = 0; i < size; i++) { A[i].fill(0); b[i] = 0; }
      this.limited = false;

      // shunt every node to ground (see GSHUNT) — keeps floating sections solvable
      for (let i = 0; i < this.n; i++) A[i][i] += GSHUNT;

      for (const e of this.net.elements) {
        switch (e.kind) {
          case 'R':
            this.stampG(e.n[0], e.n[1], e.g);
            break;

          case 'C': {
            if (dt <= 0) {                                  // DC: open circuit
              this.stampG(e.n[0], e.n[1], 1 / e.leak);
              e.gEq = 0; e.ieqEq = 0;
              break;
            }
            const gc = 2 * e.C / dt;
            const ieqC = gc * e.vc + e.i;                   // trapezoidal history
            const gEq = 1 / (1 / gc + e.esr);
            const ieq = -gEq * ieqC / gc;
            e.gEq = gEq; e.ieqEq = ieq; e.gc = gc;
            this.stampCur(e.n[0], e.n[1], gEq, ieq);
            this.stampG(e.n[0], e.n[1], 1 / e.leak);
            break;
          }

          case 'L': {
            if (dt <= 0) {                                  // DC: short (DCR only)
              this.stampG(e.n[0], e.n[1], 1 / e.dcr);
              e.gEq = 1 / e.dcr; e.ieqEq = 0;
              break;
            }
            const gl = dt / (2 * e.L);
            const ieqL = e.i + gl * e.vl;
            const denom = 1 + gl * e.dcr;
            const gEq = gl / denom;
            const ieq = ieqL / denom;
            e.gEq = gEq; e.ieqEq = ieq; e.gl = gl;
            this.stampCur(e.n[0], e.n[1], gEq, ieq);
            break;
          }

          case 'V':
            this.stampV(e.n[0], e.n[1], e.vs, this.sourceValue(e, this.t));
            break;

          case 'I':
            this.stampI(e.n[0], e.n[1], e.dc);
            break;

          case 'D':
            this.diodeStamp(e, gmin);
            break;

          case 'Q':
            this.bjtStamp(e, gmin);
            break;
        }
      }
    }

    hasNonlinear() {
      if (this._nl === undefined)
        this._nl = this.net.elements.some(e => e.kind === 'D' || e.kind === 'Q');
      return this._nl;
    }

    solveOnce(dt, gmin) {
      const size = this.size;
      if (size === 0) { this.converged = true; return true; }
      const maxIter = this.hasNonlinear() ? MAX_ITER : 1;
      let it = 0, ok = false;

      for (; it < maxIter; it++) {
        this.xPrev.set(this.x);
        this.buildMatrix(dt, gmin);
        if (!Util.luFactor(this.A, size, this.pivot)) { this.singular = true; return false; }
        Util.luSolve(this.A, size, this.pivot, this.b, this.x);
        for (let i = 0; i < size; i++) if (!isFinite(this.x[i])) { this.singular = true; return false; }
        if (maxIter === 1) { ok = true; break; }

        // a junction that is still being voltage-limited is not a solution yet
        let done = !this.limited;
        for (let i = 0; done && i < this.n; i++) {
          const d = Math.abs(this.x[i] - this.xPrev[i]);
          if (d > VNTOL + RELTOL * Math.abs(this.x[i])) { done = false; break; }
        }
        if (done) {
          for (let i = this.n; i < size; i++) {
            const d = Math.abs(this.x[i] - this.xPrev[i]);
            if (d > ABSTOL + RELTOL * Math.abs(this.x[i])) { done = false; break; }
          }
        }
        if (done) { ok = true; it++; break; }
      }
      this.iterations = it;
      this.singular = false;
      return ok;
    }

    /** Solve, escalating gmin if Newton struggles (SPICE gmin stepping). */
    solve(dt) {
      if (this.solveOnce(dt, GMIN)) { this.converged = true; return true; }
      for (const g of [1e-9, 1e-6, 1e-4, 1e-2]) {
        if (this.solveOnce(dt, g)) {
          if (this.solveOnce(dt, GMIN)) { this.converged = true; return true; }
        }
      }
      this.converged = false;
      return false;
    }

    /**
     * Re-evaluate every logic gate from the node voltages of the last solve and
     * write the result into its output source. Inputs latch with hysteresis so
     * a signal drifting through the threshold band doesn't chatter.
     * @returns {boolean} true if any gate output changed state
     */
    updateLogic() {
      if (this._logic === undefined)
        this._logic = this.net.elements.filter(e => e.logic || e.clock);
      if (!this._logic.length) return false;

      const v = this.v;
      let changed = false;
      for (const e of this._logic) {
        if (e.clock) { if (this.updateClock(e)) changed = true; continue; }
        const L = e.logic;
        const vg = v[L.gnd] || 0;
        const vcc = (v[L.vcc] || 0) - vg;
        const was = e.drive;

        if (!(vcc > 0.5)) {                       // no supply: output goes high-Z
          setDrive(e, 'off');
          e.state = false;
        } else {
          const th = Parts.logicThresholds(L.family, vcc);
          const bits = [];
          for (let k = 0; k < L.ins.length; k++) {
            const vi = (v[L.ins[k]] || 0) - vg;
            let bit = e.inState[k] || false;
            if (vi > th.vih) bit = true;
            else if (vi < th.vil) bit = false;    // between the two: hold
            e.inState[k] = bit;
            bits.push(bit);
          }
          e.state = Parts.LOGIC_OPS[L.op](bits);
          setDrive(e, e.state ? 'hi' : 'lo');
        }
        if (e.drive !== was) changed = true;
      }
      return changed;
    }

    /**
     * Drive one oscillator can's output from the clock phase at the current
     * time. Returns true if its output changed.
     */
    updateClock(e) {
      const v = this.v, K = e.clock;
      const was = e.drive;
      const vg = v[K.gnd] || 0;
      const vcc = (v[K.vcc] || 0) - vg;

      if (!(vcc > 0.5)) {                        // unpowered
        setDrive(e, 'off');
        e.state = false;
      } else {
        const th = Parts.logicThresholds(K.family, vcc);
        const ven = (v[K.en] || 0) - vg;
        if (ven > th.vih) e.enState = true;
        else if (ven < th.vil) e.enState = false;   // held between thresholds
        if (!e.enState) {
          setDrive(e, 'off');                    // disabled: output tri-states
          e.state = false;
        } else {
          const frac = ((this.t * K.freq) % 1 + 1) % 1;
          e.state = frac < K.duty;
          setDrive(e, e.state ? 'hi' : 'lo');
        }
      }
      return e.drive !== was;
    }

    /** Advance one timestep. */
    step(dt) {
      this.updateLogic();
      const ok = this.solve(dt);
      if (!ok && this.singular) { this.x.fill(0); }
      this.t += dt;
      this.postStep(dt);
      this.stats.steps++;
      this.stats.avgIter = this.stats.avgIter * 0.95 + this.iterations * 0.05;
      return ok;
    }

    /** Recompute element states and per-element currents after a solve. */
    postStep(dt) {
      const v = this.v;
      v[0] = 0;
      for (let k = 1; k < this.net.nodeCount; k++) v[k] = this.x[k - 1] || 0;
      this.currents.clear();

      for (const e of this.net.elements) {
        const va = v[e.n[0]] ?? 0, vb = v[e.n[1]] ?? 0;
        const vd = va - vb;
        let i = 0;
        switch (e.kind) {
          case 'R':
            i = vd * e.g;
            if (e.lamp) {
              // simple thermal model: resistance chases the power-implied value
              const p = Math.abs(vd * i);
              const target = Util.clamp(
                e.rCold + (e.rHot - e.rCold) * Math.min(1, p / e.pnom), e.rCold, e.rHot);
              const tau = 0.15;
              const a = dt > 0 ? Math.min(1, dt / tau) : 1;
              e.comp.rLamp = (e.comp.rLamp || e.rCold) * (1 - a) + target * a;
              e.comp.lampPower = p;
            }
            if (e.fuse && !e.comp.blown) {
              const over = Math.abs(i) / e.rating;
              const rate = e.speed === 'slow-blow' ? 0.4 : 3;
              e.comp.fuseHeat = Math.max(0, (e.comp.fuseHeat || 0) + (over * over - 1) * dt * rate);
              if (e.comp.fuseHeat > 0.02) e.comp.blown = true;
            }
            break;

          case 'C': {
            if (dt <= 0) { i = vd / e.leak; break; }
            i = e.gEq * vd + e.ieqEq;
            const vcNew = vd - i * e.esr;
            e.i = i;
            e.vc = vcNew;
            // noState elements (a crystal's shunt C0) must not overwrite the
            // component's carried-over charge — that belongs to the motional cap
            if (!e.noState) {
              e.comp.vc = vcNew;
              e.comp.energy = 0.5 * e.C * vcNew * vcNew;
            }
            break;
          }

          case 'L': {
            if (dt <= 0) { i = vd / e.dcr; e.i = i; e.comp.iL = i; break; }
            i = e.gEq * vd + e.ieqEq;
            e.vl = vd - i * e.dcr;
            e.i = i;
            e.comp.iL = i;
            e.comp.energy = 0.5 * e.L * i * i;
            if (e.motor) {
              const backEmf = 0;   // (kept simple: torque/inertia not modelled)
              e.comp.rpm = Math.abs(vd) * (e.comp.props ? +e.comp.props.kv || 1200 : 1200) * 0.001;
            }
            break;
          }

          case 'V':
            i = this.x[this.n + e.vs] || 0;
            break;

          case 'I':
            i = e.dc;
            break;

          case 'D':
            i = e.i;
            e.comp.vd = vd;
            break;

          case 'Q':
            this.currents.set(e.id + ':ic', e.ic);
            this.currents.set(e.id + ':ib', e.ib);
            this.currents.set(e.id + ':ie', e.ie);
            i = e.ic;
            break;
        }
        e.current = i;
        const prev = this.currents.get(e.id);
        // for multi-element components report the dominant (series) current
        if (prev === undefined || Math.abs(i) > Math.abs(prev)) this.currents.set(e.id, i);
        if (e.sub) {
          const acc = this.currents.get('wire:' + e.id);
          if (acc === undefined || Math.abs(i) > Math.abs(acc)) this.currents.set('wire:' + e.id, i);
        }
      }
    }

    /** Best-effort DC operating point used when the sim is reset. */
    operatingPoint() {
      this.x.fill(0);
      let ok = this.solve(0);
      this.postStep(0);
      // Let logic levels propagate through chained gates before settling. Each
      // pass moves the signal forward by one gate; bail out as soon as nothing
      // changes, and cap it so a ring oscillator can't spin here forever.
      for (let pass = 0; pass < 12; pass++) {
        if (!this.updateLogic()) break;
        ok = this.solve(0);
        this.postStep(0);
      }
      return ok;
    }
  }

  return { build, Sim, VT, GMIN };
})();
