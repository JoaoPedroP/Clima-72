// Mapa meteorológico: campo de cores contínuo + partículas de vento animadas.
import { RADIUS_KM, fmtTime, fmtDate, sampleGrid } from './lib/weather.js?v=dev';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICON_PLAY = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>';
const ICON_LAYERS = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5M3 16l9 5 9-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
const ICON_CENTER = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="currentColor"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const ICON_FULL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_EXIT = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- paletas ----------
const WIND = [[0, '#3b4fa8'], [8, '#3a7fd0'], [16, '#36b5c9'], [26, '#4fcf7a'], [38, '#b5dd45'], [50, '#f2d23a'], [64, '#f2932f'], [80, '#e0452e'], [100, '#b02a7a'], [130, '#6b1f8a']];
export const LAYERS = {
  temp: { label: 'Temperatura', unit: '°C', min: -5, max: 42, ticks: [0, 10, 20, 30, 40],
    stops: [[-5, '#7a4fc9'], [3, '#4f64dc'], [10, '#3b9fe6'], [15, '#35c9c0'], [19, '#62d672'], [23, '#cfe24d'], [27, '#f6c03c'], [31, '#f1862e'], [35, '#e3422c'], [39, '#b51e4c'], [42, '#7a1040']], fmt: (v) => Math.round(v) },
  precip: { label: 'Chuva', unit: 'mm/h', min: 0, max: 40, sqrt: true, ticks: [0.5, 2, 5, 10, 20, 40], words: [[0.8, 'Fraca'], [5, 'Moderada'], [16, 'Forte'], [40, 'Muito forte']], stops: [[0, '#2f6fd600'], [0.15, '#62b7f033'], [0.5, '#4aa3eb99'], [1.5, '#2f73d8d0'], [3, '#28b463e6'], [6, '#d8e03a'], [12, '#f29a2e'], [25, '#e0402c'], [40, '#c42fd1']], fmt: (v) => (v < 10 ? v.toFixed(1) : Math.round(v)) },
  wind: { label: 'Vento', unit: 'km/h', min: 0, max: 130, ticks: [0, 20, 40, 60, 80, 100], stops: WIND, fmt: (v) => Math.round(v) },
  gust: { label: 'Rajadas', unit: 'km/h', min: 0, max: 130, ticks: [0, 20, 40, 60, 80, 100], stops: WIND, fmt: (v) => Math.round(v) },
  clouds: { label: 'Nuvens', unit: '%', min: 0, max: 100, ticks: [0, 25, 50, 75, 100], stops: [[0, '#9fb4c800'], [15, '#c8d4df22'], [40, '#dbe3eb70'], [70, '#e6ecf1b8'], [100, '#f2f5f8e6']], fmt: (v) => Math.round(v) },
};

const hexA = (c) => [1, 3, 5, 7].map((k) => (k < c.length ? parseInt(c.slice(k, k + 2), 16) : 255));
// Tabela de 256 cores RGBA por camada
for (const L_ of Object.values(LAYERS)) {
  const lut = new Uint8ClampedArray(256 * 4);
  const st = L_.stops.map(([v, c]) => [v, hexA(c)]);
  for (let i = 0; i < 256; i++) {
    const f = i / 255;
    const v = L_.min + (L_.sqrt ? f * f : f) * (L_.max - L_.min);
    let j = 1;
    while (j < st.length - 1 && v > st[j][0]) j++;
    const [a, ca] = st[j - 1], [b, cb] = st[j];
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    for (let k = 0; k < 4; k++) lut[i * 4 + k] = ca[k] + (cb[k] - ca[k]) * t;
  }
  L_.lut = lut;
  L_.norm = (v) => { const f = Math.max(0, Math.min(1, (v - L_.min) / (L_.max - L_.min))); return L_.sqrt ? Math.sqrt(f) : f; };
  L_.css = (v) => { const i = Math.round(L_.norm(v) * 255) * 4; return `rgba(${lut[i]},${lut[i + 1]},${lut[i + 2]},${(lut[i + 3] / 255).toFixed(2)})`; };
}

