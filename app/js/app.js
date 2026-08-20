'use strict';
/* Application shell: document state, canvas interaction, inspector, sim loop. */

const App = (() => {

  // ------------------------------------------------------------------ state
  const S = {
    doc: { comps: [], wires: [] },
    view: { x: 120, y: 90, zoom: 1 },
    sel: new Set(),
    tool: 'select',
    placing: null,
    running: false,
    dt: 2e-6,
    speed: 0.01,
    idealWires: false,
    snapE24: true,
    show: { volt: true, current: true, values: true, scope: true, heat: false },
    netlist: null,
    sim: null,
    dirty: true,
    phase: 0,
    filePath: null,
    docName: 'Untitled',
    wireAnchor: null,      // {x,y} grid point a multi-click wire run is growing from
    undo: [], redo: [],
    hover: null,
    warn: null
  };

  const $ = id => document.getElementById(id);
  const el = {};
  let canvas, ctx, scope;

  // interaction
  let drag = null;
  let mouse = { x: 0, y: 0, gx: 0, gy: 0, down: false };

  // -------------------------------------------------------------- document
  const G = () => Renderer.G;

  function newComp(type, gx, gy) {
    return {
      id: Util.uid(), type, x: gx, y: gy, rot: 0, flip: false,
      props: Parts.defaults(type)
    };
  }
  function newWire(x1, y1, x2, y2, props) {
    return {
      id: Util.uid('w'), x1, y1, x2, y2,
      props: Object.assign(Parts.defaults('wire'), props || lastWireProps())
    };
  }
  let _lastWire = null;
  function lastWireProps() { return _lastWire ? Object.assign({}, _lastWire) : Parts.defaults('wire'); }

  function findById(id) {
    return S.doc.comps.find(c => c.id === id) || S.doc.wires.find(w => w.id === id) || null;
  }
  const isWire = o => o && o.x1 !== undefined;

  function serialize() {
    return JSON.stringify({
      version: 1, name: S.docName,
      view: S.view,
      settings: { idealWires: S.idealWires, dt: S.dt, speed: S.speed },
      comps: S.doc.comps.map(c => ({ id: c.id, type: c.type, x: c.x, y: c.y, rot: c.rot, flip: c.flip, props: c.props, name: c.name })),
      wires: S.doc.wires
    }, null, 1);
  }
  function deserialize(text) {
    const d = JSON.parse(text);
    S.doc.comps = (d.comps || []).map(c => Object.assign({ rot: 0, flip: false }, c,
      { props: Object.assign(Parts.defaults(c.type), c.props) }));
    S.doc.wires = (d.wires || []).map(w => Object.assign({}, w,
      { props: Object.assign(Parts.defaults('wire'), w.props) }));
    if (d.view) S.view = d.view;
    if (d.settings) {
      S.idealWires = !!d.settings.idealWires;
      el.chkIdeal.checked = S.idealWires;
    }
    S.docName = d.name || 'Untitled';
    S.sel.clear();
    markDirty(true);
  }

  function pushUndo() {
    S.undo.push(serialize());
    if (S.undo.length > 80) S.undo.shift();
    S.redo.length = 0;
  }
  function undo() {
    if (!S.undo.length) return;
    S.redo.push(serialize());
    deserialize(S.undo.pop());
  }
  function redo() {
    if (!S.redo.length) return;
    S.undo.push(serialize());
    deserialize(S.redo.pop());
  }

  function markDirty(reset) {
    S.dirty = true;
    if (reset) S.resetPending = true;
  }

  // ------------------------------------------------------------- netlisting
  function rebuild() {
    S.netlist = Engine.build(S.doc, { idealWires: S.idealWires });
    const keepT = S.sim ? S.sim.t : 0;
    S.sim = new Engine.Sim(S.netlist);
    S.sim.t = S.resetPending ? 0 : keepT;
    if (S.resetPending) {
      for (const c of S.doc.comps) { delete c.vc; delete c.iL; delete c.blown; delete c.fuseHeat; delete c.rLamp; }
      scope.clear();
      S.resetPending = false;
      S.netlist = Engine.build(S.doc, { idealWires: S.idealWires });
      S.sim = new Engine.Sim(S.netlist);
    }
    // pick a timestep from the fastest source in the circuit
    // Clocks count as fast sources too — a crystal or oscillator can needs its
    // period resolved or the waveform aliases into nonsense. The floor is well
    // below the old 20 ns so an MHz part still gets ~500 points per cycle; the
    // per-frame step cap keeps the UI responsive, the sim just runs slower than
    // real time.
    let fmax = 500;
    for (const c of S.doc.comps) {
      if (c.type === 'vac' || c.type === 'xo' || c.type === 'crystal')
        fmax = Math.max(fmax, +c.props.freq || 0);
    }
    S.dt = Util.clamp(1 / (fmax * 500), 1e-10, 1e-5);
    S.sim.operatingPoint();
    S.dirty = false;
    scope.sync(S.doc, S.sim, S.netlist);
    updateWarnings();
    // Only the live numbers are refreshed here. Rebuilding the whole inspector
    // would replace the field the user is currently dragging, which cancels the
    // drag — that is why sliders used to move one step at a time.
    renderReadout(); renderSummary();
  }

  function updateWarnings() {
    const n = S.netlist;
    let msg = null;
    if (!S.doc.comps.length && !S.doc.wires.length) msg = null;
    else if (!n.hasGround) msg = 'No ground symbol — add one so node voltages have a reference.';
    else if (S.sim && S.sim.singular) msg = 'Singular matrix — check for a shorted source or a floating section.';
    else if (S.sim && !S.sim.converged) msg = 'Solver did not converge — a nonlinear part may be driven too hard.';
    S.warn = msg;
    if (msg) { el.banner.textContent = msg; el.banner.classList.remove('hidden'); }
    else el.banner.classList.add('hidden');
  }

  // ------------------------------------------------------------ measurement
  function pinPoint(c, i) {
    const offs = Parts.pinOffsets(c.type, c.rot, c.flip);
    if (!offs[i]) return null;
    return [c.x + offs[i][0], c.y + offs[i][1]];
  }
  function pinNode(c, i) {
    const p = pinPoint(c, i);
    if (!p || !S.netlist) return undefined;
    return S.netlist.nodeOfKey.get(p[0] + ',' + p[1]);
  }
  function pinV(c, i) {
    const n = pinNode(c, i);
    return n === undefined || !S.sim ? 0 : (S.sim.v[n] || 0);
  }
  function currentOf(o) {
    if (!S.sim) return 0;
    return (isWire(o) ? S.sim.currents.get('wire:' + o.id) : S.sim.currents.get(o.id)) || 0;
  }
  function stateFor(c) {
    const def = Parts.CATALOG[c.type];
    const twoPin = def && def.pins.length === 2;
    const v = twoPin ? pinV(c, 0) - pinV(c, 1) : pinV(c, 0);
    const i = currentOf(c);
    const st = { voltage: v, current: i, power: Math.abs(v * i), vc: c.vc, iL: c.iL };
    if (c.type === 'xo' && S.netlist) {
      // so the symbol can show whether the can is actually clocking
      const e = S.netlist.elements.find(x => x.id === c.id && x.clock);
      if (e) { st.clockOn = e.drive !== 'off'; st.clockHigh = e.state; }
    }
    return st;
  }

  /** Thermal load of a part or wire: 1.0 means it is running at its rating. */
  function heatOf(o) {
    if (!S.sim) return 0;
    if (isWire(o)) {
      return Parts.heatFraction('wire', o.props, { current: currentOf(o) });
    }
    return Parts.heatFraction(o.type, o.props, stateFor(o));
  }

  // ------------------------------------------------------------- hit testing
  function compAABB(c) {
    const b = Renderer.bounds(c);
    const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let [px, py] of pts) {
      if (c.flip) px = -px;
      for (let r = 0; r < (c.rot & 3); r++) { const t = px; px = -py; py = t; }
      const wx = c.x * G() + px, wy = c.y * G() + py;
      x0 = Math.min(x0, wx); y0 = Math.min(y0, wy);
      x1 = Math.max(x1, wx); y1 = Math.max(y1, wy);
    }
    return { x0, y0, x1, y1 };
  }

  function distToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const L = dx * dx + dy * dy;
    const t = L ? Util.clamp(((px - x1) * dx + (py - y1) * dy) / L, 0, 1) : 0;
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
  }

  function hitTest(wx, wy) {
    for (let i = S.doc.comps.length - 1; i >= 0; i--) {
      const c = S.doc.comps[i];
      const b = compAABB(c);
      if (wx >= b.x0 - 2 && wx <= b.x1 + 2 && wy >= b.y0 - 2 && wy <= b.y1 + 2) return c;
    }
    const tol = 7 / S.view.zoom;
    for (let i = S.doc.wires.length - 1; i >= 0; i--) {
      const w = S.doc.wires[i];
      if (distToSeg(wx, wy, w.x1 * G(), w.y1 * G(), w.x2 * G(), w.y2 * G()) < tol) return w;
    }
    return null;
  }

  // ------------------------------------------------------------ coordinates
  function screenToWorld(sx, sy) {
    return [(sx - S.view.x) / S.view.zoom, (sy - S.view.y) / S.view.zoom];
  }
  function worldToGrid(wx, wy) { return [wx / G(), wy / G()]; }
  function snap(v) { return Math.round(v); }

  // ================================================================ DRAWING
  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr; canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    Renderer.drawBackground(ctx, S.view, w, h);

    ctx.save();
    ctx.translate(S.view.x, S.view.y);
    ctx.scale(S.view.zoom, S.view.zoom);

    const g = G();
    const vSpan = voltageSpan();
    const opts = {
      zoom: S.view.zoom,
      currents: S.sim ? S.sim.currents : null,
      showVoltages: S.show.volt,
      showHeat: S.show.heat,
      heatOf,
      vSpan,
      stateFor,
      pinVoltage: (c, dx, dy) => {
        const n = S.netlist ? S.netlist.nodeOfKey.get((c.x + dx) + ',' + (c.y + dy)) : undefined;
        return n === undefined || !S.sim ? 0 : (S.sim.v[n] || 0);
      }
    };

    // wires
    for (const wr of S.doc.wires) {
      Renderer.drawWire(ctx, wr, Object.assign({}, opts, { selected: S.sel.has(wr.id) }));
    }
    // current flow along wires, one segment at a time so a mid-run tap shows
    // the split rather than one figure smeared over the whole run
    const iRef = referenceCurrent();
    if (S.show.current && S.sim) {
      let drewSegs = false;
      if (S.netlist) {
        for (const e of S.netlist.elements) {
          if (!e.seg) continue;
          drewSegs = true;
          Renderer.drawCurrentDots(ctx, e.seg[0] * g, e.seg[1] * g, e.seg[2] * g, e.seg[3] * g,
            e.current || 0, S.phase, S.view.zoom, iRef);
        }
      }
      // ideal-wire mode has no segments (wires are merged into one node)
      if (!drewSegs) {
        for (const wr of S.doc.wires) {
          Renderer.drawCurrentDots(ctx, wr.x1 * g, wr.y1 * g, wr.x2 * g, wr.y2 * g,
            S.sim.currents.get('wire:' + wr.id) || 0, S.phase, S.view.zoom, iRef);
        }
      }
    }

    // junction dots where three or more conductors meet
    drawJunctions(ctx, g);

    // components
    for (const c of S.doc.comps) {
      Renderer.drawComponent(ctx, c, Object.assign({}, opts, { selected: S.sel.has(c.id) }));
    }

    // current flow through two-pin components
    if (S.show.current && S.sim) {
      for (const c of S.doc.comps) {
        const def = Parts.CATALOG[c.type];
        if (!def || def.pins.length !== 2) continue;
        const a = pinPoint(c, 0), b = pinPoint(c, 1);
        Renderer.drawCurrentDots(ctx, a[0] * g, a[1] * g, b[0] * g, b[1] * g,
          currentOf(c), S.phase, S.view.zoom, iRef);
      }
    }

    // value tags
    if (S.show.values) {
      for (const c of S.doc.comps) {
        const lines = tagLines(c);
        if (lines.length) Renderer.drawTag(ctx, c, lines, S.view.zoom);
      }
    }

    // live wire preview — runs from the anchor to the cursor whether or not the
    // button is down, so a multi-click run shows the segment it is about to add
    if (S.wireAnchor) {
      const a = S.wireAnchor;
      const tx = snap(mouse.gx), ty = snap(mouse.gy);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = Renderer.THEME.accent;
      ctx.lineWidth = 2 / S.view.zoom;
      ctx.beginPath();
      const pts = elbow(a.x, a.y, tx, ty, drag && drag.mode === 'wire' ? drag.vertFirst : S.wireVertFirst);
      ctx.moveTo(pts[0][0] * g, pts[0][1] * g);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * g, pts[i][1] * g);
      ctx.stroke();
      ctx.setLineDash([]);
      // anchor marker so it is obvious where the run is growing from
      ctx.fillStyle = Renderer.THEME.accent;
      ctx.beginPath(); ctx.arc(a.x * g, a.y * g, 3.4 / S.view.zoom, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // ghost for placement
    if (S.placing) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      const ghost = { id: '_ghost', type: S.placing, x: snap(mouse.gx), y: snap(mouse.gy), rot: S.ghostRot || 0, flip: false, props: Parts.defaults(S.placing) };
      Renderer.drawComponent(ctx, ghost, Object.assign({}, opts, { selected: false, stateFor: () => ({ voltage: 0, current: 0, power: 0 }) }));
      ctx.restore();
    }

    // rubber band
    if (drag && drag.mode === 'rubber') {
      const x0 = Math.min(drag.wx0, drag.wx1), y0 = Math.min(drag.wy0, drag.wy1);
      const x1 = Math.max(drag.wx0, drag.wx1), y1 = Math.max(drag.wy0, drag.wy1);
      ctx.fillStyle = 'rgba(94,200,255,0.10)';
      ctx.strokeStyle = 'rgba(94,200,255,0.7)';
      ctx.lineWidth = 1 / S.view.zoom;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }

    ctx.restore();
  }

  function drawJunctions(ctx, g) {
    const count = new Map();
    const bump = (x, y) => { const k = x + ',' + y; count.set(k, (count.get(k) || 0) + 1); };
    for (const w of S.doc.wires) { bump(w.x1, w.y1); bump(w.x2, w.y2); }
    for (const c of S.doc.comps) {
      const offs = Parts.pinOffsets(c.type, c.rot, c.flip);
      for (const [dx, dy] of offs) bump(c.x + dx, c.y + dy);
    }
    ctx.fillStyle = '#dbe3f2';
    for (const [k, n] of count) {
      if (n < 3) continue;
      const [x, y] = k.split(',').map(Number);
      ctx.beginPath(); ctx.arc(x * g, y * g, 3.1, 0, Math.PI * 2); ctx.fill();
    }
  }

  function voltageSpan() {
    let m = 1;
    for (const c of S.doc.comps) {
      if (c.type === 'battery') m = Math.max(m, Math.abs((+c.props.v || 1.5) * (+c.props.cells || 1)));
      if (c.type === 'vsource') m = Math.max(m, Math.abs(+c.props.v || 5));
      if (c.type === 'vac') m = Math.max(m, Math.abs(+c.props.amp || 5) + Math.abs(+c.props.offset || 0));
    }
    return m;
  }

  /** Largest current anywhere, used to scale the flow animation. Smoothed so
   *  the dots don't lurch when a switch opens or an AC source crosses zero. */
  let _iRef = 0;
  function referenceCurrent() {
    if (!S.netlist || !S.sim) return 0;
    let m = 0;
    for (const e of S.netlist.elements) {
      const i = Math.abs(e.current || 0);
      if (i > m) m = i;
    }
    _iRef = m > _iRef ? m : _iRef * 0.94 + m * 0.06;
    return _iRef;
  }

  function tagLines(c) {
    const out = [];
    const P = c.props;
    switch (c.type) {
      case 'resistor': out.push({ t: Util.eng(+P.r, 3, 'Ω') }); break;
      case 'capacitor': out.push({ t: Util.eng(+P.c, 3, 'F') }); break;
      case 'inductor': out.push({ t: Util.eng(+P.l, 3, 'H') }); break;
      case 'battery': out.push({ t: Util.eng((+P.v || 0) * (+P.cells || 1), 3, 'V') }); break;
      case 'vsource': out.push({ t: Util.eng(+P.v, 3, 'V') }); break;
      case 'vac': out.push({ t: Util.eng(+P.amp, 3, 'V') + ' ' + Util.eng(+P.freq, 3, 'Hz') }); break;
      case 'isource': out.push({ t: Util.eng(+P.i, 3, 'A') }); break;
      case 'diode': out.push({ t: P.model }); break;
      case 'led': out.push({ t: P.color }); break;
      case 'bjt': out.push({ t: P.model }); break;
      case 'pot': out.push({ t: Util.eng(+P.r, 3, 'Ω') + ' @' + Math.round(+P.pos) + '%' }); break;
      case 'crystal': out.push({ t: Util.eng(+P.freq, 4, 'Hz') }); break;
      case 'xo': {
        const e = S.netlist ? S.netlist.elements.find(x => x.id === c.id && x.clock) : null;
        out.push({ t: Util.eng(+P.freq, 4, 'Hz') });
        if (e) {
          out.push(e.drive === 'off'
            ? { t: 'disabled', c: Renderer.THEME.inkDim }
            : { t: e.state ? '▇ HIGH' : '▁ LOW', c: Renderer.THEME.accent });
        }
        return out;
      }
      case 'fuse': out.push({ t: Util.eng(+P.rating, 2, 'A') + (c.blown ? ' BLOWN' : ''), c: c.blown ? Renderer.THEME.danger : undefined }); break;
      case 'lamp': out.push({ t: Util.eng(+P.vnom, 2, 'V') + ' ' + Util.eng(+P.pnom, 2, 'W') }); break;
      case 'voltmeter': out.push({ t: Util.eng(pinV(c, 0) - pinV(c, 1), 4, 'V'), c: Renderer.THEME.ok }); return out;
      case 'ammeter': out.push({ t: Util.eng(currentOf(c), 4, 'A'), c: Renderer.THEME.ok }); return out;
      case 'probe': out.push({ t: Util.eng(pinV(c, 0), 4, 'V'), c: Renderer.THEME.accent }); return out;
      default:
        if (Parts.isLogicIC(c.type)) {
          // supply rail is the one number worth showing on the chip itself —
          // an unpowered chip is the usual reason a logic circuit does nothing
          const spec = Parts.LOGIC_ICS[c.type];
          const vcc = pinV(c, spec.vcc) - pinV(c, spec.gnd);
          out.push({
            t: 'VCC ' + Util.eng(vcc, 3, 'V'),
            c: vcc > 0.5 ? Renderer.THEME.ok : Renderer.THEME.danger
          });
        }
        return out;
    }
    // live V/I only for the part under the cursor or in the selection, so a
    // busy schematic doesn't turn into a wall of numbers
    const focused = S.sel.has(c.id) || (S.hover && S.hover.id === c.id);
    if (S.sim && focused) {
      const st = stateFor(c);
      if (Math.abs(st.current) > 1e-12 || Math.abs(st.voltage) > 1e-9) {
        out.push({ t: Util.eng(st.voltage, 3, 'V') + '   ' + Util.eng(st.current, 3, 'A'), c: Renderer.THEME.inkDim });
      }
    }
    return out;
  }

  // ============================================================== SIM LOOP
  let lastFrame = performance.now();
  let panelClock = 0;
  function frame(now) {
    const realDt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    // the current-flow dots are driven purely by `phase`, so it has to stop
    // with the solver — otherwise "paused" still looks like it is running
    if (S.running) S.phase += realDt * 2.4;

    if (S.dirty) rebuild();

    if (S.running && S.sim && S.sim.size > 0) {
      const target = realDt * S.speed;
      const maxSteps = 9000;
      let steps = Math.min(maxSteps, Math.max(1, Math.round(target / S.dt)));
      const sampleEvery = Math.max(1, Math.floor(steps / 90));
      for (let i = 0; i < steps; i++) {
        S.sim.step(S.dt);
        if (i % sampleEvery === 0) scope.sample(S.doc, S.sim, S.netlist);
      }
      scope.sample(S.doc, S.sim, S.netlist);
      if (!S.sim.converged || S.sim.singular) updateWarnings();
    }

    draw();
    if (S.show.scope) scope.draw(S.sim);
    updateStatus();
    // live panels refresh at ~12 Hz; no need to touch the DOM every frame
    if (S.selDirty) { renderReadout(); renderSummary(); S.selDirty = false; panelClock = 0; }
    else if (S.running && (panelClock += realDt) > 0.08) {
      renderReadout(); renderSummary(); panelClock = 0;
    }

    requestAnimationFrame(frame);
  }

  function updateStatus() {
    el.stSim.textContent = S.sim
      ? (S.running ? 'running · t = ' : 'paused · t = ') + Util.eng(S.sim.t, 4, 's')
      : 'idle';
    el.stNodes.textContent = S.netlist
      ? `${Math.max(0, S.netlist.nodeCount)} nodes · ${S.netlist.elements.length} elements`
      : '0 nodes';
    el.stIter.textContent = S.sim && S.sim.hasNonlinear()
      ? `Newton ${S.sim.stats.avgIter.toFixed(1)} it/step · dt ${Util.eng(S.dt, 2, 's')}`
      : `dt ${Util.eng(S.dt, 2, 's')}`;
  }

  // ============================================================= INTERACTION
  function elbow(x0, y0, x1, y1, vertFirst) {
    if (x0 === x1 || y0 === y1) return [[x0, y0], [x1, y1]];
    return vertFirst ? [[x0, y0], [x0, y1], [x1, y1]] : [[x0, y0], [x1, y0], [x1, y1]];
  }

  /** Finish a multi-click wire run, leaving whatever has been committed. */
  function endWireRun() { S.wireAnchor = null; }

  function commitWire(pts, props) {
    pushUndo();
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const w = newWire(a[0], a[1], b[0], b[1], props);
      const est = Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.02;   // 1 grid ≈ 2 cm
      w.props.len = Math.max(0.01, +(est.toFixed(3)));
      S.doc.wires.push(w);
    }
    markDirty();
  }

  function onDown(e) {
    canvas.focus();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const [wx, wy] = screenToWorld(sx, sy);
    const [gx, gy] = worldToGrid(wx, wy);
    mouse.down = true;

    // right-click ends a wire run in progress rather than panning
    if (e.button === 2 && S.wireAnchor) { endWireRun(); return; }

    if (e.button === 1 || e.button === 2 || e.altKey) {
      drag = { mode: 'pan', sx, sy, vx: S.view.x, vy: S.view.y };
      return;
    }

    // placement mode
    if (S.placing) {
      pushUndo();
      const c = newComp(S.placing, snap(gx), snap(gy));
      c.rot = S.ghostRot || 0;
      S.doc.comps.push(c);
      S.sel.clear(); S.sel.add(c.id); S.selDirty = true;
      markDirty();
      if (!e.shiftKey) { S.placing = null; setTool('select'); }
      renderInspector();
      return;
    }

    if (S.tool === 'wire') {
      const px = snap(gx), py = snap(gy);
      // First press plants the anchor. Afterwards the anchor stays put and each
      // click extends the run from it, so complex shapes are click-click-click.
      if (!S.wireAnchor) S.wireAnchor = { x: px, y: py };
      drag = { mode: 'wire', pressX: px, pressY: py, x1: px, y1: py, vertFirst: e.shiftKey, dragged: false };
      return;
    }

    const hit = hitTest(wx, wy);

    // interactive parts respond to a plain click
    if (hit && !isWire(hit)) {
      if (hit.type === 'switch' && !e.shiftKey) {
        pushUndo(); hit.props.closed = !hit.props.closed; markDirty();
        S.sel.clear(); S.sel.add(hit.id); S.selDirty = true; renderInspector();
        return;
      }
      if (hit.type === 'button') {
        hit.pressed = true; markDirty();
        drag = { mode: 'press', comp: hit };
        S.sel.clear(); S.sel.add(hit.id); S.selDirty = true; renderInspector();
        return;
      }
    }

    if (!hit) {
      if (!e.shiftKey) { S.sel.clear(); S.selDirty = true; renderInspector(); }
      drag = { mode: 'rubber', wx0: wx, wy0: wy, wx1: wx, wy1: wy, add: e.shiftKey };
      return;
    }

    if (e.shiftKey) {
      S.sel.has(hit.id) ? S.sel.delete(hit.id) : S.sel.add(hit.id);
    } else if (!S.sel.has(hit.id)) {
      S.sel.clear(); S.sel.add(hit.id);
    }
    S.selDirty = true;
    renderInspector();

    drag = {
      mode: 'move', gx0: gx, gy0: gy, moved: false,
      snapshot: [...S.sel].map(id => {
        const o = findById(id);
        return isWire(o) ? { o, x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2 } : { o, x: o.x, y: o.y };
      })
    };
  }

  function onMove(e) {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const [wx, wy] = screenToWorld(sx, sy);
    const [gx, gy] = worldToGrid(wx, wy);
    mouse.x = sx; mouse.y = sy; mouse.gx = gx; mouse.gy = gy;
    S.wireVertFirst = e.shiftKey;      // shift swaps which leg of the elbow goes first

    if (drag) {
      switch (drag.mode) {
        case 'pan':
          S.view.x = drag.vx + (sx - drag.sx);
          S.view.y = drag.vy + (sy - drag.sy);
          break;
        case 'wire':
          drag.x1 = snap(gx); drag.y1 = snap(gy);
          drag.vertFirst = e.shiftKey;
          if (drag.x1 !== drag.pressX || drag.y1 !== drag.pressY) drag.dragged = true;
          break;
        case 'rubber':
          drag.wx1 = wx; drag.wy1 = wy;
          selectInRect(drag);
          break;
        case 'move': {
          const dx = snap(gx - drag.gx0), dy = snap(gy - drag.gy0);
          if (dx || dy) drag.moved = true;
          for (const s of drag.snapshot) {
            if (isWire(s.o)) { s.o.x1 = s.x1 + dx; s.o.y1 = s.y1 + dy; s.o.x2 = s.x2 + dx; s.o.y2 = s.y2 + dy; }
            else { s.o.x = s.x + dx; s.o.y = s.y + dy; }
          }
          if (drag.moved) markDirty();
          break;
        }
      }
      hideHover();
      return;
    }

    // hover card
    const hit = hitTest(wx, wy);
    S.hover = hit;
    if (hit && !S.placing) showHover(hit, sx, sy); else hideHover();
    canvas.style.cursor = S.placing ? 'copy' : S.tool === 'wire' ? 'crosshair' : hit ? 'move' : 'default';
  }

  function onUp(e) {
    mouse.down = false;
    if (!drag) return;
    if (drag.mode === 'wire') {
      const a = S.wireAnchor;
      // a genuine drag ends where the pointer was released; a plain click ends
      // where it was pressed, and leaves the run open for the next click
      const ex = drag.dragged ? drag.x1 : drag.pressX;
      const ey = drag.dragged ? drag.y1 : drag.pressY;
      if (a && !(a.x === ex && a.y === ey)) {
        commitWire(elbow(a.x, a.y, ex, ey, drag.vertFirst), lastWireProps());
      }
      if (drag.dragged) S.wireAnchor = null;              // press-drag-release: one run, done
      else S.wireAnchor = { x: ex, y: ey };               // click: keep going from here
    } else if (drag.mode === 'press') {
      drag.comp.pressed = false; markDirty();
    } else if (drag.mode === 'move' && drag.moved) {
      markDirty();
    }
    drag = null;
    renderInspector();
  }

  function selectInRect(d) {
    const x0 = Math.min(d.wx0, d.wx1), y0 = Math.min(d.wy0, d.wy1);
    const x1 = Math.max(d.wx0, d.wx1), y1 = Math.max(d.wy0, d.wy1);
    if (!d.add) S.sel.clear();
    for (const c of S.doc.comps) {
      const b = compAABB(c);
      if (b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1) S.sel.add(c.id);
    }
    const g = G();
    for (const w of S.doc.wires) {
      if (Math.min(w.x1, w.x2) * g >= x0 && Math.max(w.x1, w.x2) * g <= x1 &&
        Math.min(w.y1, w.y2) * g >= y0 && Math.max(w.y1, w.y2) * g <= y1) S.sel.add(w.id);
    }
    S.selDirty = true;
  }

  function onWheel(e) {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (e.ctrlKey || e.metaKey) {
      zoomAt(sx, sy, Math.exp(-e.deltaY * 0.01));
    } else {
      S.view.x -= e.deltaX; S.view.y -= e.deltaY;
    }
  }
  function zoomAt(sx, sy, factor) {
    const z0 = S.view.zoom;
    const z1 = Util.clamp(z0 * factor, 0.28, 4);
    S.view.x = sx - (sx - S.view.x) * (z1 / z0);
    S.view.y = sy - (sy - S.view.y) * (z1 / z0);
    S.view.zoom = z1;
  }

  function zoomFit() {
    const items = [...S.doc.comps, ...S.doc.wires];
    if (!items.length) { S.view = { x: 120, y: 90, zoom: 1 }; return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const g = G();
    for (const c of S.doc.comps) { const b = compAABB(c); x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
    for (const w of S.doc.wires) {
      x0 = Math.min(x0, w.x1 * g, w.x2 * g); y0 = Math.min(y0, w.y1 * g, w.y2 * g);
      x1 = Math.max(x1, w.x1 * g, w.x2 * g); y1 = Math.max(y1, w.y1 * g, w.y2 * g);
    }
    const pad = 60;
    const vw = canvas.clientWidth, vh = canvas.clientHeight - (S.show.scope ? 208 : 0);
    const z = Util.clamp(Math.min((vw - pad * 2) / (x1 - x0 || 1), (vh - pad * 2) / (y1 - y0 || 1)), 0.3, 2.2);
    S.view.zoom = z;
    S.view.x = vw / 2 - ((x0 + x1) / 2) * z;
    S.view.y = vh / 2 - ((y0 + y1) / 2) * z;
  }

  // ---------------------------------------------------------------- editing
  function deleteSelection() {
    if (!S.sel.size) return;
    pushUndo();
    S.doc.comps = S.doc.comps.filter(c => !S.sel.has(c.id));
    S.doc.wires = S.doc.wires.filter(w => !S.sel.has(w.id));
    S.sel.clear(); S.selDirty = true;
    markDirty(); renderInspector();
  }
  function rotateSelection(dir = 1) {
    if (S.placing) { S.ghostRot = ((S.ghostRot || 0) + dir + 4) % 4; return; }
    if (!S.sel.size) return;
    pushUndo();
    for (const id of S.sel) {
      const o = findById(id);
      if (!o) continue;
      if (isWire(o)) {
        const cx = (o.x1 + o.x2) / 2, cy = (o.y1 + o.y2) / 2;
        const rot = (x, y) => [Math.round(cx - (y - cy)), Math.round(cy + (x - cx))];
        [o.x1, o.y1] = rot(o.x1, o.y1);
        [o.x2, o.y2] = rot(o.x2, o.y2);
      } else o.rot = (o.rot + dir + 4) % 4;
    }
    markDirty(); renderInspector();
  }
  function flipSelection() {
    if (!S.sel.size) return;
    pushUndo();
    for (const id of S.sel) { const o = findById(id); if (o && !isWire(o)) o.flip = !o.flip; }
    markDirty();
  }
  function duplicateSelection() {
    if (!S.sel.size) return;
    pushUndo();
    const added = [];
    for (const id of [...S.sel]) {
      const o = findById(id);
      if (!o) continue;
      const copy = JSON.parse(JSON.stringify(o));
      copy.id = Util.uid(isWire(o) ? 'w' : 'c');
      if (isWire(copy)) { copy.x1 += 2; copy.x2 += 2; copy.y1 += 2; copy.y2 += 2; S.doc.wires.push(copy); }
      else { copy.x += 2; copy.y += 2; S.doc.comps.push(copy); }
      added.push(copy.id);
    }
    S.sel = new Set(added); S.selDirty = true;
    markDirty(); renderInspector();
  }
  let clipboard = null;
  function copySelection() {
    clipboard = [...S.sel].map(id => JSON.parse(JSON.stringify(findById(id)))).filter(Boolean);
  }
  function pasteClipboard() {
    if (!clipboard || !clipboard.length) return;
    pushUndo();
    const added = [];
    for (const o of clipboard) {
      const copy = JSON.parse(JSON.stringify(o));
      copy.id = Util.uid(isWire(o) ? 'w' : 'c');
      if (isWire(copy)) { copy.x1 += 2; copy.x2 += 2; copy.y1 += 2; copy.y2 += 2; S.doc.wires.push(copy); }
      else { copy.x += 2; copy.y += 2; S.doc.comps.push(copy); }
      added.push(copy.id);
    }
    S.sel = new Set(added); S.selDirty = true;
    markDirty(); renderInspector();
  }

  // =============================================================== PALETTE
  function buildPalette(filter = '') {
    const list = el.palList;
    list.innerHTML = '';
    const groups = {};
    for (const [key, def] of Object.entries(Parts.CATALOG)) {
      if (key === 'wire') continue;
      if (filter && !(def.name.toLowerCase().includes(filter) || key.includes(filter) || def.cat.toLowerCase().includes(filter))) continue;
      (groups[def.cat] = groups[def.cat] || []).push([key, def]);
    }
    for (const [cat, items] of Object.entries(groups)) {
      const g = document.createElement('div');
      g.className = 'pal-group';
      g.innerHTML = `<h4>${cat}</h4>`;
      for (const [key, def] of items) {
        const b = document.createElement('button');
        b.className = 'pal-item' + (S.placing === key ? ' active' : '');
        b.dataset.type = key;
        const cv = document.createElement('canvas');
        cv.width = 84; cv.height = 48;
        b.appendChild(cv);
        const sp = document.createElement('span');
        sp.textContent = def.name;
        b.appendChild(sp);
        b.addEventListener('click', () => {
          S.placing = S.placing === key ? null : key;
          S.ghostRot = 0;
          setTool(S.placing ? 'place' : 'select');
          buildPalette(el.palSearch.value.trim().toLowerCase());
        });
        g.appendChild(b);
        drawThumb(cv, key);
      }
      list.appendChild(g);
    }
  }

  function drawThumb(cv, type) {
    const c2 = cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    cv.width = 84 * dpr; cv.height = 48 * dpr;
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    c2.clearRect(0, 0, 84, 48);
    c2.save();
    c2.translate(42, 24);
    c2.scale(0.82, 0.82);
    const ghost = { id: 't', type, x: 0, y: 0, rot: 0, flip: false, props: Parts.defaults(type) };
    if (type === 'label') ghost.props.text = 'Aa';
    const sym = Renderer.SYMBOLS[Parts.CATALOG[type].symbol];
    if (sym) sym(c2, ghost, { voltage: 0, current: 0, power: 0 });
    c2.restore();
  }

  function setTool(t) {
    S.tool = t === 'place' ? 'select' : t;
    if (S.tool !== 'wire') endWireRun();
    if (t !== 'place') S.placing = null;
    for (const b of document.querySelectorAll('.pal-tools .tool'))
      b.classList.toggle('active', b.dataset.tool === S.tool && !S.placing);
    if (t !== 'place') buildPalette(el.palSearch.value.trim().toLowerCase());
  }

  // ============================================================= INSPECTOR
  function renderInspector() {
    const body = el.inspBody;
    const ids = [...S.sel];
    if (ids.length === 0) {
      el.inspTitle.textContent = 'Nothing selected';
      el.inspSub.textContent = '';
      body.innerHTML = `<p class="empty">Pick a part from the left and click on the grid to place it.
        Select something to edit its properties and read live measurements.</p>`;
      renderReadout(); renderSummary();
      return;
    }
    if (ids.length > 1) {
      const objs = ids.map(findById).filter(Boolean);
      const wires = objs.filter(isWire);
      const comps = objs.filter(x => !isWire(x));
      el.inspTitle.textContent = `${ids.length} items selected`;
      body.innerHTML = '';

      // Edits apply to the whole selection. A uniform selection gets the full
      // property set; a mixed one still gets the wire fields for its wires,
      // which is the common case — recolouring a harness in one go.
      let targets = null, tType = null;
      if (wires.length === objs.length) { targets = wires; tType = 'wire'; }
      else if (comps.length === objs.length && comps.every(x => x.type === comps[0].type)) {
        targets = comps; tType = comps[0].type;
      }

      if (targets) {
        el.inspSub.textContent =
          `${targets.length} × ${Parts.CATALOG[tType].name} — edits apply to all`;
        for (const p of Parts.CATALOG[tType].props) {
          body.appendChild(buildField(targets, p, tType));
        }
      } else if (wires.length) {
        el.inspSub.textContent = `${wires.length} of ${objs.length} are wires`;
        const note = document.createElement('p');
        note.className = 'empty';
        note.textContent = `Mixed selection — these fields apply to the ` +
          `${wires.length} selected wire${wires.length > 1 ? 's' : ''}.`;
        body.appendChild(note);
        for (const p of Parts.CATALOG.wire.props) {
          body.appendChild(buildField(wires, p, 'wire'));
        }
      } else {
        el.inspSub.textContent = '';
        body.innerHTML = `<p class="empty">Mixed selection — press R to rotate, ⌘D to duplicate,
          Backspace to delete.</p>`;
      }
      renderReadout(); renderSummary();
      return;
    }

    const o = findById(ids[0]);
    if (!o) { S.sel.clear(); return renderInspector(); }
    const type = isWire(o) ? 'wire' : o.type;
    const def = Parts.CATALOG[type];
    el.inspTitle.textContent = def.name;
    el.inspSub.textContent = type + ' · ' + o.id;

    body.innerHTML = '';
    for (const p of def.props) {
      body.appendChild(buildField([o], p, type));
    }
    if (type === 'resistor') body.appendChild(bandPreview(o));
    renderReadout(); renderSummary();
  }

  /**
   * One editable property row. `objs` is every object the edit applies to, so
   * the same code drives a single selection and a multi-selection.
   */
  function buildField(objs, p, type) {
    const o = objs[0];
    const vals = objs.map(t => t.props[p.key]);
    const mixed = vals.some(v => String(v) !== String(vals[0]));

    const wrap = document.createElement('div');
    wrap.className = 'field';
    const lab = document.createElement('label');
    lab.textContent = p.label + (p.unit ? ` (${p.unit})` : '');
    if (mixed) {
      const b = document.createElement('em');
      b.className = 'mixed';
      b.textContent = 'mixed';
      lab.appendChild(b);
    }
    wrap.appendChild(lab);
    const row = document.createElement('div');
    row.className = 'row';
    wrap.appendChild(row);

    const commit = (v) => {
      pushUndo();
      for (const t of objs) t.props[p.key] = v;
      if (type === 'wire') _lastWire = Object.assign({}, o.props);
      if (type === 'capacitor' && p.key === 'kind') {
        const k = Parts.CAP_TYPES[v];
        if (k) for (const t of objs) t.props.esr = k.esr;
        renderInspector();
      }
      if (type === 'battery' && p.key === 'cell') {
        const b = Parts.BATTERY_TYPES[v];
        if (b) for (const t of objs) { t.props.v = b.v; t.props.r = b.r; }
        renderInspector();
      }
      if (type === 'crystal' && p.key === 'cut') {
        const x = Parts.CRYSTAL_TYPES[v];
        if (x) for (const t of objs) {
          t.props.freq = x.freq; t.props.rm = x.rm;
          t.props.cm = x.cm; t.props.c0 = x.c0; t.props.cload = x.cload;
        }
        markDirty(true);            // motional values changed; restart cleanly
        renderInspector();
      }
      markDirty();
    };

    if (p.type === 'select') {
      const sel = document.createElement('select');
      for (const opt of p.options) {
        const oe = document.createElement('option');
        oe.value = opt; oe.textContent = opt;
        if (String(o.props[p.key]) === String(opt)) oe.selected = true;
        sel.appendChild(oe);
      }
      sel.addEventListener('change', () => commit(sel.value));
      row.appendChild(sel);
      if (p.key === 'color' && type === 'wire') {
        const sw = document.createElement('div');
        sw.className = 'swatches';
        sw.style.marginTop = '6px';
        for (const [name, hex] of Object.entries(Parts.WIRE_COLORS)) {
          const b = document.createElement('button');
          b.className = 'swatch' + (o.props.color === name ? ' sel' : '');
          b.style.background = hex;
          b.title = name;
          b.addEventListener('click', () => { commit(name); renderInspector(); });
          sw.appendChild(b);
        }
        wrap.appendChild(sw);
      }
      if (p.key === 'gauge') {
        const g = Parts.AWG[o.props.gauge];
        if (g) {
          const h = document.createElement('div');
          h.className = 'hint';
          h.textContent = `⌀ ${g.dia.toFixed(3)} mm · ${g.area.toFixed(3)} mm² · ${Util.eng(g.ohmPerM, 3, 'Ω/m')} · ${g.chassis} A chassis / ${g.power} A power`;
          wrap.appendChild(h);
        }
      }
      if (p.key === 'model') {
        const m = Parts.DIODE_MODELS[o.props.model] || Parts.BJT_MODELS[o.props.model];
        if (m) {
          const h = document.createElement('div');
          h.className = 'hint';
          h.textContent = m.cap || m.note || '';
          wrap.appendChild(h);
        }
      }
      if (p.key === 'color' && type === 'led') {
        const s = Parts.LED_SPECS[o.props.color];
        if (s) {
          const h = document.createElement('div');
          h.className = 'hint';
          h.textContent = `Vf ≈ ${s.vf.toFixed(2)} V @ 20 mA${s.wl ? ' · ' + s.wl + ' nm' : ''}`;
          wrap.appendChild(h);
        }
      }
    } else if (p.type === 'bool') {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!o.props[p.key];
      cb.style.accentColor = 'var(--accent)';
      cb.addEventListener('change', () => commit(cb.checked));
      row.appendChild(cb);
    } else if (p.type === 'number') {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.value = o.props[p.key];
      inp.addEventListener('change', () => {
        const v = Util.clamp(parseFloat(inp.value) || 0, p.min ?? -Infinity, p.max ?? Infinity);
        inp.value = v; commit(v);
      });
      row.appendChild(inp);
      if (p.min !== undefined && p.max !== undefined) {
        const rg = document.createElement('input');
        rg.type = 'range'; rg.min = p.min; rg.max = p.max; rg.step = p.step || 1;
        rg.value = o.props[p.key];
        rg.addEventListener('input', () => {
          inp.value = rg.value;
          for (const t of objs) t.props[p.key] = +rg.value;
          markDirty();
        });
        rg.addEventListener('change', () => commit(+rg.value));
        wrap.appendChild(rg);
      }
    } else if (p.type === 'text') {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.value = o.props[p.key] ?? '';
      inp.addEventListener('change', () => commit(inp.value));
      row.appendChild(inp);
    } else {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.value = Util.eng(+o.props[p.key], 4);
      inp.addEventListener('change', () => {
        let v = Util.parseEng(inp.value);
        if (!isFinite(v)) { inp.value = Util.eng(+o.props[p.key], 4); return; }
        if (S.snapE24 && type === 'resistor' && p.key === 'r') v = Parts.snapE24(v);
        inp.value = Util.eng(v, 4);
        commit(v);
        if (type === 'resistor') renderInspector();
      });
      row.appendChild(inp);
      const u = document.createElement('span');
      u.className = 'unit'; u.textContent = p.unit || '';
      row.appendChild(u);
    }
    return wrap;
  }

  function bandPreview(o) {
    const d = document.createElement('div');
    d.className = 'band-preview';
    for (const c of Parts.resistorBands(+o.props.r, parseFloat(o.props.tol))) {
      const i = document.createElement('i');
      i.style.background = c;
      d.appendChild(i);
    }
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const l = document.createElement('label');
    l.textContent = 'Colour code';
    wrap.appendChild(l); wrap.appendChild(d);
    return wrap;
  }

  // -------------------------------------------------------------- readouts
  function row(label, value, cls) {
    return `<div class="ro-row ${cls || ''}"><span>${label}</span><b>${value}</b></div>`;
  }

  /** Thermal block for the readout: load vs rating plus a rough temperature. */
  function heatRows(frac) {
    const cls = frac > 1 ? 'bad' : frac > 0.6 ? 'warn' : '';
    let h = row('Thermal load', (frac * 100).toFixed(0) + '% of rating', cls);
    h += row('Temp rise (est.)', '≈ ' + Parts.tempRise(frac).toFixed(0) + ' °C above ambient', cls);
    return h;
  }

  function renderReadout() {
    const ids = [...S.sel];
    const box = el.inspReadout;
    if (ids.length !== 1 || !S.sim) { box.innerHTML = ''; return; }
    const o = findById(ids[0]);
    if (!o) { box.innerHTML = ''; return; }

    let html = '<div class="ro-title">Live measurement</div>';

    if (isWire(o)) {
      const p = o.props;
      const R = Parts.wireResistance(p.gauge, +p.len || 0.1, +p.temp || 20, p.material);
      const i = currentOf(o);
      const g = Parts.AWG[p.gauge];
      const over = g ? Math.abs(i) / g.chassis : 0;
      html += row('Resistance', Util.eng(R, 3, 'Ω'));
      html += row('Current', Util.eng(i, 4, 'A'));
      html += row('Voltage drop', Util.eng(i * R, 4, 'V'));
      html += row('Dissipation', Util.eng(i * i * R, 3, 'W'));
      if (g) {
        html += row('Ampacity (chassis)', g.chassis + ' A', over > 1 ? 'bad' : over > 0.7 ? 'warn' : '');
        html += row('Current density', Util.eng(Math.abs(i) / g.area, 3, 'A/mm²'));
        html += heatRows(over);
      }
      box.innerHTML = html;
      return;
    }

    const st = stateFor(o);
    const def = Parts.CATALOG[o.type];

    if (def.pins.length === 2) {
      html += row('Voltage across', Util.eng(st.voltage, 4, 'V'));
      html += row('Current', Util.eng(st.current, 4, 'A'));
      html += row('Power', Util.eng(st.power, 3, 'W'));
    } else if (o.type === 'probe' || o.type === 'ground') {
      html += row('Node voltage', Util.eng(pinV(o, 0), 4, 'V'));
    }

    const hf = Parts.heatFraction(o.type, o.props, st);
    if (hf > 0) html += heatRows(hf);

    switch (o.type) {
      case 'resistor': {
        // the load percentage itself is in the thermal block above
        html += row('Package rating', Parts.ratedPower('resistor', o.props) + ' W');
        const tol = parseFloat(o.props.tol);
        const r = +o.props.r;
        html += row('Tolerance band', `${Util.eng(r * (1 - tol / 100), 4, 'Ω')} … ${Util.eng(r * (1 + tol / 100), 4, 'Ω')}`);
        break;
      }
      case 'capacitor': {
        const vc = o.vc || 0;
        html += row('Plate voltage', Util.eng(vc, 4, 'V'));
        html += row('Charge', Util.eng(vc * (+o.props.c), 3, 'C'));
        html += row('Stored energy', Util.eng(0.5 * (+o.props.c) * vc * vc, 3, 'J'));
        const f = Math.abs(vc) / Math.max(1e-9, +o.props.vmax);
        html += row('Voltage rating', (f * 100).toFixed(0) + '% of ' + Util.eng(+o.props.vmax, 3, 'V'),
          f > 1 ? 'bad' : f > 0.8 ? 'warn' : '');
        if (Parts.CAP_TYPES[o.props.kind] && Parts.CAP_TYPES[o.props.kind].polar && vc < -0.5)
          html += row('Polarity', 'REVERSE BIASED', 'bad');
        break;
      }
      case 'inductor': {
        const i = o.iL || 0;
        html += row('Coil current', Util.eng(i, 4, 'A'));
        html += row('Stored energy', Util.eng(0.5 * (+o.props.l) * i * i, 3, 'J'));
        const f = Math.abs(i) / Math.max(1e-9, +o.props.imax);
        html += row('Saturation', (f * 100).toFixed(0) + '%', f > 1 ? 'bad' : f > 0.8 ? 'warn' : '');
        break;
      }
      case 'led': {
        const s = Parts.LED_SPECS[o.props.color];
        const i = Math.abs(st.current);
        html += row('Forward voltage', Util.eng(st.voltage, 3, 'V'));
        html += row('Forward current', Util.eng(i, 3, 'A'));
        const f = i / Math.max(1e-9, +o.props.imax);
        html += row('Relative brightness', (Util.clamp(Math.pow(f, 0.45), 0, 2) * 100).toFixed(0) + '%');
        if (s && s.wl) html += row('Peak wavelength', s.wl + ' nm');
        break;
      }
      case 'diode':
        html += row('Junction drop', Util.eng(st.voltage, 3, 'V'));
        break;
      case 'bjt': {
        const e = S.netlist.elements.find(x => x.id === o.id && x.kind === 'Q');
        if (e) {
          html += row('Ic', Util.eng(e.ic, 4, 'A'));
          html += row('Ib', Util.eng(e.ib, 4, 'A'));
          html += row('Ie', Util.eng(e.ie, 4, 'A'));
          html += row('Vbe', Util.eng(e.vbeOut, 3, 'V'));
          html += row('Vce', Util.eng(e.vce, 3, 'V'));
          html += row('β (operating)', isFinite(e.beta) ? e.beta.toFixed(1) : '—');
          const region = e.vbeOut > 0.4 && e.vce > 0.3 ? 'forward active'
            : e.vbeOut > 0.4 ? 'saturation' : 'cut-off';
          html += row('Region', region);
        }
        break;
      }
      case 'battery': {
        const v = (+o.props.v) * (+o.props.cells || 1);
        html += row('Open-circuit EMF', Util.eng(v, 4, 'V'));
        html += row('Internal drop', Util.eng(Math.abs(st.current) * (+o.props.r) * (+o.props.cells || 1), 4, 'V'));
        break;
      }
      case 'fuse':
        html += row('Rating', Util.eng(+o.props.rating, 3, 'A') + ' ' + (o.props.speed || ''));
        html += row('State', o.blown ? 'BLOWN' : 'intact', o.blown ? 'bad' : '');
        break;
      case 'lamp':
        html += row('Filament resistance', Util.eng(o.rLamp || 0, 3, 'Ω'));
        html += row('Of rated power', ((st.power / Math.max(1e-9, +o.props.pnom)) * 100).toFixed(0) + '%');
        break;
      case 'pot': {
        const f = Util.clamp((+o.props.pos) / 100, 0, 1);
        const t = o.props.taper === 'logarithmic' ? Math.pow(f, 2.5) : f;
        html += row('Wiper ↔ pin 1', Util.eng((+o.props.r) * t, 3, 'Ω'));
        html += row('Wiper ↔ pin 2', Util.eng((+o.props.r) * (1 - t), 3, 'Ω'));
        html += row('Wiper voltage', Util.eng(pinV(o, 2), 4, 'V'));
        break;
      }
      case 'crystal': {
        const P = o.props;
        const freq = +P.freq, cm = +P.cm, c0 = +P.c0, rm = +P.rm, cl = +P.cload;
        const lm = Parts.motionalL(freq, cm);
        const fp = Parts.parallelResonance(freq, cm, c0, cl);
        html += row('Series resonance fs', Util.eng(freq, 6, 'Hz'));
        html += row('Parallel resonance fp', Util.eng(fp, 6, 'Hz'));
        html += row('Pull range fp − fs', Util.eng(fp - freq, 3, 'Hz') +
          '  (' + Math.round((fp - freq) / freq * 1e6) + ' ppm)');
        html += row('Motional L', Util.eng(lm, 4, 'H'));
        html += row('Motional C', Util.eng(cm, 3, 'F'));
        html += row('Q (unloaded)', Math.round(Parts.crystalQ(freq, cm, rm)).toLocaleString());
        const el0 = S.netlist ? S.netlist.elements.find(x => x.id === o.id && x.xtal) : null;
        if (el0) html += row('Motional current', Util.eng(el0.i || 0, 3, 'A'));
        html += row('Timestep needed', Util.eng(1 / (freq * 500), 2, 's'));
        break;
      }

      case 'xo': {
        const e = S.netlist ? S.netlist.elements.find(x => x.id === o.id && x.clock) : null;
        const vcc = pinV(o, 0) - pinV(o, 1);
        html += row('Supply', Util.eng(vcc, 3, 'V'), vcc > 0.5 ? '' : 'bad');
        html += row('Frequency', Util.eng(+o.props.freq, 6, 'Hz'));
        html += row('Period', Util.eng(1 / Math.max(1e-9, +o.props.freq), 4, 's'));
        html += row('Output', Util.eng(pinV(o, 3) - pinV(o, 1), 4, 'V'));
        if (e) {
          html += row('State', e.drive === 'off' ? 'disabled (EN low)' : e.state ? 'HIGH' : 'LOW',
            e.drive === 'off' ? 'warn' : '');
          html += row('Enable pin', e.enState ? 'enabled' : 'held low',
            e.enState ? '' : 'warn');
        }
        html += row('Cycles elapsed', S.sim
          ? Math.floor(S.sim.t * (+o.props.freq)).toLocaleString() : '0');
        break;
      }

      default: {
        if (!Parts.isLogicIC(o.type)) break;
        const spec = Parts.LOGIC_ICS[o.type];
        const vcc = pinV(o, spec.vcc) - pinV(o, spec.gnd);
        html += row('Supply', Util.eng(vcc, 3, 'V'), vcc > 0.5 ? '' : 'bad');
        if (vcc <= 0.5) { html += row('State', 'no supply — wire VCC and GND', 'bad'); break; }
        const th = Parts.logicThresholds(o.props.family || '74HC', vcc);
        html += row('Thresholds', `${Util.eng(th.vil, 2, 'V')} low / ${Util.eng(th.vih, 2, 'V')} high`);
        html += row('Output impedance', Util.eng(th.rout, 2, 'Ω'));
        const gates = S.netlist ? S.netlist.elements.filter(e => e.id === o.id && e.logic) : [];
        for (const e of gates) {
          const bits = e.logic.ins.map((n, k) => (e.inState[k] ? 1 : 0)).join(' ');
          html += row(`Gate ${e.gate + 1}  (${bits})`, e.state ? 'HIGH' : 'LOW',
            e.state ? 'warn' : '');
        }
        break;
      }

    }
    box.innerHTML = html;
  }

  function renderSummary() {
    if (!S.sim || !S.netlist) { el.circuitSummary.innerHTML = ''; return; }
    let pSupply = 0, iSupply = 0;
    for (const c of S.doc.comps) {
      if (c.type === 'battery' || c.type === 'vsource' || c.type === 'vac') {
        const st = stateFor(c);
        pSupply += Math.abs(st.voltage * st.current);
        iSupply += Math.abs(st.current);
      }
    }
    el.circuitSummary.innerHTML =
      '<div class="ro-title">Circuit</div>' +
      row('Parts', String(S.doc.comps.length)) +
      row('Wires', String(S.doc.wires.length)) +
      row('Supply current', Util.eng(iSupply, 3, 'A')) +
      row('Supply power', Util.eng(pSupply, 3, 'W'));
  }

  // ------------------------------------------------------------ hover card
  function showHover(o, sx, sy) {
    const card = el.hoverCard;
    let html;
    if (isWire(o)) {
      const p = o.props;
      const R = Parts.wireResistance(p.gauge, +p.len || 0.1, +p.temp || 20, p.material);
      const i = currentOf(o);
      html = `<div class="hc-title">AWG ${p.gauge} ${p.color} wire</div>` +
        `<div class="hc-row"><span>length</span><b>${Util.eng(+p.len, 3, 'm')}</b></div>` +
        `<div class="hc-row"><span>R</span><b>${Util.eng(R, 3, 'Ω')}</b></div>` +
        `<div class="hc-row"><span>I</span><b>${Util.eng(i, 3, 'A')}</b></div>` +
        `<div class="hc-row"><span>drop</span><b>${Util.eng(i * R, 3, 'V')}</b></div>`;
    } else {
      const st = stateFor(o);
      const def = Parts.CATALOG[o.type];
      html = `<div class="hc-title">${def.name}</div>`;
      if (def.pins.length === 2) {
        html += `<div class="hc-row"><span>V</span><b>${Util.eng(st.voltage, 4, 'V')}</b></div>` +
          `<div class="hc-row"><span>I</span><b>${Util.eng(st.current, 4, 'A')}</b></div>` +
          `<div class="hc-row"><span>P</span><b>${Util.eng(st.power, 3, 'W')}</b></div>`;
      } else {
        html += `<div class="hc-row"><span>V</span><b>${Util.eng(pinV(o, 0), 4, 'V')}</b></div>`;
      }
    }
    card.innerHTML = html;
    card.classList.remove('hidden');
    const r = card.getBoundingClientRect();
    const maxX = canvas.clientWidth - r.width - 10;
    card.style.left = Util.clamp(sx + 16, 8, Math.max(8, maxX)) + 'px';
    card.style.top = Util.clamp(sy + 16, 8, canvas.clientHeight - r.height - 10) + 'px';
  }
  function hideHover() { el.hoverCard.classList.add('hidden'); }

  // =============================================================== FILE I/O
  async function saveAs() {
    const path = await window.bridge.saveDialog({
      defaultPath: (S.docName || 'circuit') + '.circuit',
      data: serialize(),
      filters: [{ name: 'Circuit', extensions: ['circuit'] }]
    });
    if (path) { S.filePath = path; S.docName = path.split('/').pop().replace(/\.circuit$/, ''); updateDocName(); }
  }
  async function save() {
    if (!S.filePath) return saveAs();
    await window.bridge.writeFile({ filePath: S.filePath, data: serialize() });
    flash('Saved');
  }
  async function open() {
    const res = await window.bridge.openDialog();
    if (!res) return;
    deserialize(res.data);
    S.filePath = res.filePath;
    S.docName = res.filePath.split('/').pop().replace(/\.circuit$/, '');
    updateDocName();
    zoomFit();
  }
  async function exportPng() {
    const data = canvas.toDataURL('image/png').split(',')[1];
    await window.bridge.saveBinaryDialog({
      defaultPath: (S.docName || 'circuit') + '.png',
      base64: data,
      filters: [{ name: 'PNG image', extensions: ['png'] }]
    });
  }
  function updateDocName() { el.docName.textContent = S.docName; }
  function flash(msg) {
    el.banner.textContent = msg;
    el.banner.className = 'banner info';
    setTimeout(() => { updateWarnings(); }, 1200);
  }

  function loadExample(name) {
    const ex = Examples.get(name);
    pushUndo();
    S.doc.comps = ex.comps;
    S.doc.wires = ex.wires;
    S.docName = ex.name;
    S.filePath = null;
    S.sel.clear();
    updateDocName();
    markDirty(true);
    setTimeout(zoomFit, 30);
  }

  // ============================================================== CONTROLS
  function setRunning(v) {
    S.running = v;
    el.btnRun.classList.toggle('running', v);
    $('runGlyph').textContent = v ? '❚❚' : '▶';
    $('runLabel').textContent = v ? 'Pause' : 'Run';
  }
  function resetSim() {
    markDirty(true);
    if (S.sim) S.sim.t = 0;
    scope.clear();
  }

  function bindUI() {
    el.btnRun.addEventListener('click', () => setRunning(!S.running));
    el.btnStep.addEventListener('click', () => {
      if (S.dirty) rebuild();
      if (S.sim) { for (let i = 0; i < 50; i++) { S.sim.step(S.dt); scope.sample(S.doc, S.sim, S.netlist); } }
    });
    el.btnReset.addEventListener('click', resetSim);
    el.selSpeed.addEventListener('change', () => { S.speed = parseFloat(el.selSpeed.value); });
    el.selWindow.addEventListener('change', () => { scope.window = parseFloat(el.selWindow.value); });
    el.chkAuto.addEventListener('change', () => { scope.autoScale = el.chkAuto.checked; });
    el.btnClearScope.addEventListener('click', () => scope.clear());
    el.btnScopeHide.addEventListener('click', () => toggleScope());
    el.chkIdeal.addEventListener('change', () => { S.idealWires = el.chkIdeal.checked; markDirty(); });
    el.chkSnap.addEventListener('change', () => { S.snapE24 = el.chkSnap.checked; });
    el.palSearch.addEventListener('input', () => buildPalette(el.palSearch.value.trim().toLowerCase()));

    for (const b of document.querySelectorAll('.pal-tools .tool'))
      b.addEventListener('click', () => setTool(b.dataset.tool));

    const tog = (btn, key, after) => btn.addEventListener('click', () => {
      S.show[key] = !S.show[key];
      btn.classList.toggle('on', S.show[key]);
      if (after) after();
    });
    tog(el.tglVolt, 'volt');
    tog(el.tglCurrent, 'current');
    tog(el.tglValues, 'values');
    tog(el.tglHeat, 'heat', () => {
      el.heatLegend.classList.toggle('hidden', !S.show.heat);
      S.selDirty = true;                       // readout gains/loses its heat rows
    });
    tog(el.tglScope, 'scope', () => el.scopePanel.classList.toggle('collapsed', !S.show.scope));

    canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', () => { if (S.wireAnchor) endWireRun(); });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('mouseleave', hideHover);

    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      switch (e.key) {
        case 'Enter': if (S.wireAnchor) { e.preventDefault(); endWireRun(); } break;
        case 'Escape':
          // first Escape just ends the wire run; a second one drops the tool
          if (S.wireAnchor) { endWireRun(); break; }
          S.placing = null; setTool('select'); S.sel.clear(); S.selDirty = true; renderInspector(); break;
        case 'v': case 'V': setTool('select'); break;
        case 'w': case 'W': setTool('wire'); break;
        case 'r': case 'R': rotateSelection(e.shiftKey ? -1 : 1); break;
        case 'f': case 'F': flipSelection(); break;
        case 'Delete': case 'Backspace': e.preventDefault(); deleteSelection(); break;
        case ' ': e.preventDefault(); setRunning(!S.running); break;
      }
    });

    window.bridge.onMenu(action => {
      switch (action) {
        case 'new': pushUndo(); S.doc = { comps: [], wires: [] }; S.sel.clear(); S.docName = 'Untitled'; S.filePath = null; updateDocName(); markDirty(true); break;
        case 'open': open(); break;
        case 'save': save(); break;
        case 'saveAs': saveAs(); break;
        case 'exportPng': exportPng(); break;
        case 'undo': undo(); break;
        case 'redo': redo(); break;
        case 'copy': copySelection(); break;
        case 'cut': copySelection(); deleteSelection(); break;
        case 'paste': pasteClipboard(); break;
        case 'duplicate': duplicateSelection(); break;
        case 'delete': deleteSelection(); break;
        case 'selectAll':
          S.sel = new Set([...S.doc.comps.map(c => c.id), ...S.doc.wires.map(w => w.id)]);
          S.selDirty = true; renderInspector(); break;
        case 'rotate': rotateSelection(); break;
        case 'flip': flipSelection(); break;
        case 'toggleRun': setRunning(!S.running); break;
        case 'resetSim': resetSim(); break;
        case 'stepSim': el.btnStep.click(); break;
        case 'toggleVoltages': el.tglVolt.click(); break;
        case 'toggleCurrent': el.tglCurrent.click(); break;
        case 'toggleValues': el.tglValues.click(); break;
        case 'toggleHeat': el.tglHeat.click(); break;
        case 'toggleScope': el.tglScope.click(); break;
        case 'zoomIn': zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1.2); break;
        case 'zoomOut': zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1 / 1.2); break;
        case 'zoomFit': zoomFit(); break;
      }
    });
    window.bridge.onExample(loadExample);
  }

  function toggleScope() {
    S.show.scope = !S.show.scope;
    el.tglScope.classList.toggle('on', S.show.scope);
    el.scopePanel.classList.toggle('collapsed', !S.show.scope);
  }

  // ================================================================== INIT
  function init() {
    canvas = $('canvas');
    ctx = canvas.getContext('2d');
    Object.assign(el, {
      palList: $('palList'), palSearch: $('palSearch'),
      inspTitle: $('inspTitle'), inspSub: $('inspSub'), inspBody: $('inspBody'),
      inspReadout: $('inspReadout'), circuitSummary: $('circuitSummary'),
      btnRun: $('btnRun'), btnStep: $('btnStep'), btnReset: $('btnReset'),
      selSpeed: $('selSpeed'), selWindow: $('selWindow'), chkAuto: $('chkAuto'),
      btnClearScope: $('btnClearScope'), btnScopeHide: $('btnScopeHide'),
      chkIdeal: $('chkIdeal'), chkSnap: $('chkSnapE24'),
      tglVolt: $('tglVolt'), tglCurrent: $('tglCurrent'), tglValues: $('tglValues'),
      tglHeat: $('tglHeat'), tglScope: $('tglScope'), heatLegend: $('heatLegend'),
      scopePanel: $('scopePanel'), hoverCard: $('hoverCard'), banner: $('banner'),
      docName: $('docName'), stSim: $('stSim'), stNodes: $('stNodes'), stIter: $('stIter')
    });

    scope = new Scope.ScopeView($('scopeCanvas'));
    scope.window = parseFloat(el.selWindow.value);

    buildPalette();
    bindUI();
    loadExample('led');
    setRunning(true);
    requestAnimationFrame(frame);
  }

  document.addEventListener('DOMContentLoaded', init);

  return S;
})();
