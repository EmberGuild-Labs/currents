'use strict';
/* Numeric helpers, dense LU solver, and engineering-notation formatting. */

const Util = (() => {

  // ---------------------------------------------------------------- matrices

  /** Dense LU factorisation with partial pivoting. Returns false if singular. */
  function luFactor(a, n, pivot) {
    for (let i = 0; i < n; i++) pivot[i] = i;
    for (let k = 0; k < n; k++) {
      let max = 0, maxRow = -1;
      for (let i = k; i < n; i++) {
        const v = Math.abs(a[i][k]);
        if (v > max) { max = v; maxRow = i; }
      }
      if (maxRow < 0 || max < 1e-18) return false;
      if (maxRow !== k) {
        const t = a[maxRow]; a[maxRow] = a[k]; a[k] = t;
        const p = pivot[maxRow]; pivot[maxRow] = pivot[k]; pivot[k] = p;
      }
      const akk = a[k][k];
      for (let i = k + 1; i < n; i++) {
        const f = a[i][k] / akk;
        a[i][k] = f;
        if (f === 0) continue;
        const ai = a[i], ak = a[k];
        for (let j = k + 1; j < n; j++) ai[j] -= f * ak[j];
      }
    }
    return true;
  }

  /** Solve LUx = Pb in place on `b`, writing the answer into `x`. */
  function luSolve(a, n, pivot, b, x) {
    for (let i = 0; i < n; i++) x[i] = b[pivot[i]];
    for (let i = 1; i < n; i++) {
      let s = x[i];
      const ai = a[i];
      for (let j = 0; j < i; j++) s -= ai[j] * x[j];
      x[i] = s;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = x[i];
      const ai = a[i];
      for (let j = i + 1; j < n; j++) s -= ai[j] * x[j];
      x[i] = s / ai[i];
    }
    return x;
  }

  function zeros2(n) {
    const m = new Array(n);
    for (let i = 0; i < n; i++) m[i] = new Float64Array(n);
    return m;
  }

  // -------------------------------------------------------------- formatting

  const PREFIXES = [
    [1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''],
    [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']
  ];

  /** 4700 -> "4.7k". Keeps `sig` significant digits. */
  function eng(value, sig = 3, unit = '') {
    // the prefix belongs to the unit ("15 mA"), not to the number ("15m A")
    const join = (num, prefix) => unit ? `${num} ${prefix}${unit}` : `${num}${prefix}`;
    if (value === null || value === undefined || !isFinite(value)) return '—';
    const sign = value < 0 ? '-' : '';
    let v = Math.abs(value);
    if (v === 0) return join('0', '');
    if (v < 1e-15) return join(sign + v.toExponential(2), '');
    let scale = 1, prefix = '';
    for (const [s, p] of PREFIXES) {
      if (v >= s * 0.999999) { scale = s; prefix = p; break; }
    }
    let n = v / scale;
    let out;
    if (n >= 100) out = n.toFixed(Math.max(0, sig - 3));
    else if (n >= 10) out = n.toFixed(Math.max(0, sig - 2));
    else out = n.toFixed(Math.max(0, sig - 1));
    if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
    return join(sign + out, prefix);
  }

  /** Parse "4k7", "4.7k", "10meg", "2u2", "1n" into a number. */
  function parseEng(text) {
    if (typeof text === 'number') return text;
    if (!text) return NaN;
    let s = String(text).trim().replace(/\s+/g, '');
    s = s.replace(/(ohms?|Ω|F|H|V|A|Hz|s)$/i, '');
    s = s.replace(/^meg$/i, '1e6');
    const m = s.match(/^([+-]?\d*\.?\d*)(meg|[TGMkKmuµnpf])?(\d*)$/);
    if (!m) { const f = parseFloat(s); return isFinite(f) ? f : NaN; }
    const mult = {
      T: 1e12, G: 1e9, meg: 1e6, M: 1e6, k: 1e3, K: 1e3,
      m: 1e-3, u: 1e-6, 'µ': 1e-6, n: 1e-9, p: 1e-12, f: 1e-15
    };
    let base = m[1];
    const suf = m[2];
    const frac = m[3];
    if (frac && suf) base = base + '.' + frac;          // "4k7" style
    const num = parseFloat(base);
    if (!isFinite(num)) return NaN;
    return suf ? num * (mult[suf] ?? 1) : num;
  }

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgbToCss(r, g, b, a = 1) {
    return a >= 1 ? `rgb(${r | 0},${g | 0},${b | 0})` : `rgba(${r | 0},${g | 0},${b | 0},${a})`;
  }
  function mixHex(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    return rgbToCss(lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t));
  }

  function uid(prefix = 'c') {
    return prefix + Math.random().toString(36).slice(2, 9);
  }

  return { luFactor, luSolve, zeros2, eng, parseEng, clamp, lerp, hexToRgb, rgbToCss, mixHex, uid };
})();
