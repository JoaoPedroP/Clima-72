import {
  RADIUS_KM, fetchRegion, windowHours, describeCode, dailySummary, computeAlerts,
  alertText, fmtTime, fmtDate, regionStats,
} from './lib/weather.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORE = 'clima72.region';

const state = { region: null, locs: [], layer: 'temp', hour: 0, timer: null };

// ---------- ícones ----------
const ICON = {
  sun: '<circle cx="32" cy="32" r="12" fill="#ffc83d"/><g stroke="#ffc83d" stroke-width="4" stroke-linecap="round"><path d="M32 6v7M32 51v7M6 32h7M51 32h7M13.6 13.6l5 5M45.4 45.4l5 5M13.6 50.4l5-5M45.4 18.6l5-5"/></g>',
  cloud: '<path d="M20 48h26a11 11 0 0 0 0-22 15 15 0 0 0-28 4 9 9 0 0 0 2 18z" fill="#cfd8de" stroke="#8a9aa6" stroke-width="2"/>',
  partly: '<circle cx="24" cy="22" r="10" fill="#ffc83d"/><path d="M22 50h24a10 10 0 0 0 0-20 13 13 0 0 0-25 4 8 8 0 0 0 1 16z" fill="#e6ecef" stroke="#8a9aa6" stroke-width="2"/>',
  fog: '<g stroke="#9aa8b2" stroke-width="4" stroke-linecap="round"><path d="M12 24h40M8 34h44M14 44h36"/></g>',
  drizzle: '<path d="M20 38h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#cfd8de" stroke="#8a9aa6" stroke-width="2"/><g stroke="#3d8fd6" stroke-width="3" stroke-linecap="round"><path d="M24 46v3M34 46v3M44 46v3"/></g>',
  rain: '<path d="M20 36h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#aebbc4" stroke="#6f808c" stroke-width="2"/><g stroke="#1f6fb2" stroke-width="3.5" stroke-linecap="round"><path d="M22 43l-3 8M32 43l-3 8M42 43l-3 8"/></g>',
  storm: '<path d="M20 34h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#7d8b95" stroke="#4e5b64" stroke-width="2"/><path d="M34 36l-8 12h7l-4 10 12-15h-7l4-7z" fill="#ffc83d"/>',
  snow: '<path d="M20 36h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#e6ecef" stroke="#8a9aa6" stroke-width="2"/><g fill="#8fc3ef"><circle cx="24" cy="46" r="3"/><circle cx="34" cy="50" r="3"/><circle cx="44" cy="46" r="3"/></g>',
};
const icon = (code) => `<svg viewBox="0 0 64 64" aria-hidden="true">${ICON[describeCode(code).kind]}</svg>`;

// ---------- escalas de cor ----------
function ramp(stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i];
      const t = (v - a) / (b - a);
      const mix = (x, y) => Math.round(x + (y - x) * t);
      const p = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
      const [r1, g1, b1] = p(ca), [r2, g2, b2] = p(cb);
      return `rgb(${mix(r1, r2)},${mix(g1, g2)},${mix(b1, b2)})`;
    }
  }
  return stops.at(-1)[1];
}
const SCALES = {
  temp: { stops: [[0, '#6aa9ff'], [12, '#8fd3f0'], [20, '#a6e3a1'], [26, '#ffe066'], [32, '#ff9f43'], [38, '#ff4d4d']], unit: '°', fmt: (v) => Math.round(v) },
  precip: { stops: [[0, '#f2f5f7'], [1, '#bfe0ff'], [5, '#5aaaf0'], [15, '#2f6fd6'], [30, '#9b5de5']], unit: '', fmt: (v) => v < 0.1 ? '0' : v.toFixed(1) },
  gust: { stops: [[0, '#eef5ee'], [30, '#c9f0c0'], [50, '#ffe066'], [70, '#ff9f43'], [90, '#ff4d4d']], unit: '', fmt: (v) => Math.round(v) },
  acc: { stops: [[0, '#f2f5f7'], [5, '#bfe0ff'], [20, '#5aaaf0'], [50, '#2f6fd6'], [100, '#9b5de5']], unit: '', fmt: (v) => Math.round(v) },
};
const LAYER_LABEL = { temp: 'Temperatura (°C)', precip: 'Chuva (mm/h)', gust: 'Rajadas (km/h)', acc: 'Chuva acumulada em 72 h (mm)' };