// Canvas que cobre a tela, numa pane do Leaflet (fica abaixo de popups e marcadores).
function screenCanvas(map, paneName, z, draw) {
  const pane = map.createPane(paneName);
  pane.style.zIndex = z;
  pane.style.pointerEvents = 'none';
  const cv = L.DomUtil.create('canvas', 'wx-canvas', pane);
  const ctx = cv.getContext('2d');
  const reset = () => {
    const s = map.getSize(), r = devicePixelRatio || 1;
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    cv.width = s.x * r; cv.height = s.y * r;
    cv.style.width = `${s.x}px`; cv.style.height = `${s.y}px`;
    ctx.setTransform(r, 0, 0, r, 0, 0);
    draw(ctx, s);
  };
  map.on('moveend zoomend resize viewreset', reset);
  map.on('zoomstart', () => { cv.style.opacity = 0; });
  map.on('zoomend', () => { cv.style.opacity = 1; });
  return { cv, ctx, reset };
}

export function createWeatherMap(el, { onPick }) {
  const st = { grid: null, layer: 'precip', hour: 0, region: null, playing: null };

  const map = L.map(el, { zoomSnap: 0.25, minZoom: 6, zoomControl: false, attributionControl: true }).setView([-6.17, -47.36], 8);
  L.control.zoom({ position: 'topleft' }).addTo(map);
  map.attributionControl.setPrefix(false);
  // Dois fundos gratuitos e sem chave (Esri): mapa escuro e satélite. Se o Esri falhar, usa OpenStreetMap escurecido.
  map.createPane('labels').style.zIndex = 480;
  map.getPane('labels').style.pointerEvents = 'none';
  const ARC = 'https://server.arcgisonline.com/ArcGIS/rest/services';
  const tail = ' · <a href="https://open-meteo.com/">Open-Meteo</a> · <a href="https://leafletjs.com">Leaflet</a>';
  const tile = (path, o = {}) => L.tileLayer(`${ARC}/${path}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 18, maxNativeZoom: 16, ...o });
  const BASES = {
    mapa: {
      label: 'Mapa',
      layers: [
        tile('Canvas/World_Dark_Gray_Base', { attribution: '© <a href="https://www.esri.com/">Esri</a>, HERE, Garmin · © <a href="https://www.openstreetmap.org/copyright">OSM</a>' + tail }),
        tile('Canvas/World_Dark_Gray_Reference', { pane: 'labels', minZoom: 8 }),
      ],
    },
    satelite: {
      label: 'Satélite',
      layers: [
        tile('World_Imagery', { maxNativeZoom: 17, attribution: '© <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics' + tail }),
        tile('Reference/World_Boundaries_and_Places', { pane: 'labels', minZoom: 8 }),
      ],
    },
  };
  let baseKey = 'mapa';
  try { if (BASES[localStorage.getItem('clima72.base')]) baseKey = localStorage.getItem('clima72.base'); } catch {}
  BASES[baseKey].layers.forEach((l) => l.addTo(map));
  let fails = 0, ok = 0;
  for (const b of Object.values(BASES)) {
    b.layers[0].on('tileload', () => { ok++; });
    b.layers[0].on('tileerror', () => {
      if (++fails < 4 || ok > 0) return;
      Object.values(BASES).forEach((x) => x.layers.forEach((l) => map.removeLayer(l)));
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, className: 'osm-dark', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Dados <a href="https://open-meteo.com/">Open-Meteo</a>' }).addTo(map);
    });
  }
  function setBase(k) {
    if (!BASES[k] || k === baseKey) return;
    BASES[baseKey].layers.forEach((l) => map.removeLayer(l));
    baseKey = k;
    BASES[k].layers.forEach((l) => l.addTo(map));
    styleRings();
    try { localStorage.setItem('clima72.base', k); } catch {}
  }
  map.createPane('outline').style.zIndex = 490;

  const circle = L.circle([0, 0], { pane: 'outline', radius: RADIUS_KM * 1000, color: '#ffffff', weight: 1.5, opacity: 0.85, dashArray: '6 6', fill: false, interactive: false }).addTo(map);
  // Anéis de distância (10, 20 km) com rótulo em km no topo de cada anel, inclusive o do raio total.
  const RINGS = [10, 20, RADIUS_KM];
  const rings = RINGS.slice(0, -1).map((km) => L.circle([0, 0], { pane: 'outline', radius: km * 1000, color: '#ffffff', weight: 1, opacity: 0.35, dashArray: '2 6', fill: false, interactive: false }).addTo(map));
  const ringLabels = RINGS.map((km) => L.marker([0, 0], { pane: 'outline', interactive: false, keyboard: false,
    icon: L.divIcon({ className: 'wx-ring-label', html: `<span>${km === RADIUS_KM ? `${km} km` : km}</span>`, iconSize: [40, 14], iconAnchor: [-3, 7] }) }).addTo(map));
  // No satélite o fundo é claro e variado: anéis mais fortes e com contorno escuro.
  function styleRings() {
    const sat = baseKey === 'satelite';
    el.classList.toggle('wx-sat', sat);
    circle.setStyle({ weight: sat ? 2.5 : 1.5, opacity: sat ? 1 : 0.85 });
    rings.forEach((r) => r.setStyle({ weight: sat ? 1.8 : 1, opacity: sat ? 0.9 : 0.35, dashArray: sat ? '4 6' : '2 6' }));
  }
  styleRings();
  const centerMarker = L.marker([0, 0], {
    draggable: true, keyboard: true, title: 'Centro da região (arraste para mudar)',
    icon: L.divIcon({ className: '', html: '<div class="wx-center"></div>', iconSize: [16, 16] }),
  }).addTo(map);
  centerMarker.on('dragend', (e) => { const p = e.target.getLatLng(); onPick(p.lat, p.lng); });

  // ---------- campo de cores ----------
  const RES = 180;
  const off = document.createElement('canvas');
  off.width = off.height = RES;
  const offCtx = off.getContext('2d');
  const img = offCtx.createImageData(RES, RES);

  function fieldAt(key, h) {
    const f = st.grid.fields[key];
    const h0 = Math.floor(h), h1 = Math.min(f.length - 1, h0 + 1), t = h - h0;
    if (t === 0 || h0 === h1) return f[h0];
    const a = f[h0], b = f[h1], out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
    return out;
  }

  function buildField() {
    const g = st.grid, n = g.n, Lr = LAYERS[st.layer];
    const arr = fieldAt(st.layer, st.hour);
    const d = img.data, lut = Lr.lut, span = Lr.max - Lr.min, sq = !!Lr.sqrt;
    for (let y = 0; y < RES; y++) {
      const gy = (y / (RES - 1)) * (n - 1), y0 = Math.min(n - 2, gy | 0), fy = gy - y0;
      const ey = Math.min(y, RES - 1 - y) / (RES * 0.08);
      for (let x = 0; x < RES; x++) {
        const gx = (x / (RES - 1)) * (n - 1), x0 = Math.min(n - 2, gx | 0), fx = gx - x0;
        const i = y0 * n + x0;
        const v = (arr[i] * (1 - fx) + arr[i + 1] * fx) * (1 - fy) + (arr[i + n] * (1 - fx) + arr[i + n + 1] * fx) * fy;
        const li = Math.round((sq ? Math.sqrt(Math.max(0, Math.min(1, (v - Lr.min) / span))) : Math.max(0, Math.min(1, (v - Lr.min) / span))) * 255) * 4;
        const k = (y * RES + x) * 4;
        const edge = Math.min(1, ey, Math.min(x, RES - 1 - x) / (RES * 0.08));
        d[k] = lut[li]; d[k + 1] = lut[li + 1]; d[k + 2] = lut[li + 2]; d[k + 3] = lut[li + 3] * 0.82 * edge;
      }
    }
    offCtx.putImageData(img, 0, 0);
  }

  const field = screenCanvas(map, 'field', 350, (ctx, s) => {
    ctx.clearRect(0, 0, s.x, s.y);
    if (!st.grid) return;
    const a = map.latLngToContainerPoint([st.grid.north, st.grid.west]);
    const b = map.latLngToContainerPoint([st.grid.south, st.grid.east]);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, a.x, a.y, b.x - a.x, b.y - a.y);
  });

  // ---------- partículas de vento ----------
  let U = null, V = null;
  function buildWind() {
    const sp = fieldAt('wind', st.hour), dir = st.grid.fields.dir[Math.round(st.hour)];
    U = new Float32Array(sp.length); V = new Float32Array(sp.length);
    for (let i = 0; i < sp.length; i++) {
      const r = (dir[i] * Math.PI) / 180; // direção DE onde o vento vem
      U[i] = -sp[i] * Math.sin(r); V[i] = -sp[i] * Math.cos(r);
    }
  }
  let parts = [], view = null, raf = 0;
  const wind = screenCanvas(map, 'particles', 460, (ctx, s) => {
    ctx.clearRect(0, 0, s.x, s.y);
    const b = map.getBounds();
    view = { w: s.x, h: s.y, north: b.getNorth(), south: b.getSouth(), west: b.getWest(), east: b.getEast(), k: 0.018 * 2 ** (map.getZoom() - 8) };
    const count = Math.min(1400, Math.round((s.x * s.y) / 1700));
    parts = Array.from({ length: count }, () => spawn({}));
  });
  function spawn(p) {
    p.x = Math.random() * view.w; p.y = Math.random() * view.h;
    p.age = 0; p.max = 40 + Math.random() * 80;
    return p;
  }
  function uvAt(x, y) {
    const lon = view.west + (x / view.w) * (view.east - view.west);
    const lat = view.north - (y / view.h) * (view.north - view.south);
    const u = sampleGrid(st.grid, U, lat, lon);
    if (u === null) return null;
    return [u, sampleGrid(st.grid, V, lat, lon)];
  }
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!U || !view || document.hidden) return;
    const ctx = wind.ctx;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = 'rgba(0,0,0,0.9)';
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const p of parts) {
      const uv = p.age++ > p.max ? null : uvAt(p.x, p.y);
      if (!uv) { spawn(p); continue; }
      const nx = p.x + uv[0] * view.k, ny = p.y - uv[1] * view.k;
      ctx.moveTo(p.x, p.y); ctx.lineTo(nx, ny);
      p.x = nx; p.y = ny;
    }
    ctx.stroke();
  }
  map.on('movestart zoomstart', () => { view = null; wind.ctx.clearRect(0, 0, wind.cv.width, wind.cv.height); });
  map.on('move', () => field.reset());
  if (!reduceMotion) frame();

  // ---------- controles sobre o mapa ----------
  const ui = L.DomUtil.create('div', 'wx-ui', map.getContainer());
  ui.innerHTML = `
    <div class="wx-tools" role="group" aria-label="Ajustes do mapa">
      <button type="button" class="wx-tool wx-center-btn" aria-label="Centralizar no raio de ${RADIUS_KM} km" title="Centralizar">${ICON_CENTER}</button>
      <button type="button" class="wx-tool wx-full-btn" aria-label="Abrir mapa em tela cheia" title="Tela cheia">${ICON_FULL}</button>
    </div>
    <div class="wx-layers">
      <button type="button" class="wx-layer-btn" aria-expanded="false" aria-haspopup="true">${ICON_LAYERS}<span>${LAYERS[st.layer].label}</span></button>
      <div class="wx-menu" hidden>
        ${Object.entries(LAYERS).map(([k, l]) => `<button type="button" data-k="${k}" class="${k === st.layer ? 'on' : ''}" aria-pressed="${k === st.layer}">${l.label}</button>`).join('')}
        <div class="wx-base" role="group" aria-label="Fundo do mapa">
          ${Object.entries(BASES).map(([k, b]) => `<button type="button" data-b="${k}" aria-pressed="${k === baseKey}">${b.label}</button>`).join('')}
        </div>
      </div>
    </div>
    <button type="button" class="wx-exit" hidden>${ICON_EXIT}<span>Sair da tela cheia</span></button>
    <div class="wx-bottom">
      <div class="wx-legend"></div>
      <div class="wx-time">
        <button type="button" class="wx-play" aria-label="Animar previsão">${ICON_PLAY}</button>
        <div class="wx-track" style="--p:0">
          <div class="wx-rail">
            <div class="wx-ticks" aria-hidden="true"></div>
            <div class="wx-fill" aria-hidden="true"></div>
            <input type="range" min="0" max="71" step="1" value="0" aria-label="Hora da previsão">
            <output class="wx-now" aria-hidden="true">Agora</output>
          </div>
          <div class="wx-days"></div>
        </div>
      </div>
    </div>`;
  L.DomEvent.disableClickPropagation(ui);
  L.DomEvent.disableScrollPropagation(ui);
  const $q = (s) => ui.querySelector(s);
  const slider = $q('input[type=range]');

  // Camadas: um botão discreto que abre a lista.
  const layerBtn = $q('.wx-layer-btn'), menu = $q('.wx-menu');
  const openMenu = (open) => { menu.hidden = !open; layerBtn.setAttribute('aria-expanded', String(open)); };
  layerBtn.addEventListener('click', () => openMenu(menu.hidden));
  map.on('click movestart', () => openMenu(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openMenu(false); });
  menu.querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', () => {
    menu.querySelectorAll('button[data-k]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    st.layer = b.dataset.k;
    layerBtn.querySelector('span').textContent = LAYERS[st.layer].label;
    openMenu(false);
    redraw();
  }));

  // Fundo: mapa escuro ou satélite (a escolha fica guardada no aparelho).
  menu.querySelectorAll('button[data-b]').forEach((b) => b.addEventListener('click', () => {
    setBase(b.dataset.b);
    menu.querySelectorAll('button[data-b]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    openMenu(false);
  }));

  // Centralizar e tela cheia (usa a tela cheia do navegador quando existe; no iPhone, ocupa a janela inteira).
  const fitRegion = () => st.region && map.fitBounds(circle.getBounds(), { padding: [30, 30] });
  $q('.wx-center-btn').addEventListener('click', fitRegion);
  const fullBtn = $q('.wx-full-btn'), exitBtn = $q('.wx-exit');
  let full = false;
  function setFull(on) {
    if (on === full) return;
    full = on;
    el.classList.toggle('wx-full', on);
    document.documentElement.classList.toggle('wx-lock', on);
    exitBtn.hidden = !on;
    fullBtn.hidden = on;
    if (on && el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setTimeout(() => { map.invalidateSize(); fitRegion(); }, 120);
    (on ? exitBtn : fullBtn).focus();
  }
  fullBtn.addEventListener('click', () => setFull(true));
  exitBtn.addEventListener('click', () => setFull(false));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && full) setFull(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && full && !document.fullscreenElement) setFull(false); });
  slider.addEventListener('input', () => { stop(); setHour(Number(slider.value)); });
  $q('.wx-play').addEventListener('click', () => (st.playing ? stop() : play()));

  function play() {
    $q('.wx-play').innerHTML = ICON_PAUSE;
    let last = performance.now();
    const step = (t) => {
      const dt = Math.max(0, t - last) / 1000; last = t; // o 1º quadro pode vir com horário anterior
      setHour((st.hour + dt * 1.6) % ((st.grid?.times.length || 72) - 1));      // ~1,6 h de previsão por segundo
      st.playing = requestAnimationFrame(step);
    };
    st.playing = requestAnimationFrame(step);
  }
  function stop() { if (st.playing) cancelAnimationFrame(st.playing); st.playing = null; $q('.wx-play').innerHTML = ICON_PLAY; }

  let lastWindHour = -1;
  function setHour(h) {
    if (st.grid) h = Math.max(0, Math.min(h, st.grid.times.length - 1));
    st.hour = h;
    slider.value = Math.floor(h);
    if (!st.grid) return;
    buildField(); field.reset();
    if (Math.round(h) !== lastWindHour || !st.playing) { lastWindHour = Math.round(h); buildWind(); }
    const t = st.grid.times[Math.floor(h)];
    const label = Math.floor(h) === 0 ? 'Agora' : fmtTime(t).replace(/^./, (c) => c.toUpperCase());
    $q('.wx-now').textContent = label;
    slider.setAttribute('aria-valuetext', label);
    $q('.wx-track').style.setProperty('--p', (h / Math.max(1, st.grid.times.length - 1)).toFixed(4));
    drawLegend();
  }
  function redraw() { setHour(st.hour); }

  function drawLegend() {
    const Lr = LAYERS[st.layer];
    const pos = (v) => Lr.norm(v) * 100;
    const grad = Lr.stops.map(([v, c]) => `${c.length > 7 ? c.slice(0, 7) : c} ${pos(v)}%`).join(',');
    const marks = Lr.words
      ? Lr.words.map(([t, w], k) => `<i class="w${k === Lr.words.length - 1 ? ' end' : ''}" style="left:${pos(t)}%">${w}</i>`).join('')
      : Lr.ticks.map((t) => `<i style="left:${pos(t)}%">${t}</i>`).join('');
    $q('.wx-legend').innerHTML = `<span class="wx-unit">${Lr.words ? Lr.label : `${Lr.label} · ${Lr.unit}`}</span><div class="wx-bar" style="background:linear-gradient(90deg,${grad})">${marks}</div>`;
  }

  // Linha do tempo: faixas por dia (com a data) embaixo e marquinhas de 6 em 6 h no trilho.
  function drawDays() {
    const times = st.grid.times, n = Math.max(1, times.length - 1);
    const starts = [];
    times.forEach((t, i) => { if (i === 0 || t.endsWith('T00:00')) starts.push(i); });
    const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
    $q('.wx-days').innerHTML = starts.map((s0, k) => {
      const e = k + 1 < starts.length ? starts[k + 1] : n;
      const d = times[s0].slice(0, 10);
      const name = s0 === 0 ? 'Hoje' : `${cap(fmtDate(d).split(' ')[0])} ${Number(d.slice(8, 10))}`;
      // Faixa estreita demais (ex.: "Hoje" às 22h) fica sem nome.
      const tiny = (e - s0) / n < 0.07;
      return `<span data-i="${s0 === 0 ? 0 : Math.min(n, s0 + 12)}" style="--a:${(s0 / n).toFixed(4)};--w:${((e - s0) / n).toFixed(4)}" title="${esc(name)}">${tiny ? '' : esc(name)}</span>`;
    }).join('');
    $q('.wx-ticks').innerHTML = times.map((t, i) => {
      const h = Number(t.slice(11, 13));
      if (i === 0 || h % 6) return '';
      return `<i class="${h === 0 ? 'day' : h === 12 ? 'noon' : ''}" style="--x:${(i / n).toFixed(4)}"></i>`;
    }).join('');
  }
  // Tocar no nome do dia leva ao meio-dia daquele dia.
  $q('.wx-days').addEventListener('click', (e) => {
    const sp = e.target.closest('span[data-i]');
    if (!sp) return;
    stop(); setHour(Number(sp.dataset.i));
  });

  // ---------- leitura de valores ----------
  const tip = L.tooltip({ direction: 'top', offset: [0, -10], className: 'wx-tip' });
  function valuesAt(lat, lon) {
    const h = st.hour, o = {};
    for (const k of ['temp', 'precip', 'wind', 'gust', 'clouds']) o[k] = sampleGrid(st.grid, fieldAt(k, h), lat, lon);
    o.dir = sampleGrid(st.grid, st.grid.fields.dir[Math.round(h)], lat, lon);
    return o.temp === null ? null : o;
  }
  // No celular o toque gera um "mousemove" falso; a dica de valor só aparece com mouse de verdade.
  let pointer = 'mouse';
  el.addEventListener('pointerdown', (e) => { pointer = e.pointerType; }, true);
  el.addEventListener('pointermove', (e) => { pointer = e.pointerType; }, true);
  // Toque em controle: inclui o caso do ícone trocado durante o clique (alvo já fora da página).
  const onOverlay = (e) => { const t = e.originalEvent?.target; return !!t && (!t.isConnected || !!t.closest?.('.leaflet-popup, .wx-ui')); };
  map.on('mousemove', (e) => {
    if (!st.grid || pointer !== 'mouse' || onOverlay(e)) { map.closeTooltip(tip); return; }
    const v = valuesAt(e.latlng.lat, e.latlng.lng);
    if (!v) { map.closeTooltip(tip); return; }
    const Lr = LAYERS[st.layer];
    tip.setLatLng(e.latlng).setContent(`<b>${Lr.fmt(v[st.layer])}</b> ${Lr.unit}`);
    if (!map.hasLayer(tip)) tip.addTo(map);
  });
  map.on('mouseout', () => map.closeTooltip(tip));
  const DIRS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  // Toque no mapa com um cartão aberto só fecha o cartão (não abre outro por engano).
  let lastClose = 0;
  map.on('popupclose', () => { lastClose = Date.now(); });

  // Cartão com o tempo de um ponto (toque no mapa).
  function openPoint(latlng) {
    if (!st.grid) return;
    map.closeTooltip(tip);
    const { lat, lng } = latlng;
    const v = valuesAt(lat, lng);
    const inside = st.region && map.distance(latlng, [st.region.lat, st.region.lon]) <= RADIUS_KM * 1000;
    const div = document.createElement('div');
    div.className = 'wx-pop';
    const n1 = (x) => x.toFixed(1).replace('.', ',');
    const when = esc(fmtTime(st.grid.times[Math.floor(st.hour)]));
    div.innerHTML = (v ? `<div class="wx-pop-h"><b>${Math.round(v.temp)}°</b><span>${when}</span></div>
      <dl>
        <div><dt>Chuva</dt><dd>${n1(v.precip)} mm/h</dd></div>
        <div><dt>Nuvens</dt><dd>${Math.round(v.clouds)}%</dd></div>
        <div><dt>Vento</dt><dd>${Math.round(v.wind)} km/h ${DIRS[Math.round(v.dir / 45) % 8]}</dd></div>
        <div><dt>Rajadas</dt><dd>${Math.round(v.gust)} km/h</dd></div>
      </dl>` : '<div>Fora da área com previsão.</div>')
      + (inside ? '' : '<button type="button">Monitorar este local</button>');
    div.querySelector('button')?.addEventListener('click', () => {
      map.closePopup();
      onPick(lat, lng);
    });
    L.popup({ minWidth: 196, maxWidth: 196, className: 'wx-popup', offset: [0, 7], autoPanPaddingTopLeft: [10, 120], autoPanPaddingBottomRight: [10, 140] }).setLatLng(latlng).setContent(div).openOn(map);
  }
  map.on('click', (e) => {
    if (!st.grid || onOverlay(e) || Date.now() - lastClose < 400) return;
    openPoint(e.latlng);
  });

  return {
    map,
    setRegion(lat, lon, name) {
      st.region = { lat, lon };
      st.regionName = name || '';
      circle.setLatLng([lat, lon]); centerMarker.setLatLng([lat, lon]);
      rings.forEach((r) => r.setLatLng([lat, lon]));
      ringLabels.forEach((m, i) => m.setLatLng([lat, lon + RINGS[i] / (111.32 * Math.cos((lat * Math.PI) / 180))]));
      map.fitBounds(circle.getBounds(), { padding: [30, 30] });
    },
    // Hora escolhida na linha do tempo principal (0 = agora).
    setHour(h) {
      if (st.playing) stop();
      setHour(Math.max(0, Math.min(71, h)));
    },
    setGrid(grid) {
      st.grid = grid;
      drawDays();
      setHour(Math.min(st.hour, grid.times.length - 1));
      wind.reset();
    },
  };
}
