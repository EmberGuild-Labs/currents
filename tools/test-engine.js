'use strict';
/* Headless checks of the MNA engine against closed-form answers.
   Run with:  node tools/test-engine.js                                        */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..', 'app', 'js');
for (const f of ['util.js', 'parts.js', 'engine.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(APP, f), 'utf8'), { filename: f });
}

let pass = 0, fail = 0;
function ok(name, actual, expected, tol) {
  const good = Math.abs(actual - expected) <= tol;
  console.log(`${good ? '  ok  ' : ' FAIL '} ${name.padEnd(46)} got ${fmt(actual)}  want ${fmt(expected)} ±${fmt(tol)}`);
  good ? pass++ : fail++;
}
function fmt(v) { return (Math.abs(v) >= 1e-4 && Math.abs(v) < 1e6) ? v.toPrecision(6) : v.toExponential(4); }

const C = (type, x, y, rot = 0, props = {}) => ({
  id: type + '_' + (C.n = (C.n || 0) + 1), type, x, y, rot, flip: false,
  props: Object.assign(Parts.defaults(type), props)
});
const W = (x1, y1, x2, y2) => ({
  id: 'w' + (W.n = (W.n || 0) + 1), x1, y1, x2, y2,
  props: Object.assign(Parts.defaults('wire'), { len: 0.01, gauge: '12' })
});
const nodeV = (sim, net, x, y) => {
  const k = net.nodeOfKey.get(x + ',' + y);
  return k === undefined ? NaN : sim.v[k];
};
function run(doc, { ideal = true, steps = 0, dt = 1e-6 } = {}) {
  const net = Engine.build(doc, { idealWires: ideal });
  const sim = new Engine.Sim(net);
  sim.operatingPoint();
  for (let i = 0; i < steps; i++) sim.step(dt);
  return { net, sim };
}

console.log('\n── Reference data ─────────────────────────────────────────────────────');
ok('AWG 22 copper, 1 m @ 20 °C', Parts.wireResistance('22', 1, 20), 0.05296, 1e-5);
ok('AWG 12 copper, 30 m @ 20 °C', Parts.wireResistance('12', 30, 20), 0.15633, 1e-4);
ok('AWG 22 copper, 1 m @ 75 °C', Parts.wireResistance('22', 1, 75), 0.05296 * (1 + 0.00393 * 55), 1e-5);
ok('E24 snap of 4650 Ω', Parts.snapE24(4650), 4700, 1);
ok('LED red Is round-trips Vf @20 mA',
  Parts.LED_SPECS.red.n * Parts.VT * Math.log(0.02 / Parts.LED_SPECS.red.is + 1) + 0.02 * Parts.LED_SPECS.red.rs,
  2.0, 1e-6);

console.log('\n── Ohm\'s law / dividers ───────────────────────────────────────────────');
{
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 9, r: 1e-9 }),
      C('resistor', 5, 1, 1, { r: 10000 }),
      C('resistor', 5, 4, 1, { r: 4700 }),
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 5, 0), W(5, 2, 5, 3), W(5, 5, 0, 3)]
  };
  const { net, sim } = run(doc);
  ok('divider 9 V · 10k/4k7 midpoint', nodeV(sim, net, 5, 2), 9 * 4700 / 14700, 1e-6);
  const i = sim.currents.get(doc.comps[1].id);
  ok('divider current', Math.abs(i), 9 / 14700, 1e-9);
}
{
  // three resistors in parallel across a 5 V rail: 1k || 2k || 4k = 571.43 Ω
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 5, r: 1e-9 }),
      C('resistor', 4, 2, 1, { r: 1000 }),
      C('resistor', 8, 2, 1, { r: 2000 }),
      C('resistor', 12, 2, 1, { r: 4000 }),
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 4, 1), W(4, 1, 8, 1), W(8, 1, 12, 1),
    W(0, 3, 4, 3), W(4, 3, 8, 3), W(8, 3, 12, 3)]
  };
  const { sim } = run(doc);
  const iTot = Math.abs(sim.currents.get(doc.comps[0].id));
  ok('parallel 1k||2k||4k total current', iTot, 5 / (1 / (1 / 1000 + 1 / 2000 + 1 / 4000)), 1e-9);
}
{
  // battery internal resistance: 9 V, 1.7 Ω into 10 Ω
  const doc = {
    comps: [
      C('battery', 0, 2, 1, { cell: '9 V alkaline', v: 9, r: 1.7, cells: 1 }),
      C('resistor', 4, 2, 1, { r: 10 }),
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 4, 1), W(0, 3, 4, 3)]
  };
  const { net, sim } = run(doc);
  ok('9 V cell (1.7 Ω) terminal V into 10 Ω', nodeV(net ? sim : sim, net, 4, 1), 9 * 10 / 11.7, 1e-6);
}