function valueFor(loc, layer, h) {
  const w = windowHours(loc);
  if (layer === 'acc') return w.reduce((s, x) => s + x.precip, 0);
  const x = w[Math.min(h, w.length - 1)];
  return x ? x[layer] : 0;
}

// ---------- mapa ----------
const map = L.map('map', { zoomSnap: 0.5 }).setView([-15.8, -47.9], 4);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18, attribution: '© OpenStreetMap',
}).addTo(map);
const circle = L.circle([0, 0], { radius: RADIUS_KM * 1000, color: '#1f6fb2', weight: 2, fillOpacity: 0.06 }).addTo(map);
const ring = L.circle([0, 0], { radius: RADIUS_KM * 500, color: '#1f6fb2', weight: 1, dashArray: '4 6', fill: false }).addTo(map);
const arrows = L.layerGroup().addTo(map);
let field = null; // camada de cores interpolada (canvas -> imagem)
const hoverTip = L.tooltip({ direction: 'top', offset: [0, -8], className: 'probe' });
const centerMarker = L.marker([0, 0], {
  draggable: true,
  keyboard: true,
  icon: L.divIcon({ className: '', html: '<div style="width:18px;height:18px;border-radius:50%;background:#f25c3b;border:3px solid #fff;box-shadow:0 1px 4px #0008"></div>', iconSize: [18, 18] }),
}).addTo(map);
centerMarker.on('dragend', (e) => { const p = e.target.getLatLng(); selectRegion(p.lat, p.lng); });
// Dentro do raio: mostra o valor do ponto clicado. Fora: oferece monitorar o novo local.
map.on('click', (e) => {
  if (!state.region) return;
  const { lat, lng } = e.latlng;
  if (map.distance(e.latlng, [state.region.lat, state.region.lon]) <= RADIUS_KM * 1000) {
    L.popup().setLatLng(e.latlng).setContent(probeHtml(lat, lng, true)).openOn(map);
    return;
  }
  const div = document.createElement('div');
  div.innerHTML = '<p style="margin:0 0 8px">Monitorar este local?</p><button type="button">Usar como centro</button>';
  div.querySelector('button').addEventListener('click', () => { map.closePopup(); selectRegion(lat, lng); });
  L.popup().setLatLng(e.latlng).setContent(div).openOn(map);
});
map.on('mousemove', (e) => {
  if (!state.locs.length || !state.region) return;
  if (map.distance(e.latlng, [state.region.lat, state.region.lon]) > RADIUS_KM * 1000) { map.closeTooltip(hoverTip); return; }
  hoverTip.setLatLng(e.latlng).setContent(probeHtml(e.latlng.lat, e.latlng.lng, false));
  if (!map.hasLayer(hoverTip)) hoverTip.addTo(map);
});
map.on('mouseout', () => map.closeTooltip(hoverTip));

