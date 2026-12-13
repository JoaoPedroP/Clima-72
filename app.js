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
ICON.moon = '<path d="M38 10a22 22 0 1 0 16 33A18 18 0 0 1 38 10z" fill="#DDE5F0"/>';
ICON.partlyNight = '<path d="M30 8a13 13 0 1 0 10 21A11 11 0 0 1 30 8z" fill="#DDE5F0"/><path d="M22 52h24a10 10 0 0 0 0-20 13 13 0 0 0-25 4 8 8 0 0 0 1 16z" fill="#9AA8BC"/>';
const iconFor = (x) => { const k = describeCode(x.code).kind; return isNight(x) ? (k === 'sun' ? 'moon' : k === 'partly' ? 'partlyNight' : k) : k; };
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
  $('miniNow').textContent = `${Math.round(x.temp)}° · ${describeCode(x.code).label}${i ? ` · ${dayWord(x.time)}, ${hourWord(x.time)}` : ''}`;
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
  markHours();
  renderDetails();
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

// Cor da temperatura (mesma escala do mapa), usada nas barras de mínima e máxima.
const TSTOPS = [[10, [59, 159, 230]], [18, [53, 201, 192]], [22, [98, 214, 114]], [26, [207, 226, 77]], [30, [246, 192, 60]], [34, [241, 134, 46]], [38, [227, 66, 44]]];
function tColor(t) {
  if (t <= TSTOPS[0][0]) return `rgb(${TSTOPS[0][1]})`;
  for (let k = 1; k < TSTOPS.length; k++) {
    const [b, cb] = TSTOPS[k];
    if (t <= b) { const [a, ca] = TSTOPS[k - 1]; const f = (t - a) / (b - a); return `rgb(${ca.map((v, j) => Math.round(v + (cb[j] - v) * f))})`; }
  }
  return `rgb(${TSTOPS.at(-1)[1]})`;
}

function renderDays() {
  const days = dailySummary(state.locs[0], 3);
  const lo = Math.min(...days.map((d) => d.min)), hi = Math.max(...days.map((d) => d.max));
  const pos = (t) => ((t - lo) / Math.max(1, hi - lo)) * 100;
  const nowT = state.locs[0].current.temp;
  $('days').innerHTML = days.map((d, k) => {
    const name = k === 0 ? 'Hoje' : k === 1 ? 'Amanhã' : WEEKDAY[new Date(dayIndex(d.date) * 864e5).getUTCDay()].replace(/^./, (c) => c.toUpperCase());
    const dot = k === 0 ? `<i class="rdot" style="left:${clamp(pos(nowT), 0, 100).toFixed(1)}%" title="Agora: ${Math.round(nowT)}°"></i>` : '';
    return `<button type="button" class="dcard" style="--k:${k}" data-t="${esc(d.date)}T14:00" aria-label="${esc(name)}: ${esc(describeCode(d.code).label)}, mínima ${Math.round(d.min)}°, máxima ${Math.round(d.max)}°, chance de chuva ${d.prob}%">
      <span class="dicon">${svg(describeCode(d.code).kind)}<small class="${d.prob >= 30 ? '' : 'dry'}">${d.prob >= 30 ? `${d.prob}%` : ''}</small></span>
      <span class="dtext"><b>${esc(name)}</b><small>${esc(describeCode(d.code).label)}${d.precip >= 0.1 ? ` · ${n1(d.precip)} mm` : ''}</small></span>
      <span class="dmin">${Math.round(d.min)}°</span>
      <span class="range"><span class="rbar" style="left:${pos(d.min).toFixed(1)}%;right:${(100 - pos(d.max)).toFixed(1)}%;background:linear-gradient(90deg,${tColor(d.min)},${tColor(d.max)})"></span>${dot}</span>
      <span class="dmax">${Math.round(d.max)}°</span>
    </button>`;
  }).join('');
  $('days').querySelectorAll('.dcard').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.t;
    setIdx(t.slice(0, 10) === state.w[0].time.slice(0, 10) ? 0 : indexOfTime(t));
  }));
}