console.log('\n── Wire resistance in circuit ─────────────────────────────────────────');
{
  // 12.6 V lead-acid, 5 m each way of AWG 18, 1 Ω load
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 12, r: 1e-9 }),
      C('resistor', 6, 2, 1, { r: 1 }),
      C('ground', 0, 3)
    ],
    wires: [
      Object.assign(W(0, 1, 6, 1), { props: Object.assign(Parts.defaults('wire'), { gauge: '18', len: 5 }) }),
      Object.assign(W(0, 3, 6, 3), { props: Object.assign(Parts.defaults('wire'), { gauge: '18', len: 5 }) })
    ]
  };
  const { net, sim } = run(doc, { ideal: false });
  const rw = Parts.wireResistance('18', 5, 20) * 2;
  // tolerance covers the source's 1 µΩ floor that the engine clamps to
  ok('load voltage with 10 m of AWG 18', nodeV(sim, net, 6, 1) - nodeV(sim, net, 6, 3), 12 * 1 / (1 + rw), 5e-5);
}

console.log('\n── Reactive: RC and RL ────────────────────────────────────────────────');
{
  // step response: 1k + 1uF, tau = 1 ms; check v(tau)/V = 1 - 1/e
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 10, r: 1e-9 }),
      C('resistor', 4, 1, 0, { r: 1000 }),
      C('capacitor', 8, 2, 1, { c: 1e-6, kind: 'film', esr: 0, v0: 0 }),
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 3, 1), W(5, 1, 8, 1), W(0, 3, 8, 3)]
  };
  const net = Engine.build(doc, { idealWires: true });
  const sim = new Engine.Sim(net);
  const dt = 1e-7, tau = 1e-3;
  for (let t = 0; t < tau; t += dt) sim.step(dt);
  ok('RC step at t = τ', nodeV(sim, net, 8, 1), 10 * (1 - Math.exp(-1)), 5e-4);
  for (let t = 0; t < 4 * tau; t += dt) sim.step(dt);
  ok('RC step at t = 5τ', nodeV(sim, net, 8, 1), 10 * (1 - Math.exp(-5)), 5e-4);
}
{
  // RL: 10 V, 10 Ω, 10 mH -> tau = 1 ms, i(tau) = (V/R)(1-1/e)
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 10, r: 1e-9 }),
      C('resistor', 4, 1, 0, { r: 10 }),
      C('inductor', 8, 2, 1, { l: 1e-2, dcr: 1e-9, i0: 0 }),
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 3, 1), W(5, 1, 8, 1), W(0, 3, 8, 3)]
  };
  const net = Engine.build(doc, { idealWires: true });
  const sim = new Engine.Sim(net);
  const dt = 1e-7;
  for (let t = 0; t < 1e-3; t += dt) sim.step(dt);
  ok('RL step current at t = τ', Math.abs(sim.currents.get(doc.comps[2].id)), (10 / 10) * (1 - Math.exp(-1)), 5e-4);
}
{
  // LC tank ringing: f0 = 1/(2*pi*sqrt(LC)); measure zero crossings
  const doc = {
    comps: [
      C('inductor', 4, 2, 1, { l: 1e-3, dcr: 1e-9, i0: 0 }),
      C('capacitor', 8, 2, 1, { c: 1e-6, kind: 'film', esr: 0, v0: 1 }),
      C('ground', 4, 3)
    ],
    wires: [W(4, 1, 8, 1), W(4, 3, 8, 3)]
  };
  const net = Engine.build(doc, { idealWires: true });
  const sim = new Engine.Sim(net);
  const dt = 1e-8;
  let prev = 1, cross = [], t = 0;
  for (let k = 0; k < 400000; k++) {
    sim.step(dt); t += dt;
    const v = nodeV(sim, net, 8, 1);
    if (prev > 0 && v <= 0) cross.push(t);
    prev = v;
  }
  const period = (cross[cross.length - 1] - cross[0]) / (cross.length - 1);
  ok('LC tank frequency (1 mH, 1 µF)', 1 / period, 1 / (2 * Math.PI * Math.sqrt(1e-3 * 1e-6)), 5);
}

