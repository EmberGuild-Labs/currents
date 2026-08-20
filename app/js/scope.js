'use strict';
/* Rolling oscilloscope: captures probe node voltages and meter readings and
   draws them on a small CRT-styled canvas. */

const Scope = (() => {
  const COLORS = {
    amber: '#ffb648', cyan: '#5ec8ff', magenta: '#ff7ad9',
    green: '#48d18b', white: '#e8eef8'
  };

  class Trace {
    constructor(id, label, color, unit) {
      this.id = id; this.label = label; this.color = color; this.unit = unit;
      this.cap = 4096;
      this.t = new Float64Array(this.cap);
      this.v = new Float64Array(this.cap);
      this.head = 0; this.count = 0;
    }
    push(t, v) {
      this.t[this.head] = t; this.v[this.head] = v;
      this.head = (this.head + 1) % this.cap;
      if (this.count < this.cap) this.count++;
    }
    clear() { this.head = 0; this.count = 0; }
    at(i) { const k = (this.head - this.count + i + this.cap) % this.cap; return [this.t[k], this.v[k]]; }
  }

  class ScopeView {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.traces = new Map();
      this.window = 0.02;          // seconds shown
      this.autoScale = true;
      this.yRange = 5;
      this.lastSample = -1;
    }

    sync(doc, sim, netlist) {
      const seen = new Set();
      for (const c of doc.comps) {
        if (c.type === 'probe') {
          const id = c.id;
          seen.add(id);
          if (!this.traces.has(id)) {
            this.traces.set(id, new Trace(id, c.name || ('V(' + id.slice(-3) + ')'),
              COLORS[c.props.trace] || COLORS.amber, 'V'));
          }
          const tr = this.traces.get(id);
          tr.color = COLORS[c.props.trace] || COLORS.amber;
          tr.label = c.name || tr.label;
        } else if (c.type === 'voltmeter' || c.type === 'ammeter') {
          seen.add(c.id);
          if (!this.traces.has(c.id)) {
            this.traces.set(c.id, new Trace(c.id,
              (c.type === 'voltmeter' ? 'V' : 'I') + '(' + c.id.slice(-3) + ')',
              c.type === 'voltmeter' ? COLORS.cyan : COLORS.green,
              c.type === 'voltmeter' ? 'V' : 'A'));
          }
        }
      }
      for (const k of [...this.traces.keys()]) if (!seen.has(k)) this.traces.delete(k);
    }

    sample(doc, sim, netlist) {
      if (!sim || !netlist) return;
      const t = sim.t;
      for (const c of doc.comps) {
        const tr = this.traces.get(c.id);
        if (!tr) continue;
        if (c.type === 'probe') {
          const offs = Parts.pinOffsets(c.type, c.rot, c.flip);
          const k = netlist.nodeOfKey.get((c.x + offs[0][0]) + ',' + (c.y + offs[0][1]));
          tr.push(t, k === undefined ? 0 : (sim.v[k] || 0));
        } else if (c.type === 'voltmeter') {
          const offs = Parts.pinOffsets(c.type, c.rot, c.flip);
          const a = netlist.nodeOfKey.get((c.x + offs[0][0]) + ',' + (c.y + offs[0][1]));
          const b = netlist.nodeOfKey.get((c.x + offs[1][0]) + ',' + (c.y + offs[1][1]));
          tr.push(t, (a === undefined ? 0 : sim.v[a]) - (b === undefined ? 0 : sim.v[b]));
        } else if (c.type === 'ammeter') {
          tr.push(t, sim.currents.get(c.id) || 0);
        }
      }
    }

    clear() { for (const tr of this.traces.values()) tr.clear(); }

    draw(sim) {
      const cv = this.canvas, ctx = this.ctx;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== w * dpr || cv.height !== h * dpr) {
        cv.width = w * dpr; cv.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // CRT background
      ctx.fillStyle = '#080c12';
      ctx.fillRect(0, 0, w, h);
      const gl = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
      gl.addColorStop(0, 'rgba(40,90,80,0.16)');
      gl.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gl; ctx.fillRect(0, 0, w, h);

      const pad = { l: 42, r: 10, t: 8, b: 18 };
      const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;

      // determine y range
      let lo = -1, hi = 1;
      const tEnd = sim ? sim.t : 0;
      const tStart = tEnd - this.window;
      if (this.autoScale) {
        lo = Infinity; hi = -Infinity;
        for (const tr of this.traces.values()) {
          for (let i = 0; i < tr.count; i++) {
            const [tt, vv] = tr.at(i);
            if (tt < tStart) continue;
            if (vv < lo) lo = vv;
            if (vv > hi) hi = vv;
          }
        }
        if (!isFinite(lo) || !isFinite(hi)) { lo = -1; hi = 1; }
        // a flat trace still deserves a sensible scale around its own value
        if (hi - lo < Math.abs(hi) * 1e-6 + 1e-12) {
          const pad = Math.max(Math.abs(hi) * 0.5, 1e-9);
          hi += pad; lo -= pad;
        }
        const m = (hi - lo) * 0.12; lo -= m; hi += m;
        this.yRange = [lo, hi];
      } else {
        lo = -this.yRange; hi = this.yRange;
      }

      const X = t => pad.l + ((t - tStart) / this.window) * pw;
      const Y = v => pad.t + ph - ((v - lo) / (hi - lo)) * ph;

      // grid
      ctx.strokeStyle = 'rgba(90,140,130,0.16)';
      ctx.lineWidth = 1;
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = 'rgba(150,180,175,0.6)';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      for (let i = 0; i <= 4; i++) {
        const v = lo + (hi - lo) * (i / 4);
        const y = Y(v);
        ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
        ctx.fillText(Util.eng(v, 3), pad.l - 5, y);
      }
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (let i = 0; i <= 5; i++) {
        const x = pad.l + pw * (i / 5);
        ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
        ctx.fillStyle = 'rgba(150,180,175,0.5)';
        ctx.fillText(Util.eng(tStart + this.window * (i / 5), 3) + 's', x, h - pad.b + 3);
      }
      // zero line
      if (lo < 0 && hi > 0) {
        ctx.strokeStyle = 'rgba(120,190,175,0.35)';
        ctx.beginPath(); ctx.moveTo(pad.l, Y(0)); ctx.lineTo(w - pad.r, Y(0)); ctx.stroke();
      }

      // traces
      ctx.save();
      ctx.beginPath(); ctx.rect(pad.l, pad.t, pw, ph); ctx.clip();
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const tr of this.traces.values()) {
        if (tr.count < 2) continue;
        ctx.strokeStyle = tr.color;
        ctx.shadowColor = tr.color; ctx.shadowBlur = 6;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < tr.count; i++) {
          const [tt, vv] = tr.at(i);
          if (tt < tStart - this.window * 0.05) continue;
          const x = X(tt), y = Y(vv);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      ctx.restore();

      // legend
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      let lx = pad.l + 6, ly = pad.t + 4;
      for (const tr of this.traces.values()) {
        const last = tr.count ? tr.at(tr.count - 1)[1] : 0;
        const text = `${tr.label} ${Util.eng(last, 3, tr.unit)}`;
        ctx.fillStyle = tr.color;
        ctx.fillRect(lx, ly + 3, 8, 2);
        ctx.fillText(text, lx + 12, ly);
        ly += 13;
        if (ly > h - pad.b - 12) { ly = pad.t + 4; lx += 130; }
      }

      if (!this.traces.size) {
        ctx.fillStyle = 'rgba(150,180,175,0.45)';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = '12px ui-sans-serif, system-ui';
        ctx.fillText('Place a Scope Probe, Voltmeter or Ammeter to capture a trace', w / 2, h / 2);
      }
    }
  }

  return { ScopeView, COLORS };
})();