// Radar ao vivo (RainViewer, gratuito)
let radarLayer = null;
async function loadRadar() {
  try {
    const r = await fetch('https://api.rainviewer.com/public/weather-maps.json');
    const j = await r.json();
    const frame = j.radar.past.at(-1);
    radarLayer = L.tileLayer(`${j.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: 0.6, maxNativeZoom: 7, maxZoom: 18, attribution: 'Radar RainViewer' });
    if ($('radarToggle').checked) radarLayer.addTo(map);
  } catch { $('radarToggle').parentElement.title = 'Radar indisponível no momento'; }
}
$('radarToggle').addEventListener('change', (e) => {
  if (!radarLayer) return;
  if (e.target.checked) radarLayer.addTo(map); else map.removeLayer(radarLayer);
});

// Interpolação pelo inverso da distância (IDW) entre os 15 pontos.
function idw(lat, lon, getV) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
  let num = 0, den = 0;
  for (const l of state.locs) {
    const dx = (lon - l.lon) * kx, dy = (lat - l.lat) * ky;
    const d2 = dx * dx + dy * dy;
    const v = getV(l);
    if (d2 < 0.01) return v;
    const w = 1 / (d2 * d2 ** 0.5); // potência 3: transições mais nítidas
    num += w * v; den += w;
  }
  return num / den;
}
const currentValue = (lat, lon) => idw(lat, lon, (l) => valueFor(l, state.layer, state.hour));

function probeHtml(lat, lon, full) {
  const sc = SCALES[state.layer];
  const v = currentValue(lat, lon);
  const head = `<b>${sc.fmt(v)}${sc.unit || ''} ${UNIT[state.layer]}</b>`;
  if (!full) return head;
  const h = Math.min(state.hour, 71);
  const at = (k) => idw(lat, lon, (l) => windowHours(l)[h]?.[k] ?? 0);
  const t = windowHours(state.locs[0])[h]?.time;
  return `${head}<br><span class="muted">${esc(t ? fmtTime(t) : '')} · estimativa entre pontos</span><br>`
    + `${Math.round(at('temp'))}°C · chuva ${at('precip').toFixed(1)} mm/h (${Math.round(at('prob'))}%)<br>`
    + `vento ${Math.round(at('wind'))} km/h · rajadas ${Math.round(at('gust'))} km/h`;
}
const UNIT = { temp: '', precip: 'mm/h', gust: 'km/h', acc: 'mm em 72 h' };

const toRgb = (c) => c.startsWith('#') ? [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)) : c.match(/\d+/g).map(Number);

function drawField() {
  if (!state.locs.length) return;
  const sc = SCALES[state.layer];
  const bounds = circle.getBounds();
  const N = 160;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(N, N);
  const n = bounds.getNorth(), so = bounds.getSouth(), w = bounds.getWest(), e = bounds.getEast();
  const vals = state.locs.map((l) => valueFor(l, state.layer, state.hour));
  const c = { lat: state.region.lat, lon: state.region.lon };
  const kx = 111.32 * Math.cos((c.lat * Math.PI) / 180), ky = 110.57;
  for (let y = 0; y < N; y++) {
    const lat = n - ((y + 0.5) / N) * (n - so);
    for (let x = 0; x < N; x++) {
      const lon = w + ((x + 0.5) / N) * (e - w);
      const dk = Math.hypot((lon - c.lon) * kx, (lat - c.lat) * ky);
      if (dk > RADIUS_KM) continue;
      let num = 0, den = 0, hit = null;
      for (let i = 0; i < vals.length; i++) {
        const l = state.locs[i];
        const dx = (lon - l.lon) * kx, dy = (lat - l.lat) * ky;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { hit = vals[i]; break; }
        const wt = 1 / (d2 * d2 ** 0.5);
        num += wt * vals[i]; den += wt;
      }
      const [r, g, b] = toRgb(ramp(sc.stops, hit ?? num / den));
      const k = (y * N + x) * 4;
      // borda suave nos últimos 2 km
      const edge = Math.min(1, (RADIUS_KM - dk) / 2);
      img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = Math.round(165 * edge);
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = cv.toDataURL();
  if (field) { field.setUrl(url); field.setBounds(bounds); } else field = L.imageOverlay(url, bounds, { opacity: 1, interactive: false, className: 'field' }).addTo(map);
  drawArrows();
  drawLegend();
  const t = windowHours(state.locs[0])[state.hour]?.time;
  $('hourLabel').textContent = state.layer === 'acc' ? 'total 72 h' : state.hour === 0 ? 'agora' : fmtTime(t);
}
const drawMarkers = drawField;

// Setas de vento animadas: apontam para onde o vento sopra; tamanho e ritmo pela velocidade.
function drawArrows() {
  arrows.clearLayers();
  state.locs.forEach((l, i) => {
    const w = windowHours(l);
    const x = w[Math.min(state.hour, w.length - 1)];
    if (!x) return;
    const size = Math.round(22 + Math.min(x.wind, 60) * 0.5);
    const dur = Math.max(0.5, 3 - x.wind / 20).toFixed(2);
    const html = `<div class="arrow" style="width:${size}px;height:${size}px;transform:rotate(${(x.dir + 180) % 360}deg)"><svg viewBox="0 0 24 24"><path class="flow" style="animation-duration:${dur}s" d="M12 21V4"/><path d="M6 9l6-6 6 6" class="tip"/></svg></div>`;
    const m = L.marker([l.lat, l.lon], { icon: L.divIcon({ className: '', html, iconSize: [size, size] }), keyboard: false, zIndexOffset: i === 0 ? -100 : 0 });
    m.bindPopup(`<b>${esc(l.label)}</b><br>${esc(fmtTime(x.time))}: ${esc(describeCode(x.code).label)}<br>${Math.round(x.temp)}°C · chuva ${x.precip.toFixed(1)} mm (${x.prob}%)<br>vento ${Math.round(x.wind)} km/h de ${windDir(x.dir)} · rajadas ${Math.round(x.gust)} km/h`);
    m.on('click', (ev) => L.DomEvent.stopPropagation(ev));
    arrows.addLayer(m);
  });
}

// Legenda com degradê, valores mín./máx. atuais na região
const legend = L.control({ position: 'bottomleft' });
legend.onAdd = () => { const d = L.DomUtil.create('div', 'legend'); L.DomEvent.disableClickPropagation(d); return d; };
legend.addTo(map);
function drawLegend() {
  const sc = SCALES[state.layer];
  const vals = state.locs.map((l) => valueFor(l, state.layer, state.hour));
  const lo = sc.stops[0][0], hi = sc.stops.at(-1)[0];
  const grad = sc.stops.map(([v, c]) => `${c} ${((v - lo) / (hi - lo)) * 100}%`).join(',');
  const pos = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  const mn = Math.min(...vals), mx = Math.max(...vals);
  legend.getContainer().innerHTML = `<b>${LAYER_LABEL[state.layer]}</b>
    <div class="bar" style="background:linear-gradient(90deg,${grad})"><i style="left:${pos(mn)}%;width:${Math.max(1, pos(mx) - pos(mn))}%"></i></div>
    <div class="ticks"><span>${sc.fmt(lo)}</span><span>na região: ${sc.fmt(mn)}–${sc.fmt(mx)}</span><span>${sc.fmt(hi)}+</span></div>`;
}

document.querySelectorAll('.layers button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.layers button').forEach((x) => x.classList.toggle('on', x === b));
  state.layer = b.dataset.layer;
  drawMarkers();
}));
$('hourSlider').addEventListener('input', (e) => { state.hour = Number(e.target.value); drawMarkers(); });
$('playBtn').addEventListener('click', () => {
  if (state.timer) { clearInterval(state.timer); state.timer = null; $('playBtn').textContent = '▶'; return; }
  $('playBtn').textContent = '❚❚';
  state.timer = setInterval(() => {
    state.hour = (state.hour + 1) % 72;
    $('hourSlider').value = state.hour;
    drawMarkers();
  }, 450);
});

// ---------- painéis ----------
function renderNow() {
  const c = state.locs[0].current;
  const d = describeCode(c.code);
  $('nowIcon').innerHTML = icon(c.code);
  $('nowTemp').textContent = `${Math.round(c.temp)}°`;
  $('nowLabel').textContent = `${d.label} · sensação ${Math.round(c.feels)}°`;
  const facts = [
    ['Umidade', `${c.rh}%`], ['Vento', `${Math.round(c.wind)} km/h`],
    ['Rajadas', `${Math.round(c.gust)} km/h`], ['Chuva agora', `${c.precip} mm`],
    ['Nuvens', `${c.cloud}%`], ['Direção', windDir(c.windDir)],
  ];
  $('facts').innerHTML = facts.map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('');
}
function windDir(deg) {
  const d = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  return `${d[Math.round(deg / 45) % 8]} (${Math.round(deg)}°)`;
}

function renderAlerts() {
  const list = computeAlerts(state.locs);
  $('alerts').innerHTML = list.length
    ? list.map((a) => `<li class="l${a.level}"><b>${esc(a.title)}</b>${esc(alertText(a).slice(a.title.length + 2))}</li>`).join('')
    : `<li class="ok"><b>Sem alertas</b>Nenhum risco previsto em 72 h no raio de ${RADIUS_KM} km.</li>`;
}

function renderDays() {
  $('days').innerHTML = dailySummary(state.locs[0], 3).map((d, i) => `
    <div class="day">${icon(d.code)}
      <h3>${i === 0 ? 'Hoje' : esc(fmtDate(d.date))}</h3>
      <div class="t">${Math.round(d.max)}° <small>${Math.round(d.min)}°</small></div>
      <div>${esc(describeCode(d.code).label)}</div>
      <p>Chuva ${d.precip} mm · prob. ${d.prob}% · rajadas ${Math.round(d.gust)} km/h</p>
    </div>`).join('');
}

function renderTable() {
  const rows = state.locs.map((l) => {
    const w = windowHours(l);
    const acc = w.reduce((s, x) => s + x.precip, 0);
    return { l, acc, tmin: Math.min(...w.map((x) => x.temp)), tmax: Math.max(...w.map((x) => x.temp)), gust: Math.max(...w.map((x) => x.gust)), prob: Math.max(...w.map((x) => x.prob)) };
  });
  const top = Math.max(...rows.map((r) => r.acc));
  $('pointsTable').innerHTML = '<thead><tr><th>Ponto</th><th>Agora</th><th>Mín</th><th>Máx</th><th>Chuva 72 h</th><th>Prob. máx</th><th>Rajada máx</th></tr></thead><tbody>'
    + rows.map((r) => `<tr class="${r.acc === top && top >= 20 ? 'hot' : ''}"><td>${esc(r.l.label)}</td><td>${Math.round(r.l.current.temp)}°</td><td>${Math.round(r.tmin)}°</td><td>${Math.round(r.tmax)}°</td><td>${r.acc.toFixed(1)} mm</td><td>${r.prob}%</td><td>${Math.round(r.gust)} km/h</td></tr>`).join('')
    + '</tbody>';
}

// Gráfico: barras de chuva + linha de temperatura, desenhado na largura real.
function drawChart() {
  const box = $('chart');
  if (!state.locs.length) return;
  const w = windowHours(state.locs[0]);
  const W = box.clientWidth || 800, H = 260, pl = 36, pr = 40, pt = 16, pb = 32;
  const iw = W - pl - pr, ih = H - pt - pb;
  const temps = w.map((x) => x.temp);
  const tmin = Math.floor(Math.min(...temps) - 1), tmax = Math.ceil(Math.max(...temps) + 1);
  const pmax = Math.max(5, ...w.map((x) => x.precip));
  const X = (i) => pl + (i + 0.5) * (iw / w.length);
  const Y = (t) => pt + ih - ((t - tmin) / (tmax - tmin)) * ih;
  const bw = Math.max(1, iw / w.length - 1);
  let s = '';
  for (let k = 0; k <= 4; k++) {
    const t = tmin + ((tmax - tmin) * k) / 4, y = Y(t);
    s += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${pl - 6}" y="${y + 4}" text-anchor="end">${Math.round(t)}°</text>`;
    s += `<text x="${W - pr + 6}" y="${y + 4}">${((pmax * k) / 4).toFixed(pmax < 10 ? 1 : 0).replace('.', ',')}mm</text>`;
  }
  w.forEach((x, i) => {
    const hgt = (x.precip / pmax) * ih;
    if (hgt > 0) s += `<rect x="${X(i) - bw / 2}" y="${pt + ih - hgt}" width="${bw}" height="${hgt}" fill="#5aaaf0" opacity=".8"><title>${esc(fmtTime(x.time))}: ${x.precip} mm</title></rect>`;
    if (x.time.endsWith('T00:00')) s += `<line x1="${X(i)}" x2="${X(i)}" y1="${pt}" y2="${pt + ih}" stroke="var(--muted)" stroke-dasharray="3 4"/><text x="${X(i) + 4}" y="${H - 10}">${esc(fmtDate(x.time.slice(0, 10)))}</text>`;
  });
  s += `<polyline fill="none" stroke="#f25c3b" stroke-width="2.5" points="${w.map((x, i) => `${X(i)},${Y(x.temp)}`).join(' ')}"/>`;
  const hi = temps.indexOf(Math.max(...temps)), lo = temps.indexOf(Math.min(...temps));
  s += `<text x="${X(hi)}" y="${Y(temps[hi]) - 8}" text-anchor="middle" style="fill:var(--ink);font-weight:600">${Math.round(temps[hi])}°</text>`;
  s += `<text x="${X(lo)}" y="${Y(temps[lo]) + 18}" text-anchor="middle" style="fill:var(--ink);font-weight:600">${Math.round(temps[lo])}°</text>`;
  s += `<text x="${pl}" y="${H - 10}">agora</text>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Temperatura (linha) e chuva por hora (barras) nas próximas 72 horas">${s}</svg>`;
}
const chartObserver = new ResizeObserver(drawChart);
chartObserver.observe($('chart'));

function renderTelegram() {
  const r = state.region;
  const url = new URL(location.href);
  url.search = `?lat=${r.lat.toFixed(4)}&lon=${r.lon.toFixed(4)}&name=${encodeURIComponent(r.name)}`;
  url.hash = '';
  $('tgVars').textContent = `LAT=${r.lat.toFixed(4)}\nLON=${r.lon.toFixed(4)}\nREGION_NAME=${r.name}\nAPP_URL=${url}`;
}
$('copyVars').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('tgVars').textContent); $('copyMsg').textContent = ' Copiado.'; } catch { $('copyMsg').textContent = ' Selecione o texto e copie manualmente.'; }
});