console.log('\n── Nonlinear: diodes, LEDs, BJT ───────────────────────────────────────');
{
  // 1N4148 forward drop at ~1 mA
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 5, r: 1e-9 }),
      C('resistor', 4, 1, 0, { r: 4300 }),
      C('diode', 8, 2, 1, { model: '1N4148' }),
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 3, 1), W(5, 1, 8, 1), W(0, 3, 8, 3)]
  };
  const { net, sim } = run(doc);
  const vf = nodeV(sim, net, 8, 1);
  const i = (5 - vf) / 4300;
  ok('1N4148 Vf near 1 mA', vf, 0.63, 0.06);
  ok('1N4148 current', i, 1.02e-3, 2e-4);
  // ideality check: doubling current should raise Vf by n*Vt*ln2
  const doc2 = JSON.parse(JSON.stringify(doc));
  doc2.comps[1].props.r = 2150;
  const r2 = run(doc2);
  const vf2 = nodeV(r2.sim, r2.net, 8, 1);
  ok('Vf rise for 2× current ≈ n·Vt·ln2', vf2 - vf, 1.752 * Parts.VT * Math.LN2, 4e-3);
}
{
  // red LED with 470 ohm from 9 V
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 9, r: 1e-9 }),
      C('resistor', 4, 1, 0, { r: 470 }),
      C('led', 8, 2, 1, { color: 'red' }),
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 3, 1), W(5, 1, 8, 1), W(0, 3, 8, 3)]
  };
  const { net, sim } = run(doc);
  const vled = nodeV(sim, net, 8, 1);
  const i = (9 - vled) / 470;
  ok('red LED forward voltage', vled, 1.98, 0.09);
  ok('red LED current', i, 0.0149, 8e-4);
}
{
  // Zener shunt regulator: 10 V through 1k into a 5.1 V zener
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 10, r: 1e-9 }),
      C('resistor', 4, 1, 0, { r: 1000 }),
      C('diode', 8, 2, 3, { model: '1N4733A' }),   // rot 3 -> cathode up
      C('ground', 0, 3)
    ],
    wires: [W(0, 1, 3, 1), W(5, 1, 8, 1), W(0, 3, 8, 3)]
  };
  const { net, sim } = run(doc);
  ok('1N4733A shunt regulation', nodeV(sim, net, 8, 1), 5.1, 0.45);
}
{
  // 2N3904 common emitter: 12 V, Rc 2k2, Re 470, bias 47k/10k
  const doc = {
    comps: [
      C('vsource', 0, 4, 1, { v: 12, r: 1e-9 }),
      C('resistor', 6, 2, 1, { r: 47000 }),   // pins (6,1)-(6,3)
      C('resistor', 6, 5, 1, { r: 10000 }),   // pins (6,4)-(6,6)
      C('resistor', 12, 2, 1, { r: 2200 }),   // pins (12,1)-(12,3)
      C('resistor', 12, 7, 1, { r: 470 }),    // pins (12,6)-(12,8)
      C('bjt', 10, 4, 0, {  model: '2N3904' }),// B(9,4) C(11,3) E(11,5)
      C('ground', 0, 5)
    ],
    wires: [
      W(0, 3, 6, 1), W(6, 1, 12, 1),
      W(6, 3, 6, 4), W(6, 4, 9, 4),
      W(6, 6, 0, 5), W(12, 8, 0, 5),
      W(12, 3, 11, 3), W(11, 5, 12, 6)
    ]
  };
  const { net, sim } = run(doc);
  const q = net.elements.find(e => e.kind === 'Q');
  const vb = nodeV(sim, net, 9, 4);
  const ve = nodeV(sim, net, 11, 5);
  const vc = nodeV(sim, net, 11, 3);
  console.log(`         Vb=${vb.toFixed(3)} Ve=${ve.toFixed(3)} Vc=${vc.toFixed(3)} ` +
    `Ic=${(q.ic * 1e3).toFixed(3)} mA Ib=${(q.ib * 1e6).toFixed(2)} µA beta=${q.beta.toFixed(0)}`);
  ok('CE amp: Vbe in the forward-active band', q.vbeOut, 0.65, 0.09);
  ok('CE amp: Ie ≈ Ve/Re', Math.abs(q.ie), ve / 470, 5e-5);
  ok('CE amp: Ic = Ie − Ib', q.ic, -q.ie - q.ib, 1e-9);
  ok('CE amp: Vc = 12 − Ic·Rc', vc, 12 - q.ic * 2200, 1e-3);
  // forward-active beta should be BF scaled by the Early-effect factor
  const m = Parts.BJT_MODELS['2N3904'];
  ok('CE amp: beta = BF / (1 − Vbc/VAF)', q.beta, m.bf / (1 - q.vbcOut / m.vaf), 1);
}

