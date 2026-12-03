/* AQRAP BANK — theme engine: presets, image palette extraction, themed emblem */
(function (root) {
  'use strict';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  function hexToRgb(h) { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); const n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  const rgbToHex = c => '#' + c.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  function rgbToHsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
    if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
    return [h, s, l];
  }
  function hslToRgb([h, s, l]) {
    h = (((h % 360) + 360) % 360) / 360;
    const f = n => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }
  const hsl = (h, s, l) => rgbToHex(hslToRgb([h, clamp(s, 0, 1), clamp(l, 0, 1)]));
  const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
  function lum(hex) { const c = hexToRgb(hex).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; }
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  /* Build a full, contrast-safe theme from 3 seed colours */
  function build({ id, name, mode, bg, accent, accent2 }) {
    const dark = mode !== 'light';
    const [bh, bs] = rgbToHsl(hexToRgb(bg));
    let [ah, as, al] = rgbToHsl(hexToRgb(accent));
    as = Math.min(as, .88);
    al = dark ? clamp(al, .6, .8) : clamp(al, .3, .45);
    const a1 = hsl(ah, as * .65, Math.min(.94, al + .25)), a2 = hsl(ah, as, Math.min(.86, al + .08)),
      a3 = hsl(ah, as, al), a4 = hsl(ah, as * .9, Math.max(.14, al - .25));
    const g2 = accent2 || hsl(ah + 45, as, al);
    const ink = contrast(a2, '#ffffff') >= 3.2 ? '#ffffff' : '#14100A';
    const bsat = Math.min(bs, .5);
    const v = dark ? {
      '--bg': hsl(bh, bsat, .035), '--bg2': hsl(bh, bsat, .085),
      '--surface': rgba(hsl(bh, bsat * .8, .12), .9), '--surface-solid': hsl(bh, bsat * .8, .11), '--surface2': hsl(bh, bsat * .8, .17),
      '--line': 'rgba(255,255,255,.075)', '--fill': 'rgba(255,255,255,.05)', '--fill2': 'rgba(255,255,255,.09)',
      '--text': hsl(bh, .15, .95), '--muted': hsl(bh, .12, .64),
      '--card1': hsl(bh, bsat * .8 + .06, .17), '--card2': hsl(bh, bsat * .8, .045),
      '--in': '#2ED39A', '--out': '#FF5C73', '--shadow-c': 'rgba(0,0,0,.7)',
      '--sheet1': hsl(bh, bsat * .8, .135), '--sheet2': hsl(bh, bsat * .8, .085), '--scrim': 'rgba(0,0,0,.6)'
    } : {
      '--bg': hsl(bh, Math.min(bs, .35), .965), '--bg2': hsl(bh, Math.min(bs, .35), .925),
      '--surface': 'rgba(255,255,255,.9)', '--surface-solid': '#ffffff', '--surface2': hsl(bh, .2, .94),
      '--line': 'rgba(10,15,30,.09)', '--fill': 'rgba(10,15,30,.045)', '--fill2': 'rgba(10,15,30,.08)',
      '--text': hsl(bh, .25, .11), '--muted': hsl(bh, .1, .42),
      '--card1': hsl(ah, Math.min(as, .45), .24), '--card2': hsl(ah, Math.min(as, .45), .07),
      '--in': '#0E9F6E', '--out': '#D93451', '--shadow-c': 'rgba(20,25,40,.16)',
      '--sheet1': '#ffffff', '--sheet2': hsl(bh, .25, .97), '--scrim': 'rgba(15,20,35,.35)'
    };
    Object.assign(v, {
      '--a1': a1, '--a2': a2, '--a3': a3, '--a4': a4, '--gold': dark ? a2 : a3, '--gold-hi': a1, '--gold-lo': a4, '--ink': ink,
      '--gold-grad': `linear-gradient(135deg, ${a1} 0%, ${a2} 38%, ${a3} 70%, ${a4} 100%)`,
      '--line-gold': rgba(a3, .4), '--glow': rgba(a3, dark ? .22 : .18), '--glow2': rgba(g2, dark ? .18 : .14),
      '--glow-strong': rgba(a2, .55), '--accent2': g2,
      '--in-bg': rgba(v['--in'], .13), '--out-bg': rgba(v['--out'], .13)
    });
    return { id, name, mode: dark ? 'dark' : 'light', seed: { mode, bg, accent, accent2 }, vars: v, swatch: [v['--bg'], a2, g2, v['--card1']] };
  }

  const PRESETS = [
    ['obsidian', 'ذهب أسود', 'dark', '#0B0E15', '#D9B878', '#5562D9'],
    ['sapphire', 'ياقوت الليل', 'dark', '#060B1C', '#6E9BFF', '#A57BFF'],
    ['emerald', 'خزنة الزمرد', 'dark', '#05120E', '#4FD8A8', '#D9B878'],
    ['rose', 'ذهب وردي', 'dark', '#150C10', '#EAA79A', '#B86E86'],
    ['titanium', 'تيتانيوم', 'dark', '#0D0F12', '#C8D0DA', '#7D8CA3'],
    ['amethyst', 'جمشت ملكي', 'dark', '#0E0818', '#B98FFF', '#FF7AC6'],
    ['carbon', 'كربون أحمر', 'dark', '#0C0A0B', '#FF5A5F', '#FFA24A'],
    ['aurora', 'أورورا', 'dark', '#040A12', '#5EF2D6', '#A66BFF'],
    ['ocean', 'محيط عميق', 'dark', '#03141A', '#35C8DA', '#3A7BFF'],
    ['ivory', 'عاجي ذهبي', 'light', '#F6F1E7', '#A07A3C', '#C9A462'],
    ['pearl', 'لؤلؤ', 'light', '#F2F4F9', '#3D5AFE', '#00BFA5'],
    ['sand', 'رمال', 'light', '#F4ECE1', '#C0663F', '#6B8F71']
  ].map(([id, name, mode, bg, accent, accent2]) => build({ id, name, mode, bg, accent, accent2 }));

  /* ---------- palette extraction from an image (k-means, k-means++ seeding) ---------- */
  async function analyzeImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const W = 110, H = Math.max(1, Math.round(W * img.naturalHeight / img.naturalWidth));
      const cv = document.createElement('canvas'); cv.width = W; cv.height = Math.min(H, 260);
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0, cv.width, cv.height);
      const d = cx.getImageData(0, 0, cv.width, cv.height).data;
      const pts = [];
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) pts.push([d[i], d[i + 1], d[i + 2]]);
      if (!pts.length) throw new Error('empty');
      const K = 8, dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
      const cents = [pts[Math.floor(pts.length / 2)].slice()];
      while (cents.length < K) {               // deterministic k-means++: farthest point
        let best = null, bd = -1;
        for (let i = 0; i < pts.length; i += 3) { const m = Math.min(...cents.map(c => dist(c, pts[i]))); if (m > bd) { bd = m; best = pts[i]; } }
        cents.push(best.slice());
      }
      const asg = new Int32Array(pts.length);
      for (let it = 0; it < 14; it++) {
        const sum = cents.map(() => [0, 0, 0, 0]);
        for (let i = 0; i < pts.length; i++) {
          let bi = 0, bd = Infinity;
          for (let k = 0; k < K; k++) { const dd = dist(cents[k], pts[i]); if (dd < bd) { bd = dd; bi = k; } }
          asg[i] = bi; const s = sum[bi]; s[0] += pts[i][0]; s[1] += pts[i][1]; s[2] += pts[i][2]; s[3]++;
        }
        sum.forEach((s, k) => { if (s[3]) cents[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
      }
      const counts = new Array(K).fill(0); asg.forEach(k => counts[k]++);
      let pal = cents.map((c, k) => { const hex = rgbToHex(c); const [h, s, l] = rgbToHsl(c); return { hex, share: counts[k] / pts.length, h, s, l }; })
        .filter(p => p.share > .006).sort((a, b) => b.share - a.share);
      // merge near-duplicates
      pal = pal.reduce((acc, p) => { const twin = acc.find(q => dist(hexToRgb(q.hex), hexToRgb(p.hex)) < 500); if (twin) twin.share += p.share; else acc.push(p); return acc; }, []);

      const avgL = pal.reduce((s, p) => s + p.l * p.share, 0);
      const mode = avgL < .52 ? 'dark' : 'light';
      const big = pal.filter(p => p.share > .04);
      const bgC = (big.length ? big : pal).slice().sort((a, b) => mode === 'dark' ? a.l - b.l : b.l - a.l)[0];
      const score = p => p.s * (1 - Math.abs(p.l - .55) * 1.3) * Math.pow(p.share, .3);
      const cands = pal.filter(p => p !== bgC && p.s > .22 && p.l > .18 && p.l < .9).sort((a, b) => score(b) - score(a));
      const accent = cands[0] ? cands[0].hex : (mode === 'dark' ? '#D9B878' : '#A07A3C');
      const a2 = cands.find(p => cands[0] && hueDist(p.h, cands[0].h) > 35);
      return { palette: pal.slice(0, 8), mode, bg: bgC.hex, accent, accent2: a2 ? a2.hex : null, thumb: cv.toDataURL('image/jpeg', .7) };
    } finally { URL.revokeObjectURL(url); }
  }

  /* ---------- apply ---------- */
  const APPEAR_DEFAULT = { themeId: 'obsidian', custom: [], shine: 'soft', bg: 'aurora', finish: 'glass', motion: 'full' };
  function findTheme(ap) { return PRESETS.concat(ap.custom || []).find(t => t.id === ap.themeId) || PRESETS[0]; }
  function apply(ap) {
    const t = findTheme(ap), r = document.documentElement;
    Object.entries(t.vars).forEach(([k, v]) => r.style.setProperty(k, v));
    const data = { mode: t.mode, shine: ap.shine, bg: ap.bg, finish: ap.finish, motion: ap.motion };
    Object.entries(data).forEach(([k, v]) => { r.dataset[k] = v; });
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = t.vars['--bg'];
    r.style.colorScheme = t.mode;
    try { localStorage.setItem('aq-theme', JSON.stringify({ vars: t.vars, data })); } catch (e) {}
    return t;
  }

  /* ---------- themed emblem (watch hands forming an A) ---------- */
  const MARK = `<g transform="translate(0 0) scale(1.0)"><circle r="184" fill="none" style="stroke:var(--a3)" stroke-opacity=".55" stroke-width="2.6"/><line x1="17.77" y1="-169.07" x2="18.40" y2="-175.04" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="35.34" y1="-166.29" x2="36.59" y2="-172.15" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="52.53" y1="-161.68" x2="54.39" y2="-167.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="69.15" y1="-155.30" x2="71.59" y2="-160.78" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="99.92" y1="-137.53" x2="103.45" y2="-142.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="113.75" y1="-126.33" x2="117.77" y2="-130.79" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="126.33" y1="-113.75" x2="130.79" y2="-117.77" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="137.53" y1="-99.92" x2="142.39" y2="-103.45" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="155.30" y1="-69.15" x2="160.78" y2="-71.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="161.68" y1="-52.53" x2="167.39" y2="-54.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="166.29" y1="-35.34" x2="172.15" y2="-36.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="169.07" y1="-17.77" x2="175.04" y2="-18.40" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="169.07" y1="17.77" x2="175.04" y2="18.40" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="166.29" y1="35.34" x2="172.15" y2="36.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="161.68" y1="52.53" x2="167.39" y2="54.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="155.30" y1="69.15" x2="160.78" y2="71.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="137.53" y1="99.92" x2="142.39" y2="103.45" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="126.33" y1="113.75" x2="130.79" y2="117.77" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="113.75" y1="126.33" x2="117.77" y2="130.79" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="99.92" y1="137.53" x2="103.45" y2="142.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="69.15" y1="155.30" x2="71.59" y2="160.78" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="52.53" y1="161.68" x2="54.39" y2="167.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="35.34" y1="166.29" x2="36.59" y2="172.15" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="17.77" y1="169.07" x2="18.40" y2="175.04" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-17.77" y1="169.07" x2="-18.40" y2="175.04" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-35.34" y1="166.29" x2="-36.59" y2="172.15" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-52.53" y1="161.68" x2="-54.39" y2="167.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-69.15" y1="155.30" x2="-71.59" y2="160.78" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-99.92" y1="137.53" x2="-103.45" y2="142.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-113.75" y1="126.33" x2="-117.77" y2="130.79" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-126.33" y1="113.75" x2="-130.79" y2="117.77" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-137.53" y1="99.92" x2="-142.39" y2="103.45" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-155.30" y1="69.15" x2="-160.78" y2="71.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-161.68" y1="52.53" x2="-167.39" y2="54.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-166.29" y1="35.34" x2="-172.15" y2="36.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-169.07" y1="17.77" x2="-175.04" y2="18.40" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-169.07" y1="-17.77" x2="-175.04" y2="-18.40" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-166.29" y1="-35.34" x2="-172.15" y2="-36.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-161.68" y1="-52.53" x2="-167.39" y2="-54.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-155.30" y1="-69.15" x2="-160.78" y2="-71.59" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-137.53" y1="-99.92" x2="-142.39" y2="-103.45" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-126.33" y1="-113.75" x2="-130.79" y2="-117.77" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-113.75" y1="-126.33" x2="-117.77" y2="-130.79" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-99.92" y1="-137.53" x2="-103.45" y2="-142.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-69.15" y1="-155.30" x2="-71.59" y2="-160.78" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-52.53" y1="-161.68" x2="-54.39" y2="-167.39" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-35.34" y1="-166.29" x2="-36.59" y2="-172.15" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><line x1="-17.77" y1="-169.07" x2="-18.40" y2="-175.04" style="stroke:var(--a3)" stroke-opacity=".4" stroke-width="1.4"/><g><rect x="-7.5" y="-176" width="5" height="26" rx="1" fill="url(#hL)"/><rect x="2.5" y="-176" width="5" height="26" rx="1" fill="url(#hL)"/></g><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(30)"/><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(60)"/><rect x="-2.6" y="-176" width="5.2" height="22" rx="1" fill="url(#hL)" transform="rotate(90)"/><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(120)"/><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(150)"/><rect x="-2.6" y="-176" width="5.2" height="22" rx="1" fill="url(#hL)" transform="rotate(180)"/><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(210)"/><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(240)"/><rect x="-2.6" y="-176" width="5.2" height="22" rx="1" fill="url(#hL)" transform="rotate(270)"/><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(300)"/><rect x="-2.6" y="-176" width="5.2" height="16" rx="1" fill="url(#hL)" transform="rotate(330)"/><g><path d="M0 24 L-1.8 0 L-0.9 -146 L0 -152 L0.9 -146 L1.8 0 Z" fill="url(#hD)"/><path d="M0 24 L-1.8 0 L-0.9 -146 L0 -152 Z" fill="url(#hL)"/></g><g transform="rotate(21)"><path d="M0 -12 L-6.08 -2 L-13.50 30.00 L0 150 Z" fill="url(#hL)"/><path d="M0 -12 L6.08 -2 L13.50 30.00 L0 150 Z" fill="url(#hD)"/></g><g transform="rotate(-21)"><path d="M0 -12 L-4.95 -2 L-11.00 30.00 L0 150 Z" fill="url(#hL)"/><path d="M0 -12 L4.95 -2 L11.00 30.00 L0 150 Z" fill="url(#hD)"/></g><circle r="15" fill="url(#hH)"/><circle r="15" fill="none" style="stroke:var(--a4)" stroke-opacity=".55" stroke-width="1.2"/><circle r="5" fill="#141822"/><circle cx="-1.4" cy="-1.6" r="1.4" fill="#fff" fill-opacity=".55"/></g>`;
  let n = 0;
  function emblem(cls) {
    const p = 'e' + (++n) + '_';
    return `<svg class="${cls || ''}" viewBox="-190 -190 380 380" aria-hidden="true"><defs>
<linearGradient id="${p}L" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--a1)"/><stop offset=".55" style="stop-color:var(--a2)"/><stop offset="1" style="stop-color:var(--a3)"/></linearGradient>
<linearGradient id="${p}D" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--a3)"/><stop offset="1" style="stop-color:var(--a4)"/></linearGradient>
<radialGradient id="${p}H" cx=".38" cy=".32" r=".75"><stop offset="0" style="stop-color:var(--a1)"/><stop offset=".5" style="stop-color:var(--a2)"/><stop offset="1" style="stop-color:var(--a4)"/></radialGradient>
</defs>${MARK.replace(/url\(#h/g, 'url(#' + p)}</svg>`;
  }

  root.THEME = { PRESETS, build, analyzeImage, apply, findTheme, emblem, APPEAR_DEFAULT, contrast };
})(self);