// ---------- região ----------
async function reverseName(lat, lon) {
  // Nome aproximado: cidade mais próxima pela geocodificação reversa do OpenStreetMap (Nominatim).
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=pt-BR&lat=${lat}&lon=${lon}`);
    const j = await r.json();
    const a = j.address || {};
    const city = a.city || a.town || a.village || a.municipality || a.county;
    return city ? `${city}${a.state ? ` – ${a.state}` : ''}` : null;
  } catch { return null; }
}

let reqId = 0;
async function selectRegion(lat, lon, name) {
  const id = ++reqId;
  state.region = { lat, lon, name: name || `${lat.toFixed(3)}, ${lon.toFixed(3)}` };
  $('regionName').textContent = state.region.name;
  $('regionMeta').textContent = 'Atualizando previsão…';
  circle.setLatLng([lat, lon]); ring.setLatLng([lat, lon]); centerMarker.setLatLng([lat, lon]);
  map.fitBounds(circle.getBounds(), { padding: [20, 20] });
  if (!name) reverseName(lat, lon).then((n) => {
    if (n && id === reqId) { state.region.name = n; $('regionName').textContent = n; save(); renderTelegram(); }
  });
  save();
  renderTelegram();
  try {
    const locs = await fetchRegion(lat, lon);
    if (id !== reqId) return;
    state.locs = locs;
    state.hour = 0; $('hourSlider').value = 0;
    renderNow(); renderAlerts(); renderDays(); renderTable(); drawMarkers(); drawChart();
    const s = regionStats(locs);
    $('regionMeta').textContent = `Raio de ${RADIUS_KM} km · 72 h entre ${Math.round(s.tmin)}° e ${Math.round(s.tmax)}° · chuva máx. ${String(s.rainMax).replace('.', ',')} mm`;
    $('updated').textContent = `Atualizado: ${fmtDate(locs[0].current.time.slice(0, 10))} ${locs[0].current.time.slice(11, 16)} (hora local da região)`;
  } catch (e) {
    if (id !== reqId) return;
    $('regionMeta').textContent = `Não foi possível carregar a previsão (${e.message}). Tente de novo.`;
  }
}
function save() { try { localStorage.setItem(STORE, JSON.stringify(state.region)); } catch {} }

// Busca de cidades (geocodificação gratuita da Open-Meteo)
$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('searchInput').value.trim();
  const ul = $('searchResults');
  if (q.length < 2) return;
  try {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=pt&format=json`);
    const j = await r.json();
    const res = j.results || [];
    ul.innerHTML = res.length
      ? res.map((x, i) => `<li><button type="button" data-i="${i}">${esc(x.name)}${x.admin1 ? `, ${esc(x.admin1)}` : ''} <span class="muted">${esc(x.country || '')}</span></button></li>`).join('')
      : '<li class="muted" style="padding:8px">Nenhuma cidade encontrada.</li>';
    ul.hidden = false;
    ul.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const x = res[Number(b.dataset.i)];
      ul.hidden = true;
      selectRegion(x.latitude, x.longitude, `${x.name}${x.admin1 ? ` – ${x.admin1}` : ''}`);
    }));
  } catch { ul.innerHTML = '<li class="muted" style="padding:8px">Busca indisponível.</li>'; ul.hidden = false; }
});
document.addEventListener('click', (e) => { if (!$('searchForm').contains(e.target)) $('searchResults').hidden = true; });

$('locateBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition((p) => selectRegion(p.coords.latitude, p.coords.longitude), () => { $('regionMeta').textContent = 'Localização não permitida pelo navegador.'; });
});

// Atualiza a cada 30 min
setInterval(() => state.region && selectRegion(state.region.lat, state.region.lon, state.region.name), 30 * 60_000);

// ---------- início ----------
{
  const qs = new URLSearchParams(location.search);
  let start = null;
  if (qs.has('lat') && qs.has('lon')) start = { lat: Number(qs.get('lat')), lon: Number(qs.get('lon')), name: qs.get('name') || undefined };
  if (!start) { try { start = JSON.parse(localStorage.getItem(STORE)); } catch {} }
  if (!start || !Number.isFinite(start.lat)) start = { lat: -23.5505, lon: -46.6333, name: 'São Paulo – SP' };
  selectRegion(start.lat, start.lon, start.name);
  loadRadar();
}