console.log('\n── Kirchhoff sanity ───────────────────────────────────────────────────');
{
  // Wheatstone bridge, deliberately unbalanced; check bridge current
  const doc = {
    comps: [
      C('vsource', 0, 4, 1, { v: 10, r: 1e-9 }),
      C('resistor', 4, 2, 1, { r: 1000 }),   // (4,1)-(4,3)  top-left
      C('resistor', 4, 6, 1, { r: 2200 }),   // (4,5)-(4,7)  bottom-left
      C('resistor', 9, 2, 1, { r: 4700 }),   // (9,1)-(9,3)  top-right
      C('resistor', 9, 6, 1, { r: 3300 }),   // (9,5)-(9,7)  bottom-right
      C('resistor', 6, 4, 0, { r: 10000 }),  // (5,4)-(7,4)  bridge
      C('ground', 0, 5)
    ],
    wires: [
      W(0, 3, 4, 1), W(4, 1, 9, 1),
      W(4, 3, 4, 4), W(4, 4, 5, 4), W(4, 4, 4, 5),
      W(9, 3, 9, 4), W(9, 4, 7, 4), W(9, 4, 9, 5),
      W(4, 7, 0, 5), W(9, 7, 0, 5)
    ]
  };
  const { net, sim } = run(doc);
  const va = nodeV(sim, net, 4, 4), vb = nodeV(sim, net, 9, 4);
  // solve the bridge analytically with node equations
  const G1 = 1 / 1000, G2 = 1 / 2200, G3 = 1 / 4700, G4 = 1 / 3300, Gb = 1 / 10000;
  // node A: (10-va)G1 = va*G2 + (va-vb)Gb ; node B: (10-vb)G3 = vb*G4 + (vb-va)Gb
  const a11 = G1 + G2 + Gb, a12 = -Gb, b1 = 10 * G1;
  const a21 = -Gb, a22 = G3 + G4 + Gb, b2 = 10 * G3;
  const det = a11 * a22 - a12 * a21;
  const vaE = (b1 * a22 - a12 * b2) / det, vbE = (a11 * b2 - b1 * a21) / det;
  ok('Wheatstone node A', va, vaE, 1e-7);
  ok('Wheatstone node B', vb, vbE, 1e-7);
  ok('bridge current', Math.abs((va - vb) * Gb), Math.abs((vaE - vbE) * Gb), 1e-10);

  // KCL at node A must sum to zero
  const sumA = (10 - va) * G1 - va * G2 - (va - vb) * Gb;
  ok('KCL residual at node A', sumA, 0, 1e-10);   // double-precision floor
}

