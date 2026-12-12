import {
  RADIUS_KM, fetchRegion, windowHours, describeCode, dailySummary, computeAlerts,
  fmtTime, fmtDate, regionStats, fetchGrid, reanchor, getJson,
} from './lib/weather.js?v=dev';
import { createWeatherMap } from './map.js?v=dev';
import { runScene } from './scene.js?v=dev';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const n1 = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
const STORE = 'clima72.region';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DIRS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
const WEEKDAY = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const state = { region: null, locs: [], w: [], idx: 0, playing: 0, preset: null, chart: null };

// ---------- ícones (fundo escuro) ----------
const ICON = {
  sun: '<circle cx="32" cy="32" r="12" fill="#FFB547"/><g stroke="#FFB547" stroke-width="4" stroke-linecap="round"><path d="M32 6v7M32 51v7M6 32h7M51 32h7M13.6 13.6l5 5M45.4 45.4l5 5M13.6 50.4l5-5M45.4 18.6l5-5"/></g>',
  partly: '<circle cx="24" cy="22" r="10" fill="#FFB547"/><path d="M22 50h24a10 10 0 0 0 0-20 13 13 0 0 0-25 4 8 8 0 0 0 1 16z" fill="#DDE5F0"/>',
  cloud: '<path d="M20 48h26a11 11 0 0 0 0-22 15 15 0 0 0-28 4 9 9 0 0 0 2 18z" fill="#B9C4D4"/>',
  fog: '<g stroke="#9AA8BC" stroke-width="4" stroke-linecap="round"><path d="M12 24h40M8 34h44M14 44h36"/></g>',
  drizzle: '<path d="M20 38h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#B9C4D4"/><g stroke="#7FC8FF" stroke-width="3" stroke-linecap="round"><path d="M24 46v3M34 46v3M44 46v3"/></g>',
  rain: '<path d="M20 36h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#9AA8BC"/><g stroke="#4FB3FF" stroke-width="3.5" stroke-linecap="round"><path d="M22 43l-3 8M32 43l-3 8M42 43l-3 8"/></g>',
  storm: '<path d="M20 34h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#6E7B90"/><path d="M34 36l-8 12h7l-4 10 12-15h-7l4-7z" fill="#FFB547"/>',
  snow: '<path d="M20 36h26a10 10 0 0 0 0-20 14 14 0 0 0-26 4 8 8 0 0 0 0 16z" fill="#DDE5F0"/><g fill="#8fc3ef"><circle cx="24" cy="46" r="3"/><circle cx="34" cy="50" r="3"/><circle cx="44" cy="46" r="3"/></g>',
};
const svg = (k) => `<svg viewBox="0 0 64 64" aria-hidden="true">${ICON[k] || ICON.cloud}</svg>`;
const ICON_PLAY = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>';

