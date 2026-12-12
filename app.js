import {
  RADIUS_KM, fetchRegion, windowHours, describeCode, dailySummary, computeAlerts,
  alertText, fmtTime, fmtDate, regionStats,
  fetchGrid,
} from './lib/weather.js?v=dev';
import { createWeatherMap } from './map.js?v=dev';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORE = 'clima72.region';

const state = { region: null, locs: [] };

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

// ---------- mapa ----------
const wmap = createWeatherMap($('map'), { onPick: (lat, lon) => selectRegion(lat, lon) });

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
  wmap.setRegion(lat, lon);
  fetchGrid(lat, lon).then((g) => { if (id === reqId) wmap.setGrid(g); }).catch((e) => console.warn('grade do mapa:', e.message));
  if (!name) reverseName(lat, lon).then((n) => {
    if (n && id === reqId) { state.region.name = n; $('regionName').textContent = n; save(); renderTelegram(); }
  });
  save();
  renderTelegram();
  try {
    const locs = await fetchRegion(lat, lon);
    if (id !== reqId) return;
    state.locs = locs;
    renderNow(); renderAlerts(); renderDays(); renderTable(); drawChart();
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
  // Só aceita coordenadas válidas e um nome curto em texto simples.
  const valid = (r) => r && Number.isFinite(r.lat) && Number.isFinite(r.lon) && Math.abs(r.lat) <= 85 && Math.abs(r.lon) <= 180;
  const clean = (n) => (typeof n === 'string' ? n.replace(/[\u0000-\u001f<>]/g, '').slice(0, 80).trim() || undefined : undefined);
  if (qs.has('lat') && qs.has('lon')) start = { lat: Number(qs.get('lat')), lon: Number(qs.get('lon')), name: clean(qs.get('name')) };
  if (!valid(start)) { try { const s = JSON.parse(localStorage.getItem(STORE)); start = s && { lat: Number(s.lat), lon: Number(s.lon), name: clean(s.name) }; } catch { start = null; } }
  if (!valid(start)) start = { lat: -23.5505, lon: -46.6333, name: 'São Paulo – SP' };
  selectRegion(start.lat, start.lon, start.name);
}