console.log('\n── Floating sections must not kill the solve ──────────────────────────');
{
  // a working divider, plus an unconnected resistor and an orphan wire dropped
  // on the sheet with no path to ground at all
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 9, r: 1e-9 }),
      C('resistor', 5, 1, 1, { r: 1000 }),
      C('resistor', 5, 4, 1, { r: 1000 }),
      C('ground', 0, 3),
      C('resistor', 30, 30, 0, { r: 4700 })          // floating, touches nothing
    ],
    wires: [W(0, 1, 5, 0), W(5, 2, 5, 3), W(5, 5, 0, 3), W(40, 40, 44, 40)]
  };
  const { net, sim } = run(doc);
  ok('divider still solves with junk on the sheet', nodeV(sim, net, 5, 3), 4.5, 1e-6);
  ok('solver did not report singular', sim.singular ? 1 : 0, 0, 0);
  ok('solver converged', sim.converged ? 1 : 0, 1, 0);

  // and the same after stepping, since step() zeroes everything on a singular solve
  for (let i = 0; i < 50; i++) sim.step(1e-6);
  ok('divider survives 50 steps', nodeV(sim, net, 5, 3), 4.5, 1e-6);
}

console.log('\n── Wire segments carry their own current ──────────────────────────────');
{
  // one rail tapped in the middle: the two halves must carry different currents
  //   (0,1) ──── (4,1) ──── (8,1)     rail, one wire object
  //               │           │
  //              R1          R2       1 kΩ each, both back to ground
  const doc = {
    comps: [
      C('vsource', 0, 2, 1, { v: 10, r: 1e-9 }),   // + at (0,1), − at (0,3)
      C('resistor', 4, 6, 1, { r: 1000 }),         // pins (4,5) (4,7)
      C('resistor', 8, 3, 1, { r: 1000 }),         // pins (8,2) (8,4)
      C('ground', 0, 3)
    ],
    wires: [
      W(0, 1, 8, 1),                                // the rail, split at the tap
      W(4, 1, 4, 5), W(4, 7, 0, 3),
      W(8, 1, 8, 2), W(8, 4, 0, 3)
    ]
  };
  const { net, sim } = run(doc, { ideal: false });
  const segs = net.elements.filter(e => e.seg);
  const onRail = segs.filter(e => e.seg[1] === 1 && e.seg[3] === 1 && e.seg[0] !== e.seg[2]);
  ok('rail was split at the tap', onRail.length, 2, 0);
  const left = onRail.find(e => e.seg[0] === 0);
  const right = onRail.find(e => e.seg[0] === 4);
  ok('feed segment carries both branches', Math.abs(left.current), 0.02, 1e-4);
  ok('far segment carries only one branch', Math.abs(right.current), 0.01, 1e-4);
}