// ---------- faixa hora a hora ----------
function renderHours() {
  $('hours').innerHTML = state.w.map((x, i) => {
    const y = at(i);
    const h = hourNum(x.time);
    const lbl = i === 0 ? 'Agora' : h === 0 ? fmtDate(x.time.slice(0, 10)).split(' ')[0].replace(/^./, (c) => c.toUpperCase()) : `${h}h`;
    return `<button type="button" class="hr${h === 0 && i ? ' midnight' : ''}" role="listitem" data-i="${i}" aria-label="${esc(fmtTime(x.time))}: ${Math.round(y.temp)}°, ${esc(describeCode(y.code).label)}, chance de chuva ${Math.round(x.prob)}%">
      <span class="hr-t">${esc(lbl)}</span>${svg(iconFor(y))}<b>${Math.round(y.temp)}°</b><small>${x.prob >= 20 ? `${Math.round(x.prob)}%` : '&nbsp;'}</small></button>`;
  }).join('');
  $('hours').querySelectorAll('.hr').forEach((b) => b.addEventListener('click', () => setIdx(Number(b.dataset.i))));
}
function markHours() {
  const box = $('hours');
  const sel = box.querySelector(`.hr[data-i="${state.idx}"]`);
  box.querySelectorAll('.hr.sel').forEach((b) => b !== sel && b.classList.remove('sel'));
  if (!sel) return;
  sel.classList.add('sel');
  // Mantém a hora escolhida à vista, sem rolar a página.
  const left = sel.offsetLeft - box.clientWidth / 2 + sel.clientWidth / 2;
  box.scrollTo({ left: Math.max(0, left), behavior: reduced ? 'auto' : 'smooth' });
}

// ---------- detalhes da hora escolhida ----------
const SYN = 29.530588853, NEW_MOON = Date.UTC(2000, 0, 6, 18, 14) / 864e5;
function moonInfo(t) {
  const d = Date.UTC(...t.slice(0, 10).split('-').map((v, k) => (k === 1 ? v - 1 : +v)), hourNum(t)) / 864e5;
  const p = ((((d - NEW_MOON) / SYN) % 1) + 1) % 1;
  const names = ['Lua nova', 'Lua crescente', 'Quarto crescente', 'Crescente gibosa', 'Lua cheia', 'Minguante gibosa', 'Quarto minguante', 'Lua minguante'];
  const ill = (1 - Math.cos(2 * Math.PI * p)) / 2;
  const toFull = ((0.5 - p + 1) % 1) * SYN;
  return { p, name: names[Math.round(p * 8) % 8], ill, toFull };
}
function moonSvg(p) {
  // Parte iluminada: semicírculo + elipse (desenho simples, à direita quando crescente).
  const r = 22, waxing = p < 0.5, k = Math.cos(2 * Math.PI * p);
  const rx = Math.abs(k) * r, sweepOuter = waxing ? 1 : 0, sweepInner = (k > 0) === waxing ? 0 : 1;
  return `<svg viewBox="-28 -28 56 56" aria-hidden="true"><circle r="${r}" fill="#26324a"/>
    <path d="M0 ${-r} A${r} ${r} 0 0 ${sweepOuter} 0 ${r} A${rx.toFixed(2)} ${r} 0 0 ${sweepInner} 0 ${-r}Z" fill="#E8EDF6"/></svg>`;
}
const fmtHM = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
function uvLevel(v) { return v < 3 ? 'Baixo' : v < 6 ? 'Moderado' : v < 8 ? 'Alto' : v < 11 ? 'Muito alto' : 'Extremo'; }