// ---------- leitura de uma hora da previsão ----------
const dayIndex = (t) => { const [y, m, d] = t.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const hourNum = (t) => Number(t.slice(11, 13));

function sunFor(t) {
  const s = state.locs[0]?.sun?.[t.slice(0, 10)];
  return s && s[0] != null && s[1] != null ? s : [6, 18];
}
const isNight = (x) => { const [r, s] = sunFor(x.time); const h = hourNum(x.time) + 0.5; return h < r || h > s; };
// Tipo de céu usado na cena e na frase: o código do tempo, ajustado pela cobertura de nuvens real.
function kindOf(x) {
  const k = describeCode(x.code).kind;
  if ((k === 'sun' || k === 'partly') && x.cloud != null && x.cloud >= 75) return 'cloud';
  if (k === 'partly' && x.cloud != null && x.cloud <= 15) return 'sun';
  return k;
}
const isRain = (x) => x.precip >= 0.2 || /drizzle|rain|storm/.test(describeCode(x.code).kind);

// Valores exibidos para o índice escolhido (0 usa as medições de agora).
function at(i) {
  const x = state.w[i];
  if (!x) return null;
  if (i > 0) return x;
  const c = state.locs[0].current;
  return { ...x, temp: c.temp, feels: c.feels, rh: c.rh, wind: c.wind, dir: c.windDir, code: c.code, cloud: c.cloud ?? x.cloud, precip: Math.max(c.precip, x.precip) };
}

const COVER = { sun: 0.05, partly: 0.42, cloud: 0.86, fog: 0.8, drizzle: 0.9, rain: 0.95, storm: 1, snow: 0.95 };
const DARK = { sun: 0, partly: 0.08, cloud: 0.38, fog: 0.3, drizzle: 0.5, rain: 0.62, storm: 0.9, snow: 0.4 };
const targets = [];
function target(i) {
  if (targets[i]) return targets[i];
  const x = at(i);
  if (!x) return null;
  const kind = kindOf(x);
  const [rise, set] = sunFor(x.time);
  let cover = x.cloud != null ? x.cloud / 100 : COVER[kind];
  if (/drizzle|rain|storm/.test(kind)) cover = Math.max(cover, 0.85);
  if (kind === 'sun') cover = Math.min(cover, 0.25);
  let rain = x.precip > 0 ? clamp(0.18 + Math.sqrt(x.precip / 12) * 0.82, 0, 1) : 0;
  if (!rain && kind === 'drizzle') rain = 0.18;
  if (!rain && (kind === 'rain' || kind === 'storm')) rain = 0.35;
  return (targets[i] = {
    h: (dayIndex(x.time) - dayIndex(state.w[0].time)) * 24 + hourNum(x.time) + 0.5,
    rise, set, cover, dark: DARK[kind] ?? 0.3, rain,
    storm: kind === 'storm' ? 1 : 0,
    heat: clamp((x.temp - 25) / 9, 0, 1), wind: clamp(x.wind / 45, 0, 1),
  });
}

function headline(x) {
  const kind = kindOf(x), night = isNight(x);
  if (kind === 'storm') return 'Tempestade com raios sobre a região.';
  if (kind === 'rain') return x.precip >= 10 ? 'Chuva forte na região.' : night ? 'Noite de chuva na região.' : 'Chuva passando pela região.';
  if (kind === 'drizzle') return night ? 'Noite com garoa.' : 'Garoa e céu cinzento.';
  if (kind === 'fog') return 'Neblina reduzindo a visibilidade.';
  if (kind === 'snow') return 'Neve na região.';
  if (kind === 'cloud') return night ? 'Noite nublada e abafada.' : 'Céu fechado, ainda sem chuva.';
  if (kind === 'partly') return night ? 'Noite com poucas nuvens.' : 'Sol entre nuvens.';
  if (night) return 'Noite limpa, com lua e estrelas.';
  return x.temp >= 32 ? 'Céu aberto e sol forte.' : 'Céu aberto e sol.';
}

function dayWord(t) {
  const d = dayIndex(t) - dayIndex(state.w[0].time);
  if (d === 0) return 'hoje';
  if (d === 1) return 'amanhã';
  return WEEKDAY[new Date(dayIndex(t) * 864e5).getUTCDay()];
}
const hourWord = (t) => `${hourNum(t)}h`;

function nextEvent(i) {
  const w = state.w, x = at(i);
  if (isRain(x)) {
    for (let j = i + 1; j < w.length; j++) {
      if (!isRain(w[j])) return `A chuva deve parar ${dayWord(w[j].time) === dayWord(x.time) ? '' : `${dayWord(w[j].time)} `}por volta das ${hourWord(w[j].time)}.`;
    }
    return 'Chuva até o fim das próximas 72 horas.';
  }
  for (let j = i + 1; j < w.length; j++) {
    if (isRain(w[j]) || w[j].prob >= 60) return `Próxima chuva ${dayWord(w[j].time)}, às ${hourWord(w[j].time)}.`;
  }
  return i === 0 ? 'Sem chuva prevista nas próximas 72 horas.' : 'Sem chuva prevista até o fim das 72 horas.';
}

// ---------- herói ----------
function renderHero() {
  const i = state.idx, x = at(i);
  if (!x) return;
  $('when').textContent = i === 0
    ? `Agora · ${fmtDate(x.time.slice(0, 10))}, ${hourWord(state.locs[0].current.time)}`
    : `Previsão para ${dayWord(x.time)}, ${hourWord(x.time)}`;
  $('goNow').hidden = i === 0;
  $('head').textContent = headline(x);
  $('temp').textContent = `${Math.round(x.temp)}°`;
  $('label').textContent = describeCode(x.code).label;
  $('next').textContent = nextEvent(i);
  const uv = x.uv == null ? '—' : isNight(x) ? '0' : n1(x.uv);
  const stats = [
    ['Sensação', `${Math.round(x.feels)}°`],
    ['Chance de chuva', `${Math.round(x.prob)}%, ${n1(x.precip)} mm`],
    ['Umidade', `${Math.round(x.rh)}%`],
    ['Vento', `${Math.round(x.wind)} km/h ${DIRS[Math.round((x.dir || 0) / 45) % 8]}`],
    ['Índice UV', uv],
  ];
  $('stats').innerHTML = stats.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${esc(v)}</b></div>`).join('');
}

// ---------- linha do tempo ----------
function setIdx(i, opts = {}) {
  if (!state.w.length) return;
  state.idx = clamp(Math.round(i), 0, state.w.length - 1);
  if (!opts.keepPlay) stopPlay();
  if (!opts.keepPreset) { state.preset = null; markPresets(); }
  $('hour').value = state.idx;
  renderHero();
  $('hour').setAttribute('aria-valuetext', $('when').textContent);
  markChart();
  wmap.setHour(state.idx);
}
$('hour').addEventListener('input', (e) => setIdx(Number(e.target.value)));
$('goNow').addEventListener('click', () => setIdx(0));

function stopPlay() {
  if (state.playing) clearInterval(state.playing);
  state.playing = 0;
  $('play').innerHTML = ICON_PLAY;
  $('play').setAttribute('aria-label', 'Reproduzir as próximas 72 horas');
}
$('play').innerHTML = ICON_PLAY;
$('play').addEventListener('click', () => {
  if (state.playing) return stopPlay();
  if (state.idx >= state.w.length - 1) setIdx(0);
  $('play').innerHTML = ICON_PAUSE;
  $('play').setAttribute('aria-label', 'Pausar');
  state.playing = setInterval(() => {
    if (state.idx >= state.w.length - 1) return stopPlay();
    setIdx(state.idx + 1, { keepPlay: true });
  }, reduced ? 700 : 380);
});

// Atalhos: pulam para a primeira hora real em que a condição aparece.
const PRESETS = [
  ['sol', 'Ensolarado', (x) => !isNight(x) && x.code <= 1, 'sol'],
  ['nublado', 'Nublado', (x) => !isNight(x) && kindOf(x) === 'cloud', 'tempo nublado'],
  ['chuva', 'Chuva', (x) => isRain(x), 'chuva'],
  ['tempestade', 'Tempestade', (x) => x.code >= 95, 'tempestade'],
  ['noite', 'Noite', (x) => isNight(x), 'noite'],
];
function renderPresets() {
  const box = $('presets');
  box.querySelectorAll('button').forEach((b) => b.remove());
  for (const [id, label, test, word] of PRESETS) {
    let j = state.w.findIndex((x, i) => test(at(i)));
    // Para "Ensolarado", prefere o meio do dia (sol alto) ao primeiro horário da manhã.
    if (id === 'sol') { const k = state.w.findIndex((x, i) => test(at(i)) && hourNum(x.time) >= 10 && hourNum(x.time) <= 14); if (k >= 0) j = k; }
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pill'; b.dataset.id = id; b.textContent = label;
    b.setAttribute('aria-pressed', 'false');
    if (j < 0) { b.disabled = true; b.title = `Sem ${word} prevista nas próximas 72 horas`; }
    else {
      b.title = `Ir para ${dayWord(state.w[j].time)}, ${hourWord(state.w[j].time)}`;
      b.addEventListener('click', () => { state.preset = id; markPresets(); setIdx(j, { keepPreset: true }); });
    }
    box.append(b);
  }
}
function markPresets() {
  $('presets').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === state.preset)));
}

// ---------- gráfico de 72 h ----------
function renderChart() {
  const w = state.w, n = w.length;
  const temps = w.map((x, i) => at(i).temp);
  const lo = Math.floor(Math.min(...temps) - 1), hi = Math.ceil(Math.max(...temps) + 1);
  const X = (i) => ((i + 0.5) / n) * 960, Y = (t) => 14 + (1 - (t - lo) / (hi - lo)) * 122;
  const pts = temps.map((t, i) => `${X(i).toFixed(1)},${Y(t).toFixed(1)}`);
  $('tchart').innerHTML = `
    <defs><linearGradient id="tarea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB547" stop-opacity=".32"/><stop offset="1" stop-color="#FFB547" stop-opacity="0"/></linearGradient></defs>
    <path d="M${X(0)},150 L${pts.join(' L')} L${X(n - 1)},150 Z" fill="url(#tarea)"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="#FFB547" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <line id="tnow" x1="0" x2="0" y1="0" y2="150" stroke="#EEF2F8" stroke-opacity=".5" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>`;
  const iMax = temps.indexOf(Math.max(...temps)), iMin = temps.indexOf(Math.min(...temps));
  const tag = (i, cls) => `<span class="h72-tag ${cls}" style="left:${(X(i) / 9.6).toFixed(2)}%;top:${((Y(temps[i]) / 150) * 100).toFixed(2)}%">${Math.round(temps[i])}°</span>`;
  const line = $('tchart').parentElement;
  line.querySelectorAll('.h72-tag').forEach((e) => e.remove());
  line.insertAdjacentHTML('beforeend', tag(iMax, 'hi') + tag(iMin, 'lo'));

  $('bars').innerHTML = w.map((x, i) => {
    const p = Math.round(x.prob);
    const tone = p >= 70 ? 'b3' : p >= 40 ? 'b2' : 'b1';
    return `<button type="button" class="bar ${tone}" data-i="${i}" style="--p:${Math.max(4, p)}%" aria-label="${esc(fmtTime(x.time))}: ${Math.round(at(i).temp)}°, chance de chuva ${p}%"></button>`;
  }).join('');
  $('bars').querySelectorAll('.bar').forEach((b) => b.addEventListener('click', () => setIdx(Number(b.dataset.i))));
  $('hlabels').innerHTML = w.map((x, i) => {
    const h = hourNum(x.time);
    if (i === 0) return '<span>agora</span>';
    if (h === 0 && i > 3) return `<span class="d">${esc(fmtDate(x.time.slice(0, 10)).split(' ')[0])}</span>`;
    return h % 6 === 0 && i > 3 ? `<span>${h}h</span>` : '<span></span>';
  }).join('');
  state.chart = { X, Y, temps };
  markChart();
}
function markChart() {
  if (!state.chart) return;
  const i = state.idx, { X, Y, temps } = state.chart;
  const ln = $('tnow');
  if (ln) { ln.setAttribute('x1', X(i)); ln.setAttribute('x2', X(i)); }
  const dot = $('tdot');
  dot.style.left = `${(X(i) / 9.6).toFixed(2)}%`;
  dot.style.top = `${((Y(temps[i]) / 150) * 100).toFixed(2)}%`;
  $('bars').querySelectorAll('.bar').forEach((b) => b.classList.toggle('sel', Number(b.dataset.i) === i));
}

// ---------- dias e alertas ----------
function indexOfTime(t) { const j = state.w.findIndex((x) => x.time >= t); return j < 0 ? 0 : j; }

function renderDays() {
  const days = dailySummary(state.locs[0], 3);
  $('days').innerHTML = days.map((d, k) => {
    const kind = describeCode(d.code).kind;
    const name = k === 0 ? 'Hoje' : k === 1 ? 'Amanhã' : WEEKDAY[new Date(dayIndex(d.date) * 864e5).getUTCDay()].replace(/^./, (c) => c.toUpperCase());
    return `<button type="button" class="dcard" style="--k:${k}" data-t="${esc(d.date)}T14:00">
      <span class="dicon">${svg(kind)}</span>
      <span class="dtext"><b>${esc(name)}</b><small>${esc(describeCode(d.code).label)} · ${esc(fmtDate(d.date))}</small></span>
      <span class="dtemp"><b>${Math.round(d.max)}°</b><small>${Math.round(d.min)}°</small></span>
      <span class="drain"><b>${d.prob}%</b><small>${n1(d.precip)} mm</small></span>
    </button>`;
  }).join('');
  $('days').querySelectorAll('.dcard').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.t;
    setIdx(t.slice(0, 10) === state.w[0].time.slice(0, 10) ? 0 : indexOfTime(t));
  }));
}

function dryWindow() {
  // Maior sequência de horas de dia sem chuva (chance < 30% e 0 mm).
  let best = null, start = -1;
  state.w.forEach((x, i) => {
    const ok = !isNight(x) && x.prob < 30 && x.precip < 0.1;
    if (ok && start < 0) start = i;
    if ((!ok || i === state.w.length - 1) && start >= 0) {
      const end = ok ? i : i - 1;
      if (!best || end - start > best[1] - best[0]) best = [start, end];
      start = -1;
    }
  });
  return best && best[1] - best[0] >= 2 ? best : null;
}

function renderAlerts() {
  const list = computeAlerts(state.locs);
  const tone = { 3: 'red', 2: 'orange', 1: 'yellow' };
  let html = list.map((a, k) => {
    const v = a.value != null ? `até ${Math.round(a.value)} ${a.unit}` : 'previsto';
    return `<button type="button" class="acard ${tone[a.level]}" style="--k:${k}" data-t="${esc(a.first)}">
      <b>${esc(a.title)}</b><span>${esc(v)} · ${esc(dayWord(a.first))}, ${esc(hourWord(a.first))} · ${esc(a.where)}</span></button>`;
  }).join('');
  if (!list.length) html = `<div class="acard ok" style="--k:0"><b>Sem alertas</b><span>Nenhum risco previsto em 72 h no raio de ${RADIUS_KM} km.</span></div>`;
  const dry = dryWindow();
  if (dry) {
    const [a, b] = dry.map((i) => state.w[i].time);
    const other = dayWord(a) !== dayWord(b) ? ` de ${dayWord(b)}` : '';
    html += `<button type="button" class="acard blue" style="--k:${list.length + 1}" data-t="${esc(a)}"><b>Melhor janela sem chuva</b><span>${esc(dayWord(a))}, das ${hourWord(a)} às ${hourNum(b) + 1}h${esc(other)}</span></button>`;
  }
  $('alerts').innerHTML = html;
  $('alerts').querySelectorAll('button.acard').forEach((b) => b.addEventListener('click', () => setIdx(indexOfTime(b.dataset.t))));
}

function renderTable() {
  const rows = state.locs.map((l) => {
    const w = windowHours(l);
    const acc = w.reduce((s, x) => s + x.precip, 0);
    return { l, acc, tmin: Math.min(...w.map((x) => x.temp)), tmax: Math.max(...w.map((x) => x.temp)), gust: Math.max(...w.map((x) => x.gust)), prob: Math.max(...w.map((x) => x.prob)) };
  });
  const top = Math.max(...rows.map((r) => r.acc));
  $('pointsTable').innerHTML = '<thead><tr><th>Ponto</th><th>Agora</th><th>Mín</th><th>Máx</th><th>Chuva 72 h</th><th>Chance máx.</th><th>Rajada máx.</th></tr></thead><tbody>'
    + rows.map((r) => `<tr class="${r.acc === top && top >= 20 ? 'hot' : ''}"><td>${esc(r.l.label)}</td><td>${Math.round(r.l.current.temp)}°</td><td>${Math.round(r.tmin)}°</td><td>${Math.round(r.tmax)}°</td><td>${n1(r.acc)} mm</td><td>${r.prob}%</td><td>${Math.round(r.gust)} km/h</td></tr>`).join('')
    + '</tbody>';
}

function renderTelegram() {
  const r = state.region;
  const url = new URL(location.href);
  url.search = `?lat=${r.lat.toFixed(4)}&lon=${r.lon.toFixed(4)}&name=${encodeURIComponent(r.name)}`;
  url.hash = '';
  $('tgVars').textContent = JSON.stringify({ LAT: r.lat.toFixed(4), LON: r.lon.toFixed(4), REGION_NAME: r.name, APP_URL: String(url) }, null, 2);
}
$('copyVars').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('tgVars').textContent); $('copyMsg').textContent = ' Copiado.'; } catch { $('copyMsg').textContent = ' Selecione o texto e copie manualmente.'; }
});

// ---------- mapa ----------
const wmap = createWeatherMap($('map'), { onPick: (lat, lon) => selectRegion(lat, lon) });

// Cidades vizinhas pelo OpenStreetMap (Overpass, gratuito), guardadas por 30 dias no navegador.
const kmBetween = (a, b, c, d) => {
  const r = Math.PI / 180;
  const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
};
// Cidades vizinhas: no Brasil vêm da lista de municípios guardada no próprio site (rápida e sem serviço externo);
// fora do Brasil, do OpenStreetMap (Overpass, gratuito), com servidor reserva.
let municipios = null;
function nearest(list, lat, lon) {
  return list
    .map((c) => ({ ...c, km: kmBetween(lat, lon, c.lat, c.lon) }))
    .filter((c) => c.km > 2 && c.km <= 60)
    .sort((a, b) => a.km - b.km)
    .slice(0, 12);
}
async function localCities(lat, lon) {
  if (lat > 6 || lat < -34.5 || lon < -74.5 || lon > -28.5) return [];
  municipios ||= fetch('data/municipios.json?v=dev').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`municípios ${r.status}`))));
  const rows = await municipios.catch((e) => { municipios = null; throw e; });
  return nearest(rows.map(([name, la, lo]) => ({ name, lat: la, lon: lo })), lat, lon);
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function osmCities(lat, lon) {
  const key = `clima72.cities3.${lat.toFixed(2)},${lon.toFixed(2)}`;
  try { const c = JSON.parse(localStorage.getItem(key)); if (c && Array.isArray(c.list) && c.list.length && Date.now() - c.at < 30 * 864e5) return c.list; } catch {}
  const q = `[out:json][timeout:25];node["place"~"^(city|town)$"](around:60000,${lat.toFixed(4)},${lon.toFixed(4)});out 200;`;
  let j = null, lastErr = null;
  for (const host of OVERPASS) {
    try {
      j = await getJson(`${host}?data=${encodeURIComponent(q)}`, fetch, { timeoutMs: 35000, retries: 0 });
      if (j?.remark && !j.elements?.length) throw new Error(String(j.remark).slice(0, 80));
      break;
    } catch (e) { lastErr = e; j = null; }
  }
  if (!j) throw lastErr || new Error('Overpass indisponível');
  const list = nearest((j.elements || [])
    .map((e) => ({ name: String(e.tags?.['name:pt'] || e.tags?.name || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 40), lat: Number(e.lat), lon: Number(e.lon) }))
    .filter((c) => c.name && Number.isFinite(c.lat) && Number.isFinite(c.lon)), lat, lon);
  if (list.length) { try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), list })); } catch {} }
  return list;
}
async function fetchCities(lat, lon) {
  try {
    const list = await localCities(lat, lon);
    if (list.length) return list;
  } catch (e) { console.warn('lista de municípios:', e.message); }
  return osmCities(lat, lon);
}

function renderMapText(cities) {
  const s = regionStats(state.locs);
  let t = `Entre ${Math.round(s.tmin)}° e ${Math.round(s.tmax)}° nas próximas 72 h. ${s.rainMax > 0 ? `Maior acumulado de chuva: ${n1(s.rainMax)} mm (${s.rainWhere?.label || 'centro'}).` : 'Sem chuva prevista no raio.'} Rajada máxima: ${Math.round(s.gustMax)} km/h.`;
  if (cities?.length) t += ` Vizinhas: ${cities.slice(0, 6).map((c) => `${c.name} (${Math.round(c.km)} km)`).join(', ')}.`;
  $('mapText').textContent = t;
}

// ---------- região ----------
async function reverseName(lat, lon) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=pt-BR&lat=${lat}&lon=${lon}`);
    const j = await r.json();
    const a = j.address || {};
    const city = a.city || a.town || a.village || a.municipality || a.county;
    return city ? `${city}${a.state ? ` – ${a.state}` : ''}` : null;
  } catch { return null; }
}