console.log('\n── Logic chips ────────────────────────────────────────────────────────');
{
  // pin helper: grid point of pin `p` (1-based) on a DIP-14 placed at (x,y)
  const dip = (x, y, p) => [x + Parts.DIP14[p - 1][0], y + Parts.DIP14[p - 1][1]];

  // Drive gate 1 of a chip from the rails and read its output pin.
  function gate1(type, aHigh, bHigh, family = '74HC', vsup = 5) {
    const X = 10, Y = 10;
    const spec = Parts.LOGIC_ICS[type];
    const g = spec.gates[0];
    const pinOf = i => [X + Parts.DIP14[i][0], Y + Parts.DIP14[i][1]];
    const vcc = pinOf(spec.vcc), gnd = pinOf(spec.gnd), out = pinOf(g.out);
    const wires = [
      W(0, 1, vcc[0], vcc[1]),
      W(0, 3, gnd[0], gnd[1])
    ];
    const levels = [aHigh, bHigh];
    g.ins.forEach((idx, k) => {
      const p = pinOf(idx);
      const src = levels[k] ? [0, 1] : [0, 3];       // rail to tie this input to
      wires.push(W(src[0], src[1], p[0], p[1]));
    });
    const doc = {
      comps: [
        C('vsource', 0, 2, 1, { v: vsup, r: 1e-9 }),
        C('ground', 0, 3),
        C(type, X, Y, 0, { family })
      ],
      wires
    };
    const { net, sim } = run(doc);
    return nodeV(sim, net, out[0], out[1]);
  }

  ok('7400 NAND(1,1) = 0', gate1('ic7400', true, true), 0, 0.02);
  ok('7400 NAND(1,0) = 1', gate1('ic7400', true, false), 5, 0.02);
  ok('7400 NAND(0,0) = 1', gate1('ic7400', false, false), 5, 0.02);
  ok('7408 AND(1,1) = 1', gate1('ic7408', true, true), 5, 0.02);
  ok('7408 AND(1,0) = 0', gate1('ic7408', true, false), 0, 0.02);
  ok('7432 OR(0,0) = 0', gate1('ic7432', false, false), 0, 0.02);
  ok('7432 OR(0,1) = 1', gate1('ic7432', false, true), 5, 0.02);
  ok('7402 NOR(0,0) = 1', gate1('ic7402', false, false), 5, 0.02);
  ok('7402 NOR(1,0) = 0', gate1('ic7402', true, false), 0, 0.02);
  ok('7486 XOR(1,0) = 1', gate1('ic7486', true, false), 5, 0.02);
  ok('7486 XOR(1,1) = 0', gate1('ic7486', true, true), 0, 0.02);
  ok('7404 NOT(1) = 0', gate1('ic7404', true, false), 0, 0.02);
  ok('7404 NOT(0) = 1', gate1('ic7404', false, false), 5, 0.02);

  // LS-TTL cannot pull its output all the way to the rail
  ok('74LS high level ≈ VCC − 1.6', gate1('ic7400', true, false, '74LS'), 3.4, 0.02);
  // CMOS at 12 V follows its supply
  ok('CD4000 at 12 V swings to 12 V', gate1('ic7400', true, false, 'CD4000', 12), 12, 0.02);

  // an unpowered chip must not drive anything
  {
    const spec = Parts.LOGIC_ICS.ic7400;
    const out = [10 + Parts.DIP14[spec.gates[0].out][0], 10 + Parts.DIP14[spec.gates[0].out][1]];
    const doc = {
      comps: [C('vsource', 0, 2, 1, { v: 5, r: 1e-9 }), C('ground', 0, 3), C('ic7400', 10, 10)],
      wires: [W(0, 3, 10 + Parts.DIP14[6][0], 10 + Parts.DIP14[6][1])]   // GND only
    };
    const { net, sim } = run(doc);
    ok('unpowered chip output stays at 0', nodeV(sim, net, out[0], out[1]), 0, 1e-6);
  }

  // a gate driving a load must pull that current through its own VCC pin,
  // otherwise supply readings and fan-out are meaningless
  {
    const X = 10, Y = 10;
    const spec = Parts.LOGIC_ICS.ic7400, g = spec.gates[0];
    const P = i => [X + Parts.DIP14[i][0], Y + Parts.DIP14[i][1]];
    const doc = {
      comps: [
        C('vsource', 0, 2, 1, { v: 5, r: 1e-9 }),
        C('ground', 0, 3),
        C('ic7400', X, Y, 0, { family: '74HC' }),
        C('resistor', 20, 20, 0, { r: 1000 })          // load, pins (19,20) (21,20)
      ],
      wires: [
        W(0, 1, P(spec.vcc)[0], P(spec.vcc)[1]),
        W(0, 3, P(spec.gnd)[0], P(spec.gnd)[1]),
        W(0, 3, P(g.ins[0])[0], P(g.ins[0])[1]),        // both inputs low
        W(0, 3, P(g.ins[1])[0], P(g.ins[1])[1]),
        W(P(g.out)[0], P(g.out)[1], 19, 20),            // output → load → ground
        W(21, 20, 0, 3)
      ]
    };
    const { net, sim } = run(doc);
    const iSupply = Math.abs(sim.currents.get(doc.comps[0].id));
    const iLoad = Math.abs(net.elements.find(e => e.id === doc.comps[3].id).current);
    ok('gate drives ~5 mA into a 1k load', iLoad, 5 / 1030, 2e-4);
    // tolerance covers leakage through the off half of the totem pole (1 GΩ)
    ok('load current comes out of the supply', iSupply, iLoad, 1e-7);
  }

  // two gates in series: NOT(NOT(x)) must come back to x after enough steps
  {
    const X = 10, Y = 10;
    const P = i => [X + Parts.DIP14[i][0], Y + Parts.DIP14[i][1]];
    const g = Parts.LOGIC_ICS.ic7404.gates;
    const doc = {
      comps: [
        C('vsource', 0, 2, 1, { v: 5, r: 1e-9 }),
        C('ground', 0, 3),
        C('ic7404', X, Y)
      ],
      wires: [
        W(0, 1, P(13)[0], P(13)[1]),                       // VCC
        W(0, 3, P(6)[0], P(6)[1]),                         // GND
        W(0, 1, P(g[0].ins[0])[0], P(g[0].ins[0])[1]),     // input 1 high
        W(P(g[0].out)[0], P(g[0].out)[1], P(g[1].ins[0])[0], P(g[1].ins[0])[1])
      ]
    };
    const { net, sim } = run(doc, { steps: 20, dt: 1e-6 });
    ok('7404 stage 1 inverts high to low', nodeV(sim, net, P(g[0].out)[0], P(g[0].out)[1]), 0, 0.02);
    ok('7404 stage 2 inverts back to high', nodeV(sim, net, P(g[1].out)[0], P(g[1].out)[1]), 5, 0.02);
  }
}

