'use strict';
/* Canvas rendering: schematic symbols drawn with a bit of physical character
   (colour bands, polarity stripes, LED glow) plus live overlays for voltage,
   current flow and measured values. */

const Renderer = (() => {

  const THEME = {
    bg: '#0c0f16',
    bgGlow: '#121826',
    grid: '#1a2233',
    gridMajor: '#243049',
    ink: '#c9d3e6',
    inkDim: '#7d8aa3',
    lead: '#9fb0cc',
    accent: '#ffb648',
    select: '#5ec8ff',
    hot: '#ff5a52',
    cold: '#4a8fff',
    ok: '#48d18b',
    warn: '#ffb648',
    danger: '#ff5a52',
    node: '#5ec8ff'
  };

  let G = 22;                                   // pixels per grid unit at zoom 1

  function setGrid(g) { G = g; }

  // ---------------------------------------------------------------- helpers
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function voltageColor(v, span) {
    const t = Util.clamp(v / (span || 5), -1, 1);
    if (t >= 0) return Util.mixHex('#8b93a3', '#ff5a52', t);
    return Util.mixHex('#8b93a3', '#4a8fff', -t);
  }

  /** thickness in px for a given AWG at current zoom */
  function wireWidth(gauge, scale) {
    const g = Parts.AWG[gauge];
    const mm = g ? g.dia : 0.64;
    return Util.clamp(1.4 + Math.sqrt(mm) * 2.1, 1.6, 11) * Util.clamp(scale, 0.55, 1.6);
  }

  // ============================================================== BACKGROUND
  function drawBackground(ctx, view, w, h) {
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, w, h);

    const grd = ctx.createRadialGradient(w * 0.5, h * 0.38, 0, w * 0.5, h * 0.38, Math.max(w, h) * 0.75);
    grd.addColorStop(0, 'rgba(40,60,100,0.20)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, w, h);

    const s = G * view.zoom;
    if (s < 6) return;
    const x0 = Math.floor(-view.x / s) - 1, y0 = Math.floor(-view.y / s) - 1;
    const nx = Math.ceil(w / s) + 2, ny = Math.ceil(h / s) + 2;

    ctx.save();
    ctx.translate(view.x, view.y);
    const dot = Util.clamp(s / 22, 0.6, 1.5);
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= ny; j++) {
        const gx = x0 + i, gy = y0 + j;
        const major = (gx % 5 === 0 && gy % 5 === 0);
        ctx.fillStyle = major ? THEME.gridMajor : THEME.grid;
        const r = major ? dot * 1.4 : dot;
        ctx.beginPath();
        ctx.arc(gx * s, gy * s, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // =================================================================== WIRES
  function drawWire(ctx, w, opts) {
    const s = G;
    const x1 = w.x1 * s, y1 = w.y1 * s, x2 = w.x2 * s, y2 = w.y2 * s;
    const col = Parts.WIRE_COLORS[w.props.color] || '#e8443a';
    const lw = wireWidth(w.props.gauge, opts.zoom) / opts.zoom;

    const i = opts.currents ? (opts.currents.get('wire:' + w.id) || 0) : 0;
    const amp = Parts.AWG[w.props.gauge] ? Parts.AWG[w.props.gauge].chassis : 5;
    const over = Math.abs(i) / amp;

    // insulation shadow
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = lw + 2.5 / opts.zoom;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

    // body
    ctx.strokeStyle = opts.selected ? THEME.select : col;
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

    // specular highlight along the top of the jacket
    if (lw > 3) {
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = lw * 0.3;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    if (over > 1) {                              // over-ampacity: glowing hot
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(255,90,60,${Util.clamp((over - 1) * 0.8, 0.1, 0.7)})`;
      ctx.lineWidth = lw + 6 / opts.zoom;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.restore();
    }

    // heat view: tint the whole run by its share of the ampacity, so a wire
    // that is merely warm reads as warm instead of only showing up once it
    // is already over the limit
    if (opts.showHeat && over > 0.02) {
      const [hr, hg, hb] = heatRgb(over);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = Util.rgbToCss(hr, hg, hb, Util.clamp(0.12 + over * 0.5, 0, 0.7));
      ctx.lineWidth = lw + 5 / opts.zoom;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * `ref` is the largest current anywhere in the circuit. Dot speed and size are
   * scaled against it rather than against an absolute log scale, so a branch
   * carrying a tenth of the main current reads as *slower*, not as dead — which
   * is what made parallel paths look like they carried nothing.
   */
  function drawCurrentDots(ctx, x1, y1, x2, y2, current, phase, zoom, ref) {
    const mag = Math.abs(current);
    if (mag < 1e-9) return;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 2) return;
    const dir = current >= 0 ? 1 : -1;
    const spacing = 46;                                   // world px between dots
    const n = Math.max(1, Math.round(len / spacing));
    // relative magnitude, gamma-compressed so small branches still visibly move
    const rel = Util.clamp(Math.pow(mag / Math.max(mag, ref || mag), 0.4), 0.08, 1);
    const speed = 0.12 + 0.95 * rel;
    const off = ((phase * speed * dir) % 1 + 1) % 1;
    const r = (1.0 + 1.3 * rel) / zoom;
    ctx.fillStyle = THEME.accent;
    ctx.save();
    ctx.globalAlpha = 0.45 + 0.45 * rel;
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < n; k++) {
      const t = (k + off) / n;
      if (t < 0 || t > 1) continue;
      const px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t;
      ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // ============================================================== COMPONENTS
  // Symbols draw in a local frame: pin A at (-G,0), pin B at (+G,0).

  function lead(ctx, x1, x2, y = 0) {
    ctx.strokeStyle = THEME.lead;
    ctx.lineWidth = 1.9;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
  }

  const SYMBOLS = {
    resistor(ctx, c, st) {
      const bw = G * 1.15, bh = G * 0.5;
      lead(ctx, -G, -bw / 2); lead(ctx, bw / 2, G);
      const body = ctx.createLinearGradient(0, -bh / 2, 0, bh / 2);
      const smd = c.props.pkg && c.props.pkg.includes('SMD');
      body.addColorStop(0, smd ? '#3a3f4a' : '#d8c7a4');
      body.addColorStop(0.45, smd ? '#2b2f38' : '#c2ad86');
      body.addColorStop(1, smd ? '#1e2129' : '#a08b66');
      ctx.fillStyle = body;
      roundRect(ctx, -bw / 2, -bh / 2, bw, bh, smd ? 1.5 : bh * 0.42);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.stroke();

      if (!smd) {
        const bands = Parts.resistorBands(+c.props.r, parseFloat(c.props.tol));
        const n = bands.length;
        const startX = -bw * 0.34;
        const step = (bw * 0.5) / Math.max(1, n - 1);
        for (let i = 0; i < n; i++) {
          const x = i === n - 1 ? bw * 0.33 : startX + i * step;
          ctx.fillStyle = bands[i];
          ctx.fillRect(x - bw * 0.035, -bh / 2 + 0.7, bw * 0.07, bh - 1.4);
        }
      } else {
        ctx.fillStyle = '#e8ecf2';
        ctx.font = '600 6px ui-monospace, monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(Util.eng(+c.props.r, 2), 0, 0);
      }
      // dissipation glow
      if (st.power > 0.02) {
        const rated = { '1/8 W axial': 0.125, '1/4 W axial': 0.25, '1/2 W axial': 0.5, '1 W axial': 1, '5 W wirewound': 5, '0805 SMD': 0.125 }[c.props.pkg] || 0.25;
        const f = Util.clamp(st.power / rated, 0, 2.2);
        if (f > 0.6) {
          ctx.save(); ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = `rgba(255,80,40,${Util.clamp((f - 0.6) * 0.5, 0, 0.6)})`;
          roundRect(ctx, -bw / 2 - 3, -bh / 2 - 3, bw + 6, bh + 6, 5); ctx.fill();
          ctx.restore();
        }
      }
    },

    capacitor(ctx, c, st) {
      const polar = (Parts.CAP_TYPES[c.props.kind] || {}).polar;
      const gap = G * 0.26;
      lead(ctx, -G, -gap); lead(ctx, gap, G);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2.4; ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(-gap, -G * 0.52); ctx.lineTo(-gap, G * 0.52); ctx.stroke();
      if (polar) {
        ctx.strokeStyle = '#9fb0cc'; ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(gap + G * 0.34, 0, G * 0.62, Math.PI * 0.62, Math.PI * 1.38);
        ctx.stroke();
        ctx.fillStyle = THEME.inkDim;
        ctx.font = '600 8px ui-sans-serif, system-ui';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('+', -gap - 6, -G * 0.62);
      } else {
        ctx.beginPath(); ctx.moveTo(gap, -G * 0.52); ctx.lineTo(gap, G * 0.52); ctx.stroke();
      }
      // charge shading between the plates
      const v = st.vc || 0;
      const f = Util.clamp(Math.abs(v) / Math.max(1, +c.props.vmax || 25), 0, 1);
      if (f > 0.01) {
        ctx.fillStyle = v >= 0 ? `rgba(255,90,82,${f * 0.5})` : `rgba(74,143,255,${f * 0.5})`;
        ctx.fillRect(-gap + 1.4, -G * 0.5, gap * 2 - 2.8, G);
      }
    },

    inductor(ctx, c, st) {
      const n = 4, r = G * 0.27, span = n * 2 * r;
      lead(ctx, -G, -span / 2); lead(ctx, span / 2, G);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const cx = -span / 2 + r + i * 2 * r;
        ctx.arc(cx, 0, r, Math.PI, 0, false);
      }
      ctx.stroke();
      const f = Util.clamp(Math.abs(st.current || 0) / Math.max(1e-6, +c.props.imax || 1), 0, 1.4);
      if (f > 0.05) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = `rgba(120,190,255,${Util.clamp(f * 0.5, 0, 0.55)})`;
        ctx.lineWidth = 5;
        ctx.beginPath();
        for (let i = 0; i < n; i++) ctx.arc(-span / 2 + r + i * 2 * r, 0, r, Math.PI, 0, false);
        ctx.stroke(); ctx.restore();
      }
    },

    battery(ctx, c) {
      const cells = Util.clamp(+c.props.cells || 1, 1, 4);
      const unit = G * 0.34;
      const total = cells * unit * 2;
      lead(ctx, -G, -total / 2); lead(ctx, total / 2, G);
      ctx.lineCap = 'butt';
      for (let i = 0; i < cells; i++) {
        const x = -total / 2 + i * unit * 2;
        ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(x, -G * 0.52); ctx.lineTo(x, G * 0.52); ctx.stroke();
        ctx.strokeStyle = THEME.inkDim; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(x + unit, -G * 0.26); ctx.lineTo(x + unit, G * 0.26); ctx.stroke();
        if (i < cells - 1) { ctx.strokeStyle = THEME.lead; ctx.lineWidth = 1.9; ctx.beginPath(); ctx.moveTo(x + unit, 0); ctx.lineTo(x + unit * 2, 0); ctx.stroke(); }
      }
      ctx.fillStyle = THEME.inkDim;
      ctx.font = '700 9px ui-sans-serif, system-ui';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('+', -total / 2 - 6, -G * 0.6);
    },

    vsource(ctx, c, st) { circleSource(ctx, 'dc', st); },
    vac(ctx, c, st) { circleSource(ctx, 'ac', st, c.props.wave); },
    isource(ctx, c, st) {
      const r = G * 0.55;
      lead(ctx, -G, -r); lead(ctx, r, G);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * 0.55, 0); ctx.lineTo(r * 0.55, 0); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 0.55, 0); ctx.lineTo(r * 0.15, -r * 0.32); ctx.lineTo(r * 0.15, r * 0.32);
      ctx.closePath(); ctx.fillStyle = THEME.ink; ctx.fill();
    },

    ground(ctx) {
      ctx.strokeStyle = THEME.lead; ctx.lineWidth = 1.9; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, G * 0.42); ctx.stroke();
      ctx.strokeStyle = THEME.ink;
      for (let i = 0; i < 3; i++) {
        const w = G * (0.55 - i * 0.17), y = G * (0.42 + i * 0.19);
        ctx.lineWidth = 2.4 - i * 0.45;
        ctx.beginPath(); ctx.moveTo(-w, y); ctx.lineTo(w, y); ctx.stroke();
      }
    },

    diode(ctx, c, st) {
      const s = G * 0.45;
      lead(ctx, -G, -s); lead(ctx, s, G);
      ctx.fillStyle = '#2b3242'; ctx.strokeStyle = THEME.ink; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-s, -s * 0.95); ctx.lineTo(s * 0.55, 0); ctx.lineTo(-s, s * 0.95); ctx.closePath();
      ctx.fill(); ctx.stroke();
      const zener = (c.props.model || '').includes('47');
      ctx.beginPath(); ctx.moveTo(s * 0.55, -s * 0.95); ctx.lineTo(s * 0.55, s * 0.95);
      if (zener) { ctx.moveTo(s * 0.55, -s * 0.95); ctx.lineTo(s * 0.2, -s * 0.95); ctx.moveTo(s * 0.55, s * 0.95); ctx.lineTo(s * 0.9, s * 0.95); }
      ctx.lineWidth = 2.6; ctx.stroke();
      if (Math.abs(st.current) > 1e-6) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255,150,60,${Util.clamp(Math.log10(Math.abs(st.current) * 1e6) / 6, 0, 0.4)})`;
        ctx.beginPath(); ctx.arc(0, 0, s * 1.5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      }
    },

    led(ctx, c, st) {
      const spec = Parts.LED_SPECS[c.props.color] || Parts.LED_SPECS.red;
      const s = G * 0.45;
      lead(ctx, -G, -s); lead(ctx, s, G);
      const i = Math.max(0, st.current);
      const imax = Math.max(1e-6, +c.props.imax || 0.02);
      // perceived brightness ~ current, gamma-corrected
      const b = Util.clamp(Math.pow(i / imax, 0.45), 0, 1.35);

      if (b > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const rad = s * (2.0 + b * 3.4);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
        g.addColorStop(0, Util.rgbToCss(...Util.hexToRgb(spec.glow), Util.clamp(b * 0.85, 0, 0.9)));
        g.addColorStop(0.35, Util.rgbToCss(...Util.hexToRgb(spec.hex), Util.clamp(b * 0.35, 0, 0.5)));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, rad, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }

      ctx.fillStyle = b > 0.02 ? Util.mixHex('#2b3242', spec.glow, Util.clamp(b, 0, 1)) : '#2b3242';
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-s, -s * 0.95); ctx.lineTo(s * 0.55, 0); ctx.lineTo(-s, s * 0.95); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s * 0.55, -s * 0.95); ctx.lineTo(s * 0.55, s * 0.95);
      ctx.lineWidth = 2.6; ctx.stroke();

      // emission arrows
      ctx.strokeStyle = b > 0.02 ? spec.hex : THEME.inkDim;
      ctx.lineWidth = 1.4;
      for (let k = 0; k < 2; k++) {
        const ox = -s * 0.2 + k * s * 0.55, oy = -s * 1.15;
        ctx.beginPath();
        ctx.moveTo(ox, oy); ctx.lineTo(ox + s * 0.5, oy - s * 0.62); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(ox + s * 0.5, oy - s * 0.62);
        ctx.lineTo(ox + s * 0.22, oy - s * 0.5);
        ctx.lineTo(ox + s * 0.38, oy - s * 0.24);
        ctx.closePath(); ctx.fillStyle = b > 0.02 ? spec.hex : THEME.inkDim; ctx.fill();
      }
    },

    bjt(ctx, c, st) {
      const m = Parts.BJT_MODELS[c.props.model] || Parts.BJT_MODELS['2N3904'];
      const pnp = m.type === 'pnp';
      // base at (-G,0); collector (+G,-G); emitter (+G,+G)
      lead(ctx, -G, -G * 0.32);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-G * 0.32, -G * 0.62); ctx.lineTo(-G * 0.32, G * 0.62); ctx.stroke();

      ctx.lineWidth = 1.9; ctx.strokeStyle = THEME.lead;
      ctx.beginPath(); ctx.moveTo(-G * 0.32, -G * 0.34); ctx.lineTo(G, -G); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-G * 0.32, G * 0.34); ctx.lineTo(G, G); ctx.stroke();

      // emitter arrow
      const ax = -G * 0.32, ay = G * 0.34, bx = G, by = G;
      const t = 0.42, hx = ax + (bx - ax) * t, hy = ay + (by - ay) * t;
      const ang = Math.atan2(by - ay, bx - ax) + (pnp ? Math.PI : 0);
      ctx.save(); ctx.translate(hx, hy); ctx.rotate(ang);
      ctx.fillStyle = THEME.ink;
      ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-3, -3.4); ctx.lineTo(-3, 3.4); ctx.closePath(); ctx.fill();
      ctx.restore();

      ctx.strokeStyle = 'rgba(160,180,215,0.35)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(G * 0.16, 0, G * 0.92, 0, Math.PI * 2); ctx.stroke();

      if (Math.abs(st.current) > 1e-7) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(90,200,255,${Util.clamp(Math.log10(Math.abs(st.current) * 1e6) / 8, 0, 0.3)})`;
        ctx.beginPath(); ctx.arc(G * 0.16, 0, G, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      }
    },

    switch(ctx, c) {
      const s = G * 0.6;
      lead(ctx, -G, -s); lead(ctx, s, G);
      ctx.fillStyle = THEME.lead;
      ctx.beginPath(); ctx.arc(-s, 0, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(s, 0, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = c.props.closed ? THEME.ok : THEME.ink;
      ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-s, 0);
      if (c.props.closed) ctx.lineTo(s, 0); else ctx.lineTo(s * 0.75, -G * 0.62);
      ctx.stroke();
    },

    button(ctx, c) {
      const s = G * 0.55;
      lead(ctx, -G, -s); lead(ctx, s, G);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-s, 0); ctx.lineTo(-s * 0.4, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s * 0.4, 0); ctx.lineTo(s, 0); ctx.stroke();
      const y = c.pressed ? -G * 0.12 : -G * 0.36;
      ctx.beginPath(); ctx.moveTo(-s * 0.6, y); ctx.lineTo(s * 0.6, y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(0, y - G * 0.28); ctx.stroke();
      ctx.fillStyle = c.pressed ? THEME.ok : '#8f2f2f';
      roundRect(ctx, -G * 0.3, y - G * 0.5, G * 0.6, G * 0.24, 2); ctx.fill();
    },

    fuse(ctx, c) {
      const bw = G * 1.1, bh = G * 0.44;
      lead(ctx, -G, -bw / 2); lead(ctx, bw / 2, G);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 1.6;
      roundRect(ctx, -bw / 2, -bh / 2, bw, bh, bh / 2);
      ctx.fillStyle = 'rgba(200,215,240,0.08)'; ctx.fill(); ctx.stroke();
      ctx.strokeStyle = c.blown ? THEME.danger : THEME.lead; ctx.lineWidth = 1.6;
      ctx.beginPath();
      if (c.blown) {
        ctx.moveTo(-bw / 2, 0); ctx.lineTo(-bw * 0.12, 0);
        ctx.moveTo(bw * 0.12, 0); ctx.lineTo(bw / 2, 0);
      } else { ctx.moveTo(-bw / 2, 0); ctx.lineTo(bw / 2, 0); }
      ctx.stroke();
    },

    lamp(ctx, c, st) {
      const r = G * 0.55;
      lead(ctx, -G, -r); lead(ctx, r, G);
      const p = st.power || 0;
      const rated = Math.max(0.01, +c.props.pnom || 5);
      const b = Util.clamp(Math.pow(p / rated, 0.4), 0, 1.3);
      if (b > 0.03) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * (2 + b * 3));
        g.addColorStop(0, `rgba(255,236,190,${b * 0.85})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r * (2 + b * 3), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = b > 0.03 ? Util.mixHex('#2b3242', '#fff2cf', Util.clamp(b, 0, 1)) : '#2b3242';
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = b > 0.03 ? '#fff3d2' : THEME.inkDim; ctx.lineWidth = 1.5;
      const k = r * 0.7;
      ctx.beginPath(); ctx.moveTo(-k, -k); ctx.lineTo(k, k); ctx.moveTo(k, -k); ctx.lineTo(-k, k); ctx.stroke();
    },

    buzzer(ctx, c, st) {
      const r = G * 0.55;
      lead(ctx, -G, -r); lead(ctx, r, G);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2; ctx.fillStyle = '#232a36';
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = THEME.inkDim;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2); ctx.fill();
      if (Math.abs(st.voltage || 0) > (+c.props.vmin || 3)) {
        ctx.strokeStyle = THEME.accent; ctx.lineWidth = 1.3;
        for (let k = 1; k <= 3; k++) {
          ctx.beginPath();
          ctx.arc(0, 0, r + k * 4, -0.7, 0.7); ctx.stroke();
        }
      }
    },

    motor(ctx, c, st) {
      const r = G * 0.6;
      lead(ctx, -G, -r); lead(ctx, r, G);
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2; ctx.fillStyle = '#232a36';
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      upright(ctx, st);
      ctx.fillStyle = THEME.ink;
      ctx.font = '700 11px ui-sans-serif, system-ui';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('M', 0, 0.5);
      ctx.restore();
    },

    pot(ctx, c, st) {
      const bw = G * 1.15, bh = G * 0.46;
      lead(ctx, -G, -bw / 2); lead(ctx, bw / 2, G);
      ctx.fillStyle = '#c2ad86';
      roundRect(ctx, -bw / 2, -bh / 2, bw, bh, bh * 0.4); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.stroke();
      const f = Util.clamp((+c.props.pos || 0) / 100, 0, 1);
      const wx = -bw / 2 + bw * f;
      ctx.strokeStyle = THEME.lead; ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.moveTo(0, -G); ctx.lineTo(0, -bh / 2 - 5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -bh / 2 - 5); ctx.lineTo(wx, -bh / 2 - 1); ctx.stroke();
      ctx.fillStyle = THEME.accent;
      ctx.beginPath(); ctx.moveTo(wx, -bh / 2 - 1); ctx.lineTo(wx - 3.4, -bh / 2 - 7); ctx.lineTo(wx + 3.4, -bh / 2 - 7); ctx.closePath(); ctx.fill();
    },

    voltmeter(ctx, c, st) { meter(ctx, 'V', st, 'v'); },
    ammeter(ctx, c, st) { meter(ctx, 'A', st, 'a'); },

    probe(ctx, c, st) {
      const col = { amber: '#ffb648', cyan: '#5ec8ff', magenta: '#ff7ad9', green: '#48d18b', white: '#e8eef8' }[c.props.trace] || '#ffb648';
      ctx.strokeStyle = col; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -4.5); ctx.lineTo(0, -G * 0.8); ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI * 2); ctx.fill();
    },

    /** Quartz crystal: the quartz blank between two electrode plates. */
    crystal(ctx, c, st) {
      const bw = G * 0.34, plate = G * 0.5;
      lead(ctx, -G, -bw - 3);
      lead(ctx, bw + 3, G);

      ctx.strokeStyle = THEME.ink;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'butt';
      // the two electrode plates
      ctx.beginPath();
      ctx.moveTo(-bw - 3, -plate); ctx.lineTo(-bw - 3, plate);
      ctx.moveTo(bw + 3, -plate); ctx.lineTo(bw + 3, plate);
      ctx.stroke();

      // the quartz blank itself
      ctx.fillStyle = 'rgba(150,190,235,0.16)';
      ctx.strokeStyle = '#9fb6d6';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.rect(-bw, -plate * 0.82, bw * 2, plate * 1.64);
      ctx.fill(); ctx.stroke();

      // a hint of the metal can
      ctx.strokeStyle = 'rgba(159,176,204,0.35)';
      ctx.lineWidth = 1.1;
      roundRect(ctx, -G * 0.62, -G * 0.62, G * 1.24, G * 1.24, 5);
      ctx.stroke();
    },

    /** Oscillator can: VCC top, GND bottom, EN left, OUT right. */
    xo(ctx, c, st) {
      const w = G * 1.5, h = G * 1.5;
      // pin stubs
      ctx.strokeStyle = THEME.lead;
      ctx.lineWidth = 1.9; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -2 * G); ctx.lineTo(0, -h);
      ctx.moveTo(0, 2 * G); ctx.lineTo(0, h);
      ctx.moveTo(-2 * G, 0); ctx.lineTo(-w, 0);
      ctx.moveTo(2 * G, 0); ctx.lineTo(w, 0);
      ctx.stroke();

      // body — the flat metal can
      ctx.fillStyle = '#1b2130';
      ctx.strokeStyle = '#3d4a63';
      ctx.lineWidth = 1.6;
      roundRect(ctx, -w, -h, w * 2, h * 2, 5);
      ctx.fill(); ctx.stroke();
      // the clipped corner real oscillator cans have at pin 1
      ctx.strokeStyle = 'rgba(159,176,204,0.5)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-w, -h + G * 0.42); ctx.lineTo(-w + G * 0.42, -h);
      ctx.stroke();

      upright(ctx, st);
      // a little square wave, so it reads as a clock at a glance
      const running = st && st.clockOn !== false;
      ctx.strokeStyle = running ? THEME.accent : THEME.inkDim;
      ctx.lineWidth = 1.8; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
      const a = G * 0.5, yl = G * 0.26;
      ctx.beginPath();
      ctx.moveTo(-a, yl);
      ctx.lineTo(-a, -yl); ctx.lineTo(-a / 3, -yl);
      ctx.lineTo(-a / 3, yl); ctx.lineTo(a / 3, yl);
      ctx.lineTo(a / 3, -yl); ctx.lineTo(a, -yl);
      ctx.stroke();

      ctx.fillStyle = THEME.inkDim;
      ctx.font = '600 7px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('XO', 0, -G * 0.78);
      ctx.restore();
    },

    /** 14-pin DIP: plastic body, notch, pin stubs, numbers and function names. */
    ic(ctx, c, st) {
      const spec = Parts.LOGIC_ICS[c.type];
      if (!spec) return;
      const halfW = G * 2, halfH = G * 3.5;
      const showPins = c.props.showPins !== false;

      // pin stubs out to the grid points the netlister uses
      ctx.strokeStyle = THEME.lead;
      ctx.lineWidth = 1.9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < Parts.DIP14.length; i++) {
        const [px, py] = Parts.DIP14[i];
        const ex = px < 0 ? -halfW : halfW;
        ctx.moveTo(px * G, py * G); ctx.lineTo(ex, py * G);
      }
      ctx.stroke();

      // body
      ctx.fillStyle = '#1b2130';
      ctx.strokeStyle = '#38445c';
      ctx.lineWidth = 1.6;
      roundRect(ctx, -halfW, -halfH, halfW * 2, halfH * 2, 4);
      ctx.fill(); ctx.stroke();

      // orientation notch at the pin-1 end
      ctx.fillStyle = '#0f1420';
      ctx.beginPath();
      ctx.arc(-halfW + G * 2, -halfH, G * 0.42, 0, Math.PI);
      ctx.fill();

      upright(ctx, st);          // note: upright() does the ctx.save() itself

      // part number down the middle
      ctx.fillStyle = '#e6ebf5';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText((c.props.family || '74HC') + spec.part.slice(2), 0, -G * 0.55);
      ctx.fillStyle = THEME.inkDim;
      ctx.font = '500 8px ui-sans-serif, system-ui';
      ctx.fillText(spec.op.toUpperCase() + ' ×' + spec.gates.length, 0, G * 0.55);
      ctx.restore();

      // pin function labels inside the body, pin numbers outside it
      ctx.font = '500 7.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'middle';
      const outs = new Set(spec.gates.map(g => g.out));
      for (let i = 0; i < Parts.DIP14.length; i++) {
        const [px, py] = Parts.DIP14[i];
        const left = px < 0;
        const y = py * G;
        ctx.save();
        ctx.translate(left ? -halfW : halfW, y);
        if (st && st.rot) ctx.rotate(-(st.rot & 3) * Math.PI / 2);
        if (st && st.flip) ctx.scale(-1, 1);
        // function name sits just inside the body edge, outputs picked out in accent
        const name = spec.labels[i];
        ctx.fillStyle = name === 'VCC' ? '#ff8a6a' : name === 'GND' ? '#8b93a3'
          : outs.has(i) ? THEME.accent : THEME.ink;
        ctx.textAlign = left ? 'left' : 'right';
        ctx.fillText(name, left ? 4 : -4, 0);
        if (showPins) {
          ctx.fillStyle = THEME.inkDim;
          ctx.font = '500 6.5px ui-monospace, monospace';
          ctx.textAlign = left ? 'right' : 'left';
          ctx.fillText(String(i + 1), left ? -3 : 3, -7);
          ctx.font = '500 7.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        }
        ctx.restore();
      }
    },

    label(ctx, c) {
      ctx.fillStyle = THEME.ink;
      ctx.font = `500 ${+c.props.size || 13}px ui-sans-serif, system-ui`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(c.props.text || '', 0, 0);
    }
  };

  /** Counter-rotate so glyphs inside round bodies stay upright. */
  function upright(ctx, st) {
    ctx.save();
    if (st && st.flip) ctx.scale(-1, 1);
    if (st && st.rot) ctx.rotate(-(st.rot & 3) * Math.PI / 2);
  }

  function circleSource(ctx, glyph, st, wave) {
    const r = G * 0.58;
    lead(ctx, -G, -r); lead(ctx, r, G);
    ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2;
    ctx.fillStyle = 'rgba(120,150,200,0.08)';
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    upright(ctx, st);
    ctx.strokeStyle = THEME.ink; ctx.lineWidth = 1.7; ctx.lineCap = 'round';
    if (glyph === 'ac') {
      ctx.beginPath();
      const w = r * 0.62;
      if (wave === 'square' || wave === 'pulse') {
        ctx.moveTo(-w, r * 0.3); ctx.lineTo(-w, -r * 0.3); ctx.lineTo(0, -r * 0.3);
        ctx.lineTo(0, r * 0.3); ctx.lineTo(w, r * 0.3); ctx.lineTo(w, -r * 0.3);
      } else if (wave === 'triangle') {
        ctx.moveTo(-w, r * 0.3); ctx.lineTo(-w / 2, -r * 0.3); ctx.lineTo(w / 2, r * 0.3); ctx.lineTo(w, -r * 0.3);
      } else if (wave === 'sawtooth') {
        ctx.moveTo(-w, r * 0.3); ctx.lineTo(0, -r * 0.3); ctx.lineTo(0, r * 0.3); ctx.lineTo(w, -r * 0.3);
      } else {
        for (let i = 0; i <= 24; i++) {
          const t = i / 24, x = -w + 2 * w * t;
          const y = -Math.sin(t * Math.PI * 2) * r * 0.34;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
      }
      ctx.stroke();
    } else {
      // DC: solid bar over a dashed bar
      ctx.beginPath();
      ctx.moveTo(-r * 0.42, -r * 0.18); ctx.lineTo(r * 0.42, -r * 0.18);
      ctx.stroke();
      ctx.beginPath();
      for (let i = -1; i <= 1; i++) {
        ctx.moveTo(i * r * 0.3 - r * 0.1, r * 0.22);
        ctx.lineTo(i * r * 0.3 + r * 0.1, r * 0.22);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function meter(ctx, glyph, st) {
    const r = G * 0.58;
    lead(ctx, -G, -r); lead(ctx, r, G);
    ctx.strokeStyle = THEME.ink; ctx.lineWidth = 2;
    ctx.fillStyle = '#101722';
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    upright(ctx, st);
    ctx.fillStyle = THEME.ok;
    ctx.font = '700 11px ui-sans-serif, system-ui';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(glyph, 0, 0.5);
    ctx.restore();
  }

  // ---------------------------------------------------------------- heat view
  const HEAT_COOL = Util.hexToRgb('#3b6ea8');   // well within rating
  const HEAT_WARM = Util.hexToRgb('#e8c93a');   // approaching it
  const HEAT_HOT = Util.hexToRgb('#ff3b30');    // at or over it

  /** Colour ramp for a thermal load fraction (1.0 = at the part's rating). */
  function heatRgb(f) {
    f = Util.clamp(f, 0, 1.4);
    const [a, b, t] = f < 0.5
      ? [HEAT_COOL, HEAT_WARM, f / 0.5]
      : [HEAT_WARM, HEAT_HOT, Util.clamp((f - 0.5) / 0.7, 0, 1)];
    return [Util.lerp(a[0], b[0], t), Util.lerp(a[1], b[1], t), Util.lerp(a[2], b[2], t)];
  }

  /** Soft halo behind a part, sized and coloured by how hot it is running. */
  function drawHeatHalo(ctx, cx, cy, radius, frac) {
    if (!(frac > 0.02)) return;
    const [r, g, b] = heatRgb(frac);
    const a = Util.clamp(0.10 + frac * 0.55, 0, 0.75);
    const rad = radius * (0.85 + Util.clamp(frac, 0, 1.4) * 0.55);
    const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    grd.addColorStop(0, Util.rgbToCss(r, g, b, a));
    grd.addColorStop(0.55, Util.rgbToCss(r, g, b, a * 0.45));
    grd.addColorStop(1, Util.rgbToCss(r, g, b, 0));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // --------------------------------------------------------- component draw
  function drawComponent(ctx, c, opts) {
    const st = opts.stateFor(c);
    st.rot = c.rot; st.flip = c.flip;

    // heat halo goes down first, in world space, so rotation doesn't skew it
    if (opts.showHeat && opts.heatOf) {
      const b = bounds(c);
      drawHeatHalo(ctx, c.x * G, c.y * G, Math.max(b.w, b.h) * 0.62, opts.heatOf(c));
    }

    ctx.save();
    ctx.translate(c.x * G, c.y * G);
    ctx.rotate((c.rot & 3) * Math.PI / 2);
    if (c.flip) ctx.scale(-1, 1);

    if (opts.selected) {
      ctx.save();
      ctx.strokeStyle = THEME.select;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.2 / opts.zoom;
      ctx.setLineDash([4 / opts.zoom, 3 / opts.zoom]);
      const b = bounds(c);
      roundRect(ctx, b.x, b.y, b.w, b.h, 4);
      ctx.stroke();
      ctx.restore();
    }

    const fn = SYMBOLS[Parts.CATALOG[c.type] ? Parts.CATALOG[c.type].symbol : c.type] || SYMBOLS[c.type];
    if (fn) fn(ctx, c, st);
    ctx.restore();

    // pins
    const offs = Parts.pinOffsets(c.type, c.rot, c.flip);
    for (const [dx, dy] of offs) {
      ctx.fillStyle = opts.showVoltages
        ? voltageColor(opts.pinVoltage(c, dx, dy), opts.vSpan)
        : 'rgba(159,176,204,0.85)';
      ctx.beginPath();
      ctx.arc((c.x + dx) * G, (c.y + dy) * G, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function bounds(c) {
    const def = Parts.CATALOG[c.type];
    if (!def) return { x: -G, y: -G * 0.7, w: 2 * G, h: 1.4 * G };
    if (c.type === 'ground') return { x: -G * 0.7, y: -G * 0.2, w: G * 1.4, h: G * 1.2 };
    if (c.type === 'probe') return { x: -G * 0.4, y: -G * 0.95, w: G * 0.8, h: G * 1.2 };
    if (c.type === 'label') return { x: -4, y: -10, w: 90, h: 20 };
    if (def.symbol === 'ic') return { x: -G * 2.25, y: -G * 3.75, w: G * 4.5, h: G * 7.5 };
    if (c.type === 'xo') return { x: -G * 1.7, y: -G * 1.7, w: G * 3.4, h: G * 3.4 };
    if (c.type === 'crystal') return { x: -G * 0.75, y: -G * 0.75, w: G * 1.5, h: G * 1.5 };
    if (c.type === 'bjt') return { x: -G * 1.1, y: -G * 1.2, w: G * 2.2, h: G * 2.4 };
    if (c.type === 'pot') return { x: -G * 1.1, y: -G * 1.2, w: G * 2.2, h: G * 1.9 };
    return { x: -G * 1.05, y: -G * 0.78, w: G * 2.1, h: G * 1.56 };
  }

  // ------------------------------------------------------------- value tags
  function drawTag(ctx, c, lines, zoom) {
    if (!lines.length) return;
    // clear the part's own outline rather than assuming a one-grid-tall body,
    // so tall parts (DIP chips) don't get the tag stamped across their middle
    const b = bounds(c);
    const half = (c.rot & 1) ? { x: b.h / 2, y: b.w / 2 } : { x: b.w / 2, y: b.h / 2 };
    const off = (c.rot & 1) ? { x: half.x + 5, y: 0 } : { x: 0, y: half.y + 4 };
    const px = c.x * G + off.x, py = c.y * G + off.y;
    ctx.save();
    ctx.font = `500 ${10.5}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = (c.rot & 1) ? 'left' : 'center';
    ctx.textBaseline = 'top';
    let w = 0;
    for (const l of lines) w = Math.max(w, ctx.measureText(l.t).width);
    const h = lines.length * 12 + 5;
    const bx = (c.rot & 1) ? px - 3 : px - w / 2 - 4;
    ctx.fillStyle = 'rgba(10,14,22,0.72)';
    roundRect(ctx, bx, py - 2, w + 8, h, 3.5); ctx.fill();
    let y = py + 1;
    for (const l of lines) {
      ctx.fillStyle = l.c || THEME.ink;
      ctx.fillText(l.t, (c.rot & 1) ? px + 1 : px, y);
      y += 12;
    }
    ctx.restore();
  }

  return {
    THEME, setGrid, get G() { return G; },
    drawBackground, drawWire, drawComponent, drawCurrentDots, drawTag,
    bounds, voltageColor, wireWidth, roundRect, SYMBOLS, heatRgb, drawHeatHalo
  };
})();