// ---------- cache no navegador: mostra a última previsão na hora e atualiza em seguida ----------
const DATA_KEY = 'clima72.data', GRID_KEY = 'clima72.grid', MAX_AGE = 6 * 3600e3;
const near = (c, lat, lon) => c && Math.abs(c.lat - lat) < 1e-3 && Math.abs(c.lon - lon) < 1e-3 && Date.now() - c.at < MAX_AGE;
function loadData(lat, lon) {
  try {
    const c = JSON.parse(localStorage.getItem(DATA_KEY));
    if (!near(c, lat, lon)) return null;
    const locs = c.locs.map((l) => reanchor(l));
    return locs.every((l) => l && l.hours.length - l.startIndex >= 48) ? { at: c.at, locs } : null;
  } catch { return null; }
}
function saveData(lat, lon, locs) {
  try { localStorage.setItem(DATA_KEY, JSON.stringify({ lat, lon, at: Date.now(), locs })); } catch {}
}
function loadGrid(lat, lon) {
  try {
    const c = JSON.parse(localStorage.getItem(GRID_KEY));
    if (!near(c, lat, lon)) return null;
    const shift = Math.floor(Date.now() / 3600e3) - Math.floor(c.at / 3600e3);
    if (c.g.times.length - shift < 48) return null;
    const fields = Object.fromEntries(Object.entries(c.g.fields).map(([k, hs]) => [k, hs.slice(shift).map((a) => Float32Array.from(a))]));
    return { ...c.g, times: c.g.times.slice(shift), fields };
  } catch { return null; }
}
function saveGrid(lat, lon, g) {
  const fields = Object.fromEntries(Object.entries(g.fields).map(([k, hs]) => [k, hs.map((a) => Array.from(a, (v) => Math.round(v * 10) / 10))]));
  try { localStorage.setItem(GRID_KEY, JSON.stringify({ lat, lon, at: Date.now(), g: { ...g, points: undefined, fields } })); } catch {}
}