console.log('\n── Crystals and clocks ────────────────────────────────────────────────');
{
  // Butterworth-Van Dyke sanity: the motional values must round-trip
  const x = Parts.CRYSTAL_TYPES['32.768 kHz watch'];
  const lm = Parts.motionalL(x.freq, x.cm);
  ok('watch crystal motional L ≈ 7.9 kH', lm, 7864, 5);
  ok('fs round-trips from Lm and Cm', Parts.seriesResonance(lm, x.cm), 32768, 0.01);
  ok('watch crystal Q ≈ 54k', Parts.crystalQ(x.freq, x.cm, x.rm), 53967, 50);
  // pulling fp above fs is what a Pierce oscillator trims against
  const fp = Parts.parallelResonance(x.freq, x.cm, x.c0, x.cload);
  ok('fp sits just above fs', fp - x.freq, 3.54, 0.1);

  // ring the motional arm and measure the actual resonant frequency
  function ring(cut, dt, nsteps) {
    const xx = Parts.CRYSTAL_TYPES[cut];
    // both ends grounded, so the motional arm is a pure series LC loop
    const doc = {
      comps: [C('crystal', 4, 2, 1, { cut, freq: xx.freq, rm: xx.rm, cm: xx.cm, c0: xx.c0 }),
      C('ground', 4, 1), C('ground', 4, 3)],
      wires: []
    };
    const net = Engine.build(doc, { idealWires: true });
    const sim = new Engine.Sim(net);
    sim.operatingPoint();
    const arm = net.elements.find(e => e.xtal);
    let prev = arm.i, cross = [], t = 0;
    for (let k = 0; k < nsteps; k++) {
      sim.step(dt); t += dt;
      if (prev > 0 && arm.i <= 0) cross.push(t);
      prev = arm.i;
    }
    return (cross.length - 1) / (cross[cross.length - 1] - cross[0]);
  }
  ok('32.768 kHz crystal rings at fs', ring('32.768 kHz watch', 2e-8, 200000), 32768, 1);
  ok('1 MHz crystal rings at fs', ring('1 MHz', 5e-10, 300000), 1e6, 30);

  // oscillator can: frequency, duty, levels, and where the load current comes from
  {
    const P = i => { const o = Parts.CATALOG.xo.pins[i]; return [20 + o[0], 20 + o[1]]; };
    const doc = {
      comps: [C('vsource', 0, 2, 1, { v: 5, r: 1e-9 }), C('ground', 0, 3),
      C('xo', 20, 20, 0, { freq: 1000, family: '74HC', duty: 50 }),
      C('resistor', 30, 30, 0, { r: 1000 })],
      wires: [W(0, 1, P(0)[0], P(0)[1]), W(0, 3, P(1)[0], P(1)[1]),
      W(P(3)[0], P(3)[1], 29, 30), W(31, 30, 0, 3)]
    };
    const net = Engine.build(doc, { idealWires: true });
    const sim = new Engine.Sim(net);
    sim.operatingPoint();
    const outN = net.nodeOfKey.get(P(3)[0] + ',' + P(3)[1]);
    const load = net.elements.find(e => e.id === doc.comps[3].id);
    const dt = 2e-6;
    let hi = 0, n = 0, edges = 0, prev = null, first = null, last = null;
    let vHi = 0, iLoad = 0, iSup = 0;
    for (let k = 0; k < 5000; k++) {
      sim.step(dt);
      const b = sim.v[outN] > 2.5;
      if (prev !== null && b !== prev) { edges++; if (first === null) first = sim.t; last = sim.t; }
      prev = b; if (b) hi++; n++;
      vHi = Math.max(vHi, sim.v[outN]);
      iLoad = Math.max(iLoad, Math.abs(load.current));
      iSup = Math.max(iSup, Math.abs(sim.currents.get(doc.comps[0].id) || 0));
    }
    ok('XO runs at its rated frequency', ((edges - 1) / 2) / (last - first), 1000, 2);
    ok('XO duty cycle is 50 %', hi / n, 0.5, 0.01);
    ok('XO high level = 5 V across 30 Ω + 1 k', vHi, 5 * 1000 / 1030, 1e-3);
    ok('XO sources its load from the supply', iSup, iLoad, 1e-7);
  }

  // EN held low must tri-state the output
  {
    const P = i => { const o = Parts.CATALOG.xo.pins[i]; return [20 + o[0], 20 + o[1]]; };
    const doc = {
      comps: [C('vsource', 0, 2, 1, { v: 5, r: 1e-9 }), C('ground', 0, 3),
      C('xo', 20, 20, 0, { freq: 1000 }), C('resistor', 30, 30, 0, { r: 1000 })],
      wires: [W(0, 1, P(0)[0], P(0)[1]), W(0, 3, P(1)[0], P(1)[1]),
      W(0, 3, P(2)[0], P(2)[1]),                       // EN tied low
      W(P(3)[0], P(3)[1], 29, 30), W(31, 30, 0, 3)]
    };
    const net = Engine.build(doc, { idealWires: true });
    const sim = new Engine.Sim(net);
    sim.operatingPoint();
    let vMax = 0;
    for (let k = 0; k < 2000; k++) { sim.step(2e-6); vMax = Math.max(vMax, sim.v[net.nodeOfKey.get(P(3)[0] + ',' + P(3)[1])]); }
    ok('EN low tri-states the XO output', vMax, 0, 1e-3);
  }
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