function renderDetails() {
  const i = state.idx, x = at(i);
  if (!x) return;
  const loc = state.locs[0], abs = loc.startIndex + i;
  $('detailWhen').textContent = i === 0 ? 'Agora, na região escolhida' : `Para ${dayWord(x.time)}, ${hourWord(x.time)}`;
  const cards = [];
  const day = x.time.slice(0, 10);
  const dayHours = loc.hours.filter((h) => h.time.startsWith(day));

  // Índice UV
  if (x.uv != null) {
    const v = isNight(x) ? 0 : x.uv;
    const peak = dayHours.reduce((m, h) => (h.uv != null && h.uv > m.uv ? h : m), { uv: -1 });
    const note = peak.uv > 0 && peak.time > x.time ? `Máximo de ${n1(peak.uv)} (${uvLevel(peak.uv).toLowerCase()}) às ${hourWord(peak.time)}.` : peak.uv >= 3 && !isNight(x) ? 'Use protetor solar entre 10h e 16h.' : `${uvLevel(v)} no restante do dia.`;
    cards.push(['uv', 'Índice UV', `<b class="big">${n1(v)}</b><span class="lvl">${uvLevel(v)}</span>
      <span class="uvbar"><i style="left:${clamp((v / 11) * 100, 0, 100).toFixed(1)}%"></i></span><p>${esc(note)}</p>`]);
  }
  // Sensação
  const dF = x.feels - x.temp;
  cards.push(['feels', 'Sensação', `<b class="big">${Math.round(x.feels)}°</b>
    <p>${Math.abs(dF) < 1.5 ? 'Parecida com a temperatura real.' : dF > 0 ? `${Math.round(dF)}° acima da temperatura real, por causa da umidade.` : `${Math.round(-dF)}° abaixo da temperatura real, por causa do vento.`}</p>`]);
  // Vento
  const dir = x.dir || 0;
  cards.push(['wind', 'Vento', `<div class="wind"><svg viewBox="-40 -40 80 80" aria-hidden="true">
      <circle r="33" fill="none" stroke="rgba(238,242,248,.18)" stroke-width="1.5"/>
      ${['N', 'L', 'S', 'O'].map((t, k) => `<text x="${[0, 27, 0, -27][k]}" y="${[-24, 4, 31, 4][k]}" text-anchor="middle">${t}</text>`).join('')}
      <g transform="rotate(${Math.round(dir + 180)})"><path d="M0 -26 L6 -14 L1.6 -15 L1.6 22 L-1.6 22 L-1.6 -15 L-6 -14Z" fill="#FFB547"/></g></svg>
      <div><b class="big">${Math.round(x.wind)}</b> <span class="unit">km/h</span><p>Vindo de ${DIRS[Math.round(dir / 45) % 8]} · rajadas de ${Math.round(x.gust)} km/h</p></div></div>`]);
  // Umidade e ponto de orvalho
  cards.push(['rh', 'Umidade', `<b class="big">${Math.round(x.rh)}%</b>
    <p>${x.dew != null ? `Ponto de orvalho de ${Math.round(x.dew)}°${x.dew >= 21 ? ': ar abafado.' : x.dew <= 10 ? ': ar seco.' : '.'}` : '&nbsp;'}</p>`]);
  // Visibilidade
  if (x.vis != null) {
    const v = x.vis;
    cards.push(['vis', 'Visibilidade', `<div><b class="big">${v >= 10 ? Math.round(v) : n1(v)}</b> <span class="unit">km</span></div>
      <p>${v >= 10 ? 'Visibilidade excelente.' : v >= 5 ? 'Visibilidade boa.' : v >= 2 ? 'Visibilidade reduzida.' : 'Visibilidade ruim: atenção na estrada.'}</p>`]);
  }
  // Pressão com tendência de 3 h
  if (x.pressure != null) {
    const prev = loc.hours[abs - 3]?.pressure;
    const d = prev != null ? x.pressure - prev : 0;
    const trend = d > 0.8 ? ['↑', 'Subindo'] : d < -0.8 ? ['↓', 'Caindo'] : ['→', 'Estável'];
    const a = clamp((x.pressure - 990) / 40, 0, 1) * 240 - 120;
    cards.push(['press', 'Pressão', `<div class="gauge"><svg viewBox="-40 -40 80 70" aria-hidden="true">
        <path d="M-27.7 16 A32 32 0 1 1 27.7 16" fill="none" stroke="rgba(238,242,248,.16)" stroke-width="5" stroke-linecap="round"/>
        <g transform="rotate(${a.toFixed(1)})"><line x1="0" y1="-20" x2="0" y2="-34" stroke="#FFB547" stroke-width="3.5" stroke-linecap="round"/></g>
        <text y="2" text-anchor="middle" class="g-val">${Math.round(x.pressure)}</text><text y="14" text-anchor="middle">hPa</text></svg>
        <p>${trend[0]} ${trend[1]} nas últimas 3 horas.</p></div>`]);
  }
  // Sol
  const [rise, set] = sunFor(x.time);
  const hr = hourNum(x.time) + 0.5, f = clamp((hr - rise) / (set - rise), 0, 1);
  const sx = -30 + 60 * f, sy = 12 - Math.sin(Math.PI * f) * 30;
  cards.push(['sun', 'Sol', `<svg class="sunarc" viewBox="-36 -24 72 42" aria-hidden="true">
      <path d="M-30 12 Q0 -48 30 12" fill="none" stroke="rgba(238,242,248,.25)" stroke-width="1.5" stroke-dasharray="3 3"/>
      <line x1="-34" y1="12" x2="34" y2="12" stroke="rgba(238,242,248,.25)"/>
      ${hr > rise && hr < set ? `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.5" fill="#FFB547"/>` : ''}</svg>
    <div class="sunrow"><span>Nascer<b>${fmtHM(rise)}</b></span><span>Pôr<b>${fmtHM(set)}</b></span></div>`]);
  // Lua
  const m = moonInfo(x.time);
  cards.push(['moon', 'Lua', `<div class="moon">${moonSvg(m.p)}<div><b class="mid">${m.name}</b><p>${Math.round(m.ill * 100)}% iluminada${m.toFull > 0.6 && m.toFull < 29 ? ` · cheia em ${Math.round(m.toFull)} dias` : ''}</p></div></div>`]);

  $('details').innerHTML = cards.map(([id, t, body]) => `<article class="dt dt-${id}"><h3>${t}</h3>${body}</article>`).join('');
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
const wmap = createWeatherMap($('map'), { onPick: (lat, lon, name) => selectRegion(lat, lon, name) });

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
  return nearest(rows.map(([name, la, lo, uf]) => ({ name, uf, lat: la, lon: lo })), lat, lon);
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
  renderPresets(); renderHours(); renderChart(); renderDays(); renderAlerts(); renderTable(); renderMapText(cities);
  setIdx(keepIdx ? state.idx : 0, { keepPlay: keepIdx });
  $('updated').textContent = `Atualizado: ${fmtDate(locs[0].current.time.slice(0, 10))} ${locs[0].current.time.slice(11, 16)} (hora local da região)`;
}
function setPlace(n) { $('regionName').textContent = n; $('miniPlace').textContent = n; }
function status(text) { $('status').hidden = !text; $('status').textContent = text || ''; }

let reqId = 0, cities = null;
async function selectRegion(lat, lon, name, { quiet } = {}) {
  const id = ++reqId;
  state.region = { lat, lon, name: name || `${lat.toFixed(3)}, ${lon.toFixed(3)}` };
  setPlace(state.region.name);
  let shown = !!quiet;
  if (!quiet) {
    wmap.setRegion(lat, lon, state.region.name);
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
    if (n && id === reqId) { state.region.name = n; setPlace(n); save(); renderTelegram(); }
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

// Busca de cidades (geocodificação gratuita da Open-Meteo): resultados enquanto digita.
let searchT = 0, searchSeq = 0;
async function runSearch() {
  const q = $('searchInput').value.trim();
  const ul = $('searchResults');
  if (q.length < 2) { ul.hidden = true; return; }
  const seq = ++searchSeq;
  try {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=pt&format=json`);
    const j = await r.json();
    if (seq !== searchSeq) return;
    const res = j.results || [];
    ul.innerHTML = res.length
      ? res.map((x, i) => `<li><button type="button" data-i="${i}"><b>${esc(x.name)}</b><span>${esc([x.admin1, x.country].filter(Boolean).join(', '))}</span></button></li>`).join('')
      : '<li class="empty">Nenhuma cidade encontrada.</li>';
    ul.hidden = false;
    ul.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const x = res[Number(b.dataset.i)];
      ul.hidden = true;
      $('searchInput').value = '';
      $('searchInput').blur();
      selectRegion(x.latitude, x.longitude, `${x.name}${x.admin1 ? ` – ${x.admin1}` : ''}`);
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    }));
  } catch { if (seq === searchSeq) { ul.innerHTML = '<li class="empty">Busca indisponível no momento.</li>'; ul.hidden = false; } }
}
$('searchInput').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(runSearch, 350); });
$('searchForm').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(searchT); runSearch(); });
$('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('searchResults').hidden = true; } });
document.addEventListener('click', (e) => { if (!$('searchForm').contains(e.target)) $('searchResults').hidden = true; });

// Barra compacta no topo quando o céu sai da tela
new IntersectionObserver(([e]) => { $('mini').hidden = e.isIntersecting; }, { rootMargin: '-80px 0px 0px 0px' }).observe($('hero'));
$('miniSearch').addEventListener('click', () => {
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  setTimeout(() => $('searchInput').focus({ preventScroll: true }), reduced ? 0 : 350);
});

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