function showData(locs, keepIdx) {
  state.locs = locs;
  state.w = windowHours(locs[0]);
  targets.length = 0;
  $('hour').max = state.w.length - 1;
  renderPresets(); renderChart(); renderDays(); renderAlerts(); renderTable(); renderMapText(cities);
  setIdx(keepIdx ? state.idx : 0, { keepPlay: keepIdx });
  $('updated').textContent = `Atualizado: ${fmtDate(locs[0].current.time.slice(0, 10))} ${locs[0].current.time.slice(11, 16)} (hora local da região)`;
}
function status(text) { $('status').hidden = !text; $('status').textContent = text || ''; }

let reqId = 0, cities = null;
async function selectRegion(lat, lon, name, { quiet } = {}) {
  const id = ++reqId;
  state.region = { lat, lon, name: name || `${lat.toFixed(3)}, ${lon.toFixed(3)}` };
  $('regionName').textContent = state.region.name;
  let shown = !!quiet;
  if (!quiet) {
    wmap.setRegion(lat, lon);
    const cached = loadData(lat, lon);
    if (cached) {
      showData(cached.locs, false);
      shown = true;
      const m = Math.round((Date.now() - cached.at) / 60e3);
      status(m < 2 ? 'Atualizando…' : `Dados de ${m < 60 ? `${m} min` : `${Math.round(m / 60)} h`} atrás · atualizando…`);
    } else {
      state.locs = []; state.w = [];
      $('when').textContent = 'Carregando previsão…';
    }
    const g = loadGrid(lat, lon);
    if (g) { wmap.setGrid(g); wmap.setHour(state.idx); }
    cities = null;
    fetchCities(lat, lon).then((c) => { if (id !== reqId) return; cities = c; wmap.setCities(c); if (state.locs.length) renderMapText(c); }).catch((e) => console.warn('cidades vizinhas:', e.message));
  }
  if (!name) reverseName(lat, lon).then((n) => {
    if (n && id === reqId) { state.region.name = n; $('regionName').textContent = n; save(); renderTelegram(); }
  });
  save();
  renderTelegram();
  // A previsão principal vai primeiro; a grade do mapa (maior) só depois, para não disputar a conexão.
  try {
    const locs = await fetchRegion(lat, lon);
    if (id !== reqId) return;
    showData(locs, shown);
    status('');
    saveData(lat, lon, locs);
  } catch (e) {
    if (id !== reqId) return;
    if (shown) status('Sem conexão com a previsão agora; mostrando os últimos dados.');
    else $('when').textContent = `Não foi possível carregar a previsão (${e.message}). Tente de novo.`;
  }
  fetchGrid(lat, lon).then((g) => {
    if (id !== reqId) return;
    wmap.setGrid(g); wmap.setHour(state.idx);
    saveGrid(lat, lon, g);
  }).catch((e) => console.warn('grade do mapa:', e.message));
}
function save() { try { localStorage.setItem(STORE, JSON.stringify(state.region)); } catch {} }

// Céu animado, comandado pela hora escolhida
runScene($('sky'), () => (state.w.length ? target(state.idx) : null), reduced);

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
      : '<li class="muted">Nenhuma cidade encontrada.</li>';
    ul.hidden = false;
    ul.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const x = res[Number(b.dataset.i)];
      ul.hidden = true;
      selectRegion(x.latitude, x.longitude, `${x.name}${x.admin1 ? ` – ${x.admin1}` : ''}`);
    }));
  } catch { ul.innerHTML = '<li class="muted">Busca indisponível.</li>'; ul.hidden = false; }
});
document.addEventListener('click', (e) => { if (!$('searchForm').contains(e.target)) $('searchResults').hidden = true; });

$('locateBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition((p) => selectRegion(p.coords.latitude, p.coords.longitude), () => { $('when').textContent = 'Localização não permitida pelo navegador.'; });
});

// Atualiza a cada 30 min, sem tirar a pessoa da hora que está vendo
setInterval(() => state.region && selectRegion(state.region.lat, state.region.lon, state.region.name, { quiet: true }), 30 * 60_000);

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
