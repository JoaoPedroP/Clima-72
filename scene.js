// Céu animado em canvas, comandado pela hora e pelo clima escolhidos na linha do tempo.
// Alvo (getTarget): { h, rise, set, cover, dark, rain, storm, heat, wind }
//   h: horas desde a meia-noite local do primeiro dia (contínuo; 30 = 6h do dia seguinte)
//   rise/set: nascer e pôr do sol em horas decimais; demais valores de 0 a 1.

const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const mix = (c1, c2, k) => [lerp(c1[0], c2[0], k), lerp(c1[1], c2[1], k), lerp(c1[2], c2[2], k)];
const rgb = (c, a) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a == null ? 1 : a})`;

// Altura do sol (-1..1) e da lua, a partir do nascer/pôr reais.
function sky(hr, rise, set) {
  const dayLen = set - rise;
  if (hr >= rise && hr <= set) {
    const p = (hr - rise) / dayLen;
    return { sunAlt: Math.sin(Math.PI * p), sunP: p, moonAlt: -1, moonP: 0 };
  }
  const nightLen = 24 - dayLen;
  const p = (((hr - set) % 24) + 24) % 24 / nightLen;
  return { sunAlt: -Math.sin(Math.PI * Math.min(1, p)) * 0.6, sunP: p < 0.5 ? 1 + p : p - 1, moonAlt: Math.sin(Math.PI * p), moonP: p };
}

export function runScene(canvas, getTarget, reduced) {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const stars = [], drops = [], clouds = [];
  for (let i = 0; i < 140; i++) stars.push({ x: rnd(), y: rnd() * 0.7, r: 0.4 + rnd() * 1.2, p: rnd() * 6.28, s: 0.6 + rnd() * 1.6 });
  for (let i = 0; i < 420; i++) drops.push({ x: rnd() * 1.3 - 0.15, y: rnd(), l: 0.03 + rnd() * 0.05, v: 0.9 + rnd() * 0.7 });
  const layout = [[0.10, 0.20, 1.10], [0.55, 0.12, 1.30], [0.80, 0.30, 0.95], [0.30, 0.34, 1.05], [0.95, 0.10, 1.20], [0.42, 0.06, 1.45], [0.68, 0.40, 0.90], [0.18, 0.44, 1.00], [0.86, 0.48, 1.15]];
  layout.forEach((l, i) => clouds.push({ x: l[0], y: l[1], s: l[2], th: i / layout.length, v: 0.006 + rnd() * 0.01 }));
  let cur = null, raf = 0, last = 0, time = 0, flash = 0, flick = 0, nextBolt = 2, bolt = null;

  function puff(ctx, x, y, s, top, bottom, alpha) {
    const g = ctx.createLinearGradient(0, y - 60 * s, 0, y + 30 * s);
    g.addColorStop(0, rgb(top, alpha)); g.addColorStop(1, rgb(bottom, alpha));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y + 8 * s, 92 * s, 26 * s, 0, 0, 6.2832);
    ctx.moveTo(x - 40 * s, y); ctx.arc(x - 44 * s, y, 34 * s, 0, 6.2832);
    ctx.moveTo(x + 10 * s, y); ctx.arc(x, y - 22 * s, 48 * s, 0, 6.2832);
    ctx.moveTo(x + 60 * s, y); ctx.arc(x + 46 * s, y - 4 * s, 36 * s, 0, 6.2832);
    ctx.fill();
    const h = ctx.createRadialGradient(x - 16 * s, y - 52 * s, 2, x - 16 * s, y - 52 * s, 54 * s);
    h.addColorStop(0, `rgba(255,255,255,${0.35 * alpha})`); h.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = h;
    ctx.beginPath(); ctx.arc(x, y - 22 * s, 48 * s, 0, 6.2832); ctx.fill();
  }

  function makeBolt(W, H) {
    const pts = []; let x = W * (0.25 + Math.random() * 0.5), y = H * 0.18;
    pts.push([x, y]);
    while (y < H * 0.92) { y += H * (0.05 + Math.random() * 0.06); x += (Math.random() - 0.5) * W * 0.06; pts.push([x, y]); }
    return pts;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    if (!reduced) time += dt;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const T = getTarget();
    if (!T) return;
    if (!cur || reduced) cur = { ...T };
    const k = 1 - Math.exp(-dt * 2.6);
    const dh = T.h - cur.h;
    cur.h += Math.abs(dh) < 0.002 ? dh : dh * (1 - Math.exp(-dt * (Math.abs(dh) > 6 ? 3.2 : 2.2)));
    for (const key of ['cover', 'dark', 'rain', 'storm', 'heat', 'wind', 'rise', 'set']) cur[key] = lerp(cur[key], T[key], k);

    const hr = ((cur.h % 24) + 24) % 24;
    const { sunAlt, sunP, moonAlt, moonP } = sky(hr, cur.rise, cur.set);
    const day = smooth(-0.18, 0.22, sunAlt), night = 1 - day;
    const { cover, dark } = cur;

    let top = mix([5, 7, 18], [16, 46, 102], day), bot = mix([18, 24, 52], [60, 112, 176], day);
    const dusk = clamp(1 - Math.abs(sunAlt) / 0.32, 0, 1) * (1 - cover * 0.6);
    bot = mix(bot, [196, 102, 58], dusk * 0.75); top = mix(top, [52, 40, 92], dusk * 0.45);
    const grayTop = mix([10, 12, 18], [46, 54, 70], day * (1 - dark * 0.6)), grayBot = mix([20, 24, 34], [86, 96, 112], day * (1 - dark * 0.6));
    top = mix(top, grayTop, cover * 0.85); bot = mix(bot, grayBot, cover * 0.85);
    const skyG = ctx.createLinearGradient(0, 0, 0, H);
    skyG.addColorStop(0, rgb(top)); skyG.addColorStop(1, rgb(bot));
    ctx.fillStyle = skyG; ctx.fillRect(0, 0, W, H);

    const starA = night * (1 - cover * 0.9);
    if (starA > 0.02) {
      for (const st of stars) {
        const tw = 0.55 + 0.45 * Math.sin(time * st.s + st.p);
        ctx.fillStyle = `rgba(235,240,255,${starA * tw})`;
        ctx.beginPath(); ctx.arc(st.x * W, st.y * H, st.r, 0, 6.2832); ctx.fill();
      }
    }

    const R = Math.min(W, H) * 0.11;
    if (sunAlt > -0.25) {
      const sx = W * (0.1 + 0.8 * clamp(sunP, -0.1, 1.1)), sy = H * (0.86 - 0.66 * sunAlt);
      const heat = cur.heat, sr = R * (1 + heat * 0.18), vis = smooth(-0.25, 0.05, sunAlt) * (1 - cover * 0.75);
      const glow = ctx.createRadialGradient(sx, sy, sr * 0.6, sx, sy, sr * (3.4 + heat * 1.6));
      glow.addColorStop(0, `rgba(255,${Math.round(lerp(150, 196, heat))},80,${0.42 * vis})`);
      glow.addColorStop(1, 'rgba(255,160,60,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(sx, sy, sr * 5, 0, 6.2832); ctx.fill();
      if (!reduced && vis > 0.1) {
        ctx.save(); ctx.translate(sx, sy); ctx.rotate(time * 0.08);
        ctx.strokeStyle = `rgba(255,214,120,${0.22 * vis * (0.6 + heat * 0.6)})`; ctx.lineWidth = 2; ctx.lineCap = 'round';
        for (let i = 0; i < 12; i++) {
          const a = i * Math.PI / 6, pul = 1 + 0.08 * Math.sin(time * 1.6 + i);
          ctx.beginPath(); ctx.moveTo(Math.cos(a) * sr * 1.35, Math.sin(a) * sr * 1.35); ctx.lineTo(Math.cos(a) * sr * 1.75 * pul, Math.sin(a) * sr * 1.75 * pul); ctx.stroke();
        }
        ctx.restore();
      }
      const core = ctx.createRadialGradient(sx - sr * 0.35, sy - sr * 0.4, sr * 0.05, sx, sy, sr);
      core.addColorStop(0, `rgba(255,250,224,${vis})`);
      core.addColorStop(0.35, `rgba(255,${Math.round(lerp(190, 214, heat))},${Math.round(lerp(80, 110, heat))},${vis})`);
      core.addColorStop(0.8, `rgba(${Math.round(lerp(220, 238, heat))},110,22,${vis})`);
      core.addColorStop(1, `rgba(150,62,10,${vis})`);
      ctx.fillStyle = core; ctx.beginPath(); ctx.arc(sx, sy, sr, 0, 6.2832); ctx.fill();
    }

    if (moonAlt > -0.2) {
      const mx = W * (0.1 + 0.8 * clamp(moonP, -0.1, 1.1)), my = H * (0.86 - 0.66 * moonAlt), mr = R * 0.8;
      const mv = smooth(-0.2, 0.08, moonAlt) * (1 - cover * 0.8);
      const mg = ctx.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 3.2);
      mg.addColorStop(0, `rgba(190,210,255,${0.22 * mv})`); mg.addColorStop(1, 'rgba(190,210,255,0)');
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, mr * 3.2, 0, 6.2832); ctx.fill();
      const mb = ctx.createRadialGradient(mx - mr * 0.3, my - mr * 0.35, mr * 0.1, mx, my, mr);
      mb.addColorStop(0, `rgba(250,250,255,${mv})`); mb.addColorStop(0.7, `rgba(206,214,236,${mv})`); mb.addColorStop(1, `rgba(140,150,184,${mv})`);
      ctx.fillStyle = mb; ctx.beginPath(); ctx.arc(mx, my, mr, 0, 6.2832); ctx.fill();
      ctx.fillStyle = `rgba(120,130,165,${0.35 * mv})`;
      ctx.beginPath(); ctx.arc(mx + mr * 0.3, my - mr * 0.15, mr * 0.18, 0, 6.2832); ctx.arc(mx - mr * 0.25, my + mr * 0.35, mr * 0.12, 0, 6.2832); ctx.arc(mx + mr * 0.05, my + mr * 0.5, mr * 0.08, 0, 6.2832); ctx.fill();
    }

    const cs = Math.min(W / 900, H / 520) * 1.15 + 0.25;
    const cTop = mix(mix([70, 80, 110], [255, 255, 255], day), mix([40, 44, 58], [150, 160, 178], day), dark);
    const cBot = mix(mix([34, 40, 62], [176, 196, 226], day), mix([16, 18, 26], [70, 78, 96], day), dark);
    for (const c of clouds) {
      const al = smooth(c.th - 0.08, c.th + 0.06, cover);
      if (al < 0.01) continue;
      const span = W + 260 * cs;
      const cx = ((c.x * span + time * c.v * (0.6 + cur.wind) * W) % span) - 130 * cs;
      puff(ctx, cx, H * c.y + 40 * cs, c.s * cs, cTop, cBot, al * 0.92);
    }
    if (dark > 0.05) {
      const shade = ctx.createLinearGradient(0, 0, 0, H * 0.6);
      shade.addColorStop(0, `rgba(6,8,14,${0.55 * dark * cover})`); shade.addColorStop(1, 'rgba(6,8,14,0)');
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
    }

    const nDrops = Math.floor(clamp(cur.rain, 0, 1) * drops.length);
    if (nDrops > 0) {
      const slant = 0.12 + cur.wind * 0.18;
      ctx.strokeStyle = `rgba(176,214,255,${0.28 + cur.rain * 0.3})`; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < nDrops; i++) {
        const d = drops[i];
        if (!reduced) { d.y += d.v * dt * (1.1 + cur.rain * 0.8); if (d.y > 1.05) { d.y = -0.05; d.x = Math.random() * 1.3 - 0.15; } }
        const px = d.x * W + d.y * H * slant, py = d.y * H, len = d.l * H * (0.8 + cur.rain * 0.6);
        ctx.moveTo(px, py); ctx.lineTo(px - len * slant, py - len);
      }
      ctx.stroke();
    }

    if (cur.storm > 0.5 && !reduced) {
      nextBolt -= dt;
      if (nextBolt <= 0) { flash = 1; flick = 1; bolt = makeBolt(W, H); nextBolt = 2.2 + Math.random() * 3.5; }
    }
    if (flash > 0) {
      ctx.fillStyle = `rgba(214,224,255,${flash * 0.32})`; ctx.fillRect(0, 0, W, H);
      if (bolt && flash > 0.25) {
        ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.shadowColor = 'rgba(200,220,255,0.9)'; ctx.shadowBlur = 18;
        ctx.strokeStyle = `rgba(255,255,255,${flash})`; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(bolt[0][0], bolt[0][1]);
        for (let i = 1; i < bolt.length; i++) ctx.lineTo(bolt[i][0], bolt[i][1]);
        ctx.stroke(); ctx.restore();
      }
      const fl = flash;
      flash = Math.max(0, flash - dt * 2.6);
      if (flick && fl > 0.55 && flash <= 0.55) { flash = 0.85; flick = 0; }
    }
  }
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
