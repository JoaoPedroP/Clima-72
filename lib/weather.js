// Lógica compartilhada entre o app (navegador) e o relatório do Telegram (Node).
// Dados: Open-Meteo (gratuito, sem chave de API).

export const RADIUS_KM = 30;
export const WINDOW_HOURS = 72;

const DIRS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];

// Ponto a `distKm` de (lat, lon) no rumo `bearingDeg`.
export function destination(lat, lon, distKm, bearingDeg) {
  const R = 6371;
  const d = distKm / R;
  const b = (bearingDeg * Math.PI) / 180;
  const p1 = (lat * Math.PI) / 180;
  const l1 = (lon * Math.PI) / 180;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: (p2 * 180) / Math.PI, lon: ((((l2 * 180) / Math.PI) + 540) % 360) - 180 };
}

// Centro + anel a meio raio (6 pontos) + anel no raio total (8 pontos) = 15 pontos.
export function samplePoints(lat, lon, radiusKm = RADIUS_KM) {
  const pts = [{ lat, lon, dist: 0, dir: '', label: 'Centro' }];
  const rings = [
    { r: radiusKm / 2, n: 6, offset: 0 },
    { r: radiusKm, n: 8, offset: 22.5 },
  ];
  for (const { r, n, offset } of rings) {
    for (let i = 0; i < n; i++) {
      const brg = (offset + (360 / n) * i) % 360;
      const p = destination(lat, lon, r, brg);
      const dir = DIRS[Math.round(brg / 45) % 8];
      pts.push({ ...p, dist: Math.round(r), dir, label: `${Math.round(r)} km ${dir}` });
    }
  }
  return pts;
}

const CURRENT = 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m';
const HOURLY = 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,precipitation_probability,weather_code,cloud_cover,uv_index,wind_speed_10m,wind_direction_10m,wind_gusts_10m,dew_point_2m,pressure_msl,visibility';
const DAILY = 'sunrise,sunset';

export function forecastUrl(points) {
  const f = (v) => v.toFixed(4);
  const q = new URLSearchParams({
    latitude: points.map((p) => f(p.lat)).join(','),
    longitude: points.map((p) => f(p.lon)).join(','),
    current: CURRENT,
    hourly: HOURLY,
    daily: DAILY,
    forecast_days: '4',
    timezone: 'auto',
    wind_speed_unit: 'kmh',
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

// Converte uma resposta da Open-Meteo para { current, hours, startIndex }.
const hourOf = (t) => { const m = /T(\d\d):(\d\d)/.exec(String(t || '')); return m ? Number(m[1]) + Number(m[2]) / 60 : null; };
const N = (v) => (v == null || Number.isNaN(Number(v)) ? 0 : Number(v));

export function normalize(raw) {
  const h = raw.hourly;
  const hours = h.time.map((time, i) => ({
    time,
    temp: N(h.temperature_2m[i]),
    rh: N(h.relative_humidity_2m[i]),
    precip: N(h.precipitation[i]),
    prob: N(h.precipitation_probability[i]),
    code: N(h.weather_code[i]),
    wind: N(h.wind_speed_10m[i]),
    dir: N(h.wind_direction_10m?.[i]),
    gust: N(h.wind_gusts_10m[i]),
    feels: h.apparent_temperature ? N(h.apparent_temperature[i]) : N(h.temperature_2m[i]),
    cloud: h.cloud_cover ? N(h.cloud_cover[i]) : null,
    uv: h.uv_index ? N(h.uv_index[i]) : null,
    dew: h.dew_point_2m ? N(h.dew_point_2m[i]) : null,
    pressure: h.pressure_msl ? N(h.pressure_msl[i]) : null,
    vis: h.visibility ? N(h.visibility[i]) / 1000 : null, // km
  }));
  const c = raw.current;
  const nowHour = String(c.time).slice(0, 13) + ':00';
  let startIndex = hours.findIndex((x) => x.time === nowHour);
  if (startIndex < 0) startIndex = 0;
  return {
    current: {
      time: c.time,
      temp: N(c.temperature_2m),
      feels: N(c.apparent_temperature),
      rh: N(c.relative_humidity_2m),
      precip: N(c.precipitation),
      code: N(c.weather_code),
      cloud: N(c.cloud_cover),
      wind: N(c.wind_speed_10m),
      windDir: N(c.wind_direction_10m),
      gust: N(c.wind_gusts_10m),
    },
    hours,
    startIndex,
    timezone: raw.timezone,
    offset: N(raw.utc_offset_seconds),
    // nascer/pôr do sol por data local ("2026-12-12" -> [6.1, 18.3] em horas decimais)
    sun: Object.fromEntries((raw.daily?.time || []).map((d, i) => [d, [hourOf(raw.daily.sunrise?.[i]), hourOf(raw.daily.sunset?.[i])]])),
  };
}

// Reposiciona a janela na hora local atual (para dados guardados no navegador).
export function reanchor(loc, now = Date.now()) {
  const h = new Date(now + (loc.offset || 0) * 1000).toISOString().slice(0, 13) + ':00';
  const i = loc.hours.findIndex((x) => x.time === h);
  return i < 0 ? null : { ...loc, startIndex: i };
}

// Busca JSON com tempo-limite e uma nova tentativa em falha de rede, 429 ou 5xx.
export async function getJson(url, fetchImpl = fetch, { timeoutMs = 20000, retries = 1 } = {}) {
  for (let k = 0; ; k++) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl && setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, ctl ? { signal: ctl.signal } : undefined);
      if (!res.ok) {
        const err = new Error(`Open-Meteo respondeu ${res.status}`);
        err.retry = res.status === 429 || res.status >= 500;
        throw err;
      }
      return await res.json();
    } catch (e) {
      if (k >= retries || e.retry === false) throw e.name === 'AbortError' ? new Error('tempo esgotado') : e instanceof TypeError ? new Error('falha de rede') : e;
      await new Promise((r) => setTimeout(r, 1500));
    } finally { if (t) clearTimeout(t); }
  }
}

export function windowHours(loc, n = WINDOW_HOURS) {
  return loc.hours.slice(loc.startIndex, loc.startIndex + n);
}

export async function fetchRegion(lat, lon, fetchImpl = fetch) {
  const points = samplePoints(lat, lon);
  let data = await getJson(forecastUrl(points), fetchImpl);
  if (!Array.isArray(data)) data = [data];
  return points.map((p, i) => ({ ...p, ...normalize(data[i]) }));
}

const CODES = {
  0: ['Céu limpo', 'sun'], 1: ['Predomínio de sol', 'sun'], 2: ['Parcialmente nublado', 'partly'], 3: ['Nublado', 'cloud'],
  45: ['Nevoeiro', 'fog'], 48: ['Nevoeiro com geada', 'fog'],
  51: ['Garoa fraca', 'drizzle'], 53: ['Garoa', 'drizzle'], 55: ['Garoa forte', 'drizzle'], 56: ['Garoa congelante', 'drizzle'], 57: ['Garoa congelante forte', 'drizzle'],
  61: ['Chuva fraca', 'rain'], 63: ['Chuva moderada', 'rain'], 65: ['Chuva forte', 'rain'], 66: ['Chuva congelante', 'rain'], 67: ['Chuva congelante forte', 'rain'],
  71: ['Neve fraca', 'snow'], 73: ['Neve', 'snow'], 75: ['Neve forte', 'snow'], 77: ['Grãos de neve', 'snow'],
  80: ['Pancadas fracas', 'rain'], 81: ['Pancadas de chuva', 'rain'], 82: ['Pancadas fortes', 'rain'],
  85: ['Pancadas de neve', 'snow'], 86: ['Pancadas de neve fortes', 'snow'],
  95: ['Tempestade', 'storm'], 96: ['Tempestade com granizo', 'storm'], 99: ['Tempestade com granizo forte', 'storm'],
};
export function describeCode(code) {
  const [label, kind] = CODES[code] || ['—', 'cloud'];
  return { label, kind };
}

const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
// "2026-12-12T15:00" -> "sáb 15h" (sem conversão de fuso: a hora já é local da região)
export function fmtTime(t, withDay = true) {
  const [d, hm] = t.split('T');
  const [y, m, dd] = d.split('-').map(Number);
  const wd = WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
  const hh = hm ? `${Number(hm.slice(0, 2))}h` : '';
  return withDay ? `${wd} ${hh}`.trim() : hh;
}
export function fmtDate(d) {
  const [y, m, dd] = d.split('-').map(Number);
  const wd = WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
  return `${wd} ${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

// Resumo por dia (dias completos), a partir da data atual da região.
export function dailySummary(loc, days = 3) {
  const today = loc.hours[loc.startIndex]?.time.slice(0, 10);
  const byDate = new Map();
  for (const x of loc.hours) {
    const d = x.time.slice(0, 10);
    if (d < today) continue;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(x);
  }
  return [...byDate.entries()].slice(0, days).map(([date, hs]) => {
    const codes = hs.map((x) => x.code);
    const worst = Math.max(...codes.filter((c) => c >= 45), -1);
    const day = hs.filter((x) => { const hr = Number(x.time.slice(11, 13)); return hr >= 6 && hr <= 18; });
    const typical = mode((day.length ? day : hs).map((x) => x.code));
    return {
      date,
      min: Math.min(...hs.map((x) => x.temp)),
      max: Math.max(...hs.map((x) => x.temp)),
      precip: round1(hs.reduce((s, x) => s + x.precip, 0)),
      prob: Math.max(...hs.map((x) => x.prob)),
      gust: Math.max(...hs.map((x) => x.gust)),
      code: worst >= 61 ? worst : typical,
    };
  });
}

function mode(arr) {
  const m = new Map();
  for (const v of arr) m.set(v, (m.get(v) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}
const round1 = (v) => Math.round(v * 10) / 10;
const num = (v) => String(v).replace('.', ',');

// Extremos da região inteira na janela de 72 h.
export function regionStats(locs) {
  let tmin = Infinity, tmax = -Infinity, gmax = 0, gWhere = null;
  let rainMax = 0, rainWhere = null;
  for (const l of locs) {
    const w = windowHours(l);
    const acc = w.reduce((s, x) => s + x.precip, 0);
    if (acc > rainMax) { rainMax = acc; rainWhere = l; }
    for (const x of w) {
      if (x.temp < tmin) tmin = x.temp;
      if (x.temp > tmax) tmax = x.temp;
      if (x.gust > gmax) { gmax = x.gust; gWhere = l; }
    }
  }
  return { tmin, tmax, gustMax: gmax, gustWhere: gWhere, rainMax: round1(rainMax), rainWhere };
}

// Regras de alerta (inspiradas nos limiares de avisos meteorológicos do INMET).
const RULES = [
  { id: 'granizo', title: 'Tempestade com granizo', level: 3, test: (x) => x.code === 96 || x.code === 99, value: () => null },
  { id: 'tempestade', title: 'Tempestade / raios', level: 2, test: (x) => x.code === 95, value: () => null },
  { id: 'chuva-muito-forte', title: 'Chuva muito forte', level: 3, test: (x) => x.precip >= 25, value: (x) => x.precip, unit: 'mm/h' },
  { id: 'chuva-forte', title: 'Chuva forte', level: 2, test: (x) => x.precip >= 10 && x.precip < 25, value: (x) => x.precip, unit: 'mm/h' },
  { id: 'vendaval', title: 'Vendaval', level: 3, test: (x) => x.gust >= 80, value: (x) => x.gust, unit: 'km/h' },
  { id: 'ventania', title: 'Rajadas fortes', level: 2, test: (x) => x.gust >= 60 && x.gust < 80, value: (x) => x.gust, unit: 'km/h' },
  { id: 'calor', title: 'Calor intenso', level: 2, test: (x) => x.temp >= 35, value: (x) => x.temp, unit: '°C' },
  { id: 'frio', title: 'Frio intenso', level: 2, test: (x) => x.temp <= 5, value: (x) => x.temp, unit: '°C', min: true },
  { id: 'umidade', title: 'Umidade muito baixa', level: 1, test: (x) => x.rh <= 20, value: (x) => x.rh, unit: '%', min: true },
];

// Agrupa por tipo: primeiro horário, valor extremo e onde ocorre.
// `hours` limita a janela (72 h no resumo, poucas horas no alerta rápido).
export function computeAlerts(locs, hours = WINDOW_HOURS) {
  const found = new Map();
  for (const l of locs) {
    for (const x of windowHours(l, hours)) {
      for (const r of RULES) {
        if (!r.test(x)) continue;
        const v = r.value(x);
        const a = found.get(r.id);
        if (!a) {
          found.set(r.id, { id: r.id, title: r.title, level: r.level, unit: r.unit, first: x.time, last: x.time, value: v, where: l.label, points: new Set([l.label]) });
          continue;
        }
        a.points.add(l.label);
        if (x.time < a.first) a.first = x.time;
        if (x.time > a.last) a.last = x.time;
        if (v != null && (r.min ? v < a.value : v > a.value)) { a.value = v; a.where = l.label; }
      }
    }
  }
  return [...found.values()]
    .map((a) => ({ ...a, points: a.points.size }))
    .sort((a, b) => b.level - a.level || a.first.localeCompare(b.first));
}

export function alertText(a) {
  const v = a.value != null ? `até ${Math.round(a.value)} ${a.unit}` : 'previsto';
  return `${a.title}: ${v}, a partir de ${fmtTime(a.first)} (${a.where})`;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const EMOJI = { sun: '☀️', partly: '⛅', cloud: '☁️', fog: '🌫', drizzle: '🌦', rain: '🌧', storm: '⛈', snow: '❄️' };
const emoji = (code) => EMOJI[describeCode(code).kind] || '🌡';
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const DOT = { 3: '🔴', 2: '🟠', 1: '🟡' };

// Linha curta de alerta: "🟠 Chuva forte · dom 16h"
function alertLine(a) {
  return `${DOT[a.level]} ${esc(a.title)} · ${fmtTime(a.first)}`;
}

// Mensagem em HTML do Telegram: resumo da manhã, fácil de ler no celular.
const UV_LVL = (v) => (v < 3 ? 'baixo' : v < 6 ? 'moderado' : v < 8 ? 'alto' : v < 11 ? 'muito alto' : 'extremo');
const hh = (t) => `${Number(t.slice(11, 13))}h`;
const hm = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const DIR8 = (d) => DIRS[Math.round((d || 0) / 45) % 8];
const wet = (x) => x.precip >= 0.2 || x.prob >= 50;

export function telegramReport(name, locs, appUrl) {
  const c = locs[0];
  const now = c.current;
  const today = c.hours[c.startIndex]?.time.slice(0, 10) || now.time.slice(0, 10);
  const rest = c.hours.slice(c.startIndex).filter((x) => x.time.startsWith(today));
  const [d0, ...next] = dailySummary(c, 3);
  const hour = Number(now.time.slice(11, 13));
  const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';

  const lines = [
    `${emoji(now.code)} <b>${hello}, ${shortName(name)}!</b> · ${cap(fmtDate(now.time.slice(0, 10)))}`,
    '',
    nowLine(now),
  ];

  if (d0) {
    lines.push('', '<b>Hoje</b>');
    const peak = rest.length ? rest.reduce((m, x) => (x.temp > m.temp ? x : m)) : null;
    lines.push(`🌡 ${Math.round(d0.min)}° a ${Math.round(d0.max)}°${peak ? ` (máx. às ${hh(peak.time)})` : ''}`);
    const wetH = rest.filter(wet);
    if (wetH.length) {
      lines.push(`☔ Chuva ${d0.prob}%${d0.precip >= 0.5 ? ` · ${num(Math.round(d0.precip))} mm` : ''} · ${rainWhen(wetH)}`);
    } else {
      lines.push(d0.prob >= 20 ? `🌤 Chuva pouco provável (${d0.prob}%)` : '☀️ Sem chuva prevista');
    }
    // Maior período de dia sem chuva (pelo menos 3 h)
    const [rise, set] = c.sun?.[today] || [6, 18];
    let best = null, run = [];
    for (const x of [...rest, null]) {
      const h = x ? Number(x.time.slice(11, 13)) + 0.5 : 0;
      if (x && h > rise && h < set && !wet(x) && x.prob < 30) { run.push(x); continue; }
      if (run.length > (best?.length || 0)) best = run;
      run = [];
    }
    if (wetH.length && best && best.length >= 3) lines.push(`🌤 Sem chuva: ${hh(best[0].time)}–${nextH(best.at(-1).time)}`);
    const uvPeak = rest.filter((x) => x.uv != null).reduce((m, x) => (!m || x.uv > m.uv ? x : m), null);
    if (uvPeak && uvPeak.uv >= 6) lines.push(`🧴 UV ${UV_LVL(uvPeak.uv)} (${Math.round(uvPeak.uv)}) às ${hh(uvPeak.time)}: use protetor`);
    if (c.sun?.[today]?.[0] != null) lines.push(`🌅 Sol ${hm(rise)} – ${hm(set)}`);
  }

  if (next.length) {
    lines.push('', '<b>Próximos dias</b>');
    for (const d of next) {
      const rain = d.prob >= 20 ? ` · ☔ ${d.prob}%${d.precip >= 1 ? ` · ${num(Math.round(d.precip))} mm` : ''}` : '';
      lines.push(`${emoji(d.code)} ${cap(fmtDate(d.date).split(' ')[0])} ${Math.round(d.min)}°–${Math.round(d.max)}° · ${describeCode(d.code).label.toLowerCase()}${rain}`);
    }
  }

  const alerts = computeAlerts(locs);
  lines.push('');
  if (alerts.length) {
    lines.push('<b>Atenção (72 h)</b>');
    alerts.slice(0, 4).forEach((a) => {
      const v = a.value != null ? `, até ${Math.round(a.value)} ${a.unit}` : '';
      lines.push(`${DOT[a.level]} ${esc(a.title)}${v} · ${fmtTime(a.first)} (${esc(a.where)})`);
    });
  } else {
    lines.push(`✅ Sem alertas em ${RADIUS_KM} km nas próximas 72 h`);
  }

  const st = regionStats(locs);
  const reg = [];
  if (st.rainMax >= 1) reg.push(`até ${num(Math.round(st.rainMax))} mm (${esc(st.rainWhere?.label || 'centro')})`);
  if (st.gustMax >= 40) reg.push(`rajadas de ${Math.round(st.gustMax)} km/h`);
  if (reg.length) lines.push(`📍 Raio de ${RADIUS_KM} km, 72 h: ${reg.join(' · ')}`);

  if (appUrl) lines.push('', `👉 <a href="${esc(appUrl)}">Abrir mapa e previsão</a>`);
  return lines.join('\n');
}

// ---------- atualizações a cada 6 h ----------
// Retrato curto da previsão do centro (24 h) para comparar na mensagem seguinte.
export function forecastSnapshot(locs) {
  const c = locs[0];
  return {
    at: c.hours[c.startIndex]?.time,
    hours: windowHours(c, 24).map((x) => ({ t: x.time, temp: Math.round(x.temp), wet: wet(x) ? 1 : 0, precip: round1(x.precip) })),
    alerts: computeAlerts(locs, 24).map((a) => ({ id: a.id, title: a.title, first: a.first })),
  };
}

const nextH = (t) => `${(Number(t.slice(11, 13)) + 1) % 24}h`;
const shortName = (name) => esc(String(name).split(' – ')[0]);
const nowLine = (now) => `<b>Agora:</b> ${Math.round(now.temp)}°, ${describeCode(now.code).label.toLowerCase()}${Math.abs(now.feels - now.temp) >= 2 ? ` (sensação ${Math.round(now.feels)}°)` : ''} · 💧 ${Math.round(now.rh)}% · 💨 ${Math.round(now.wind)} km/h ${DIR8(now.windDir)}`;

// Quando chove, a partir das horas com chuva provável (em ordem):
// um trecho só -> "15h–18h"; trecho longo -> "7h–0h, mais forte 15h–18h";
// espalhada (com pausas) -> "em vários momentos, mais forte 15h–18h".
export function rainWhen(hs) {
  const T = (x) => x.t || x.time;
  const H = 3600e3;
  const span = (b) => (b.length > 1 ? `${hh(T(b[0]))}–${nextH(T(b.at(-1)))}` : `por volta das ${hh(T(b[0]))}`);
  const blocks = [];
  for (const x of hs) {
    const b = blocks.at(-1);
    if (b && new Date(T(x)) - new Date(T(b.at(-1))) <= 2 * H) b.push(x); else blocks.push([x]);
  }
  if (blocks.length === 1 && hs.length <= 6) return span(hs);
  // Janela de 3 h com mais chuva (mm + chance).
  let peak = null, score = -1;
  for (const x of hs) {
    const w = hs.filter((y) => { const d = new Date(T(y)) - new Date(T(x)); return d >= 0 && d < 3 * H; });
    const sc = w.reduce((a, y) => a + (y.precip || 0) + (y.prob || 0) / 100, 0);
    if (sc > score) { score = sc; peak = w; }
  }
  const p = peak.length > 1 ? `${hh(T(peak[0]))}–${nextH(T(peak.at(-1)))}` : `às ${hh(T(peak[0]))}`;
  return blocks.length === 1 ? `${span(hs)}, mais forte ${p}` : `em vários momentos, mais forte ${p}`;
}

// O que mudou na previsão desde o retrato anterior (só no período que os dois cobrem).
export function forecastChanges(prev, cur) {
  if (!prev?.hours?.length || !cur?.hours?.length) return null;
  const end = prev.hours.at(-1).t;
  const before = prev.hours.filter((x) => x.t >= cur.at && x.t <= end);
  const now = cur.hours.filter((x) => x.t <= end);
  if (before.length < 3 || now.length < 3) return null;
  const out = [];
  const wb = before.filter((x) => x.wet), wn = now.filter((x) => x.wet);
  if (!wb.length && wn.length) out.push(`☔ Chuva entrou na previsão: ${rainWhen(wn)}`);
  else if (wb.length && !wn.length) out.push('☀️ A chuva saiu da previsão');
  else if (wb.length && wn.length && Math.abs(new Date(wb[0].t) - new Date(wn[0].t)) >= 2 * 3600e3) out.push(`🕒 Chuva mudou de horário: agora ${rainWhen(wn)}`);
  const mb = Math.max(...before.map((x) => x.temp)), mn = Math.max(...now.map((x) => x.temp));
  if (Math.abs(mn - mb) >= 2) out.push(`🌡 Máxima ${mn > mb ? 'subiu' : 'caiu'} de ${mb}° para ${mn}°`);
  const ids = new Set(cur.alerts.map((a) => a.id));
  for (const a of cur.alerts) if (!prev.alerts?.some((b) => b.id === a.id)) out.push(`⚠️ Novo alerta: ${esc(a.title)} · ${fmtTime(a.first)}`);
  for (const b of prev.alerts || []) if (!ids.has(b.id) && b.first >= cur.at) out.push(`✅ Alerta cancelado: ${esc(b.title)}`);
  return out;
}

// Bloco "Próximas 6 horas" (atualizações e mensagens extras).
function sixHourLines(six) {
  if (!six.length) return [];
  const w = six.filter(wet);
  const mm = six.reduce((s, x) => s + x.precip, 0);
  const p6 = Math.round(Math.max(...six.map((x) => x.prob || 0)));
  const g = Math.max(...six.map((x) => x.gust));
  return [
    '', '<b>Próximas 6 horas</b>',
    w.length
      ? `☔ Chuva ${p6}%${mm >= 0.5 ? ` · ${num(Math.round(mm))} mm` : ''} · ${rainWhen(w)}`
      : p6 >= 20 ? `🌤 Chuva pouco provável (${p6}%)` : '☀️ Sem chuva prevista',
    `🌡 ${Math.round(Math.min(...six.map((x) => x.temp)))}° a ${Math.round(Math.max(...six.map((x) => x.temp)))}°${g >= 30 ? ` · 💨 rajadas de ${Math.round(g)} km/h` : ''}`,
  ];
}

// Mudanças que justificam uma mensagem extra entre as atualizações: chuva que entrou
// ou saiu das próximas 6 h, ou alerta novo nas próximas 24 h (fora os já avisados).
export function extraChanges(prev, cur, skipIds = []) {
  if (!prev?.hours?.length || !cur?.hours?.length) return [];
  const H = 3600e3, t0 = new Date(cur.at).getTime();
  const in6 = (x) => { const d = new Date(x.t) - t0; return d >= 0 && d < 6 * H; };
  const before = prev.hours.filter(in6);
  if (before.length < 4) return [];
  const wb = before.filter((x) => x.wet), wn = cur.hours.filter((x) => in6(x) && x.wet);
  const out = [];
  if (!wb.length && wn.length) out.push(`☔ Chuva entrou na previsão: ${rainWhen(wn)}`);
  else if (wb.length && !wn.length) out.push('☀️ A chuva prevista para as próximas horas saiu da previsão');
  for (const a of cur.alerts) {
    if (!skipIds.includes(a.id) && !prev.alerts?.some((b) => b.id === a.id)) out.push(`⚠️ Novo alerta: ${esc(a.title)} · ${fmtTime(a.first)}`);
  }
  return out;
}

export function telegramExtra(name, locs, appUrl, changes) {
  const c = locs[0];
  const lines = [`🔔 <b>Mudança na previsão · ${shortName(name)}</b>`, '', ...changes, '', `${emoji(c.current.code)} ${nowLine(c.current)}`];
  lines.push(...sixHourLines(windowHours(c, 6)));
  if (appUrl) lines.push('', `👉 <a href="${esc(appUrl)}">Abrir mapa e previsão</a>`);
  return lines.join('\n');
}

export function telegramUpdate(name, locs, appUrl, { slot, prev } = {}) {
  const c = locs[0];
  const now = c.current;
  const label = slot || now.time.slice(11, 16);
  const six = windowHours(c, 6);
  const lines = [`🔄 <b>Atualização ${esc(label)} · ${shortName(name)}</b>`, '', `${emoji(now.code)} ${nowLine(now)}`];

  lines.push(...sixHourLines(six));

  // Depois: a noite (se ainda é dia) ou o dia seguinte.
  const hour = Number(String(c.hours[c.startIndex]?.time || now.time).slice(11, 13));
  const today = String(c.hours[c.startIndex]?.time || now.time).slice(0, 10);
  if (hour < 15) {
    const night = c.hours.filter((x) => x.time.startsWith(today) && Number(x.time.slice(11, 13)) >= 18);
    if (night.length) {
      const p = Math.max(...night.map((x) => x.prob));
      lines.push(`🌙 Noite: ${Math.round(Math.min(...night.map((x) => x.temp)))}°–${Math.round(Math.max(...night.map((x) => x.temp)))}°${p >= 20 ? ` · ☔ ${p}%` : ' · sem chuva'}`);
    }
  } else {
    const d = dailySummary(c, 2).find((x) => x.date > today);
    if (d) lines.push(`${emoji(d.code)} Amanhã: ${Math.round(d.min)}°–${Math.round(d.max)}° · ${describeCode(d.code).label.toLowerCase()}${d.prob >= 20 ? ` · ☔ ${d.prob}%` : ''}`);
  }

  const changes = forecastChanges(prev, forecastSnapshot(locs));
  if (changes) {
    lines.push('', '<b>O que mudou</b>');
    lines.push(...(changes.length ? changes : ['Nada importante.']));
  }

  const alerts = computeAlerts(locs, 24);
  lines.push('');
  if (alerts.length) {
    lines.push('<b>Atenção (24 h)</b>');
    alerts.slice(0, 3).forEach((a) => {
      const v = a.value != null ? `, até ${Math.round(a.value)} ${a.unit}` : '';
      lines.push(`${DOT[a.level]} ${esc(a.title)}${v} · ${fmtTime(a.first)}`);
    });
  } else {
    lines.push('✅ Sem alertas nas próximas 24 h');
  }
  if (appUrl) lines.push('', `👉 <a href="${esc(appUrl)}">Abrir mapa e previsão</a>`);
  return lines.join('\n');
}

// O que fazer em cada tipo de alerta (curto, para o celular).
const TIPS = {
  granizo: 'Guarde o carro em local coberto e fique longe de janelas.',
  tempestade: 'Evite áreas abertas e não se abrigue embaixo de árvores.',
  'chuva-muito-forte': 'Risco de alagamento: evite atravessar ruas e córregos cheios.',
  'chuva-forte': 'Atenção a alagamentos e ruas escorregadias.',
  vendaval: 'Recolha objetos soltos e fique longe de árvores e placas.',
  ventania: 'Prenda ou recolha objetos soltos.',
  calor: 'Beba bastante água e evite o sol forte.',
  frio: 'Agasalhe-se e proteja os animais.',
  umidade: 'Beba água e evite esforço ao ar livre à tarde.',
};
const SPREAD = (k, n) => (k / n >= 0.6 ? 'em quase todo o raio' : k / n >= 0.3 ? 'em parte do raio' : 'em pontos isolados do raio');
const AT = (label) => (label === 'Centro' ? 'no centro' : `a ${label}`);

// Alerta de curto prazo: o que, quando, onde, intensidade, como está agora e o que fazer.
export function telegramAlert(name, alerts, appUrl, locs = [], hours = 3) {
  const c = locs[0];
  const lines = [`🚨 <b>Alerta de tempo · ${shortName(name)}</b>`, `Próximas ${hours} h · raio de ${RADIUS_KM} km`];
  const nowT = c?.hours[c.startIndex]?.time;
  for (const a of alerts) {
    const ahead = nowT ? Math.round((new Date(a.first) - new Date(nowT)) / 3600e3) : null;
    const until = a.last && a.last !== a.first ? nextH(a.last) : null;
    const when = ahead != null && ahead <= 0
      ? `Já começando${until ? `, até ${until}` : ''}`
      : ahead != null && ahead < 12
        ? `${until ? `${hh(a.first)}–${until}` : `Por volta das ${hh(a.first)}`} (começa em ~${ahead} h)`
        : `A partir de ${fmtTime(a.first)}`;
    const v = a.value != null ? ` · até ${Math.round(a.value)} ${a.unit}` : '';
    lines.push('', `${DOT[a.level]} <b>${esc(a.title)}</b>${v}`, `🕐 ${when}`);
    lines.push(`📍 ${cap(SPREAD(a.points, locs.length || 15))}${a.where ? `, mais forte ${AT(esc(a.where))}` : ''}`);
  }
  if (c) {
    // Intensidade geral na janela: chuva por hora e rajadas no pior ponto.
    let rain = 0, gust = 0, prob = 0;
    for (const l of locs) for (const x of windowHours(l, hours)) { rain = Math.max(rain, x.precip); gust = Math.max(gust, x.gust); prob = Math.max(prob, x.prob); }
    const parts = [];
    if (rain >= 0.5) parts.push(`chuva de até ${num(Math.round(rain))} mm/h (${prob}%)`);
    if (gust >= 30) parts.push(`rajadas de ${Math.round(gust)} km/h`);
    lines.push('');
    if (parts.length) lines.push(`🌧 ${cap(parts.join(' · '))}`);
    const now = c.current;
    lines.push(`<b>Agora:</b> ${Math.round(now.temp)}°, ${describeCode(now.code).label.toLowerCase()} · 💨 ${Math.round(now.wind)} km/h`);
  }
  const tips = [...new Set(alerts.map((a) => TIPS[a.id]).filter(Boolean))].slice(0, 2);
  if (tips.length) lines.push(...tips.map((t) => `💡 ${t}`));
  if (appUrl) lines.push('', `👉 <a href="${esc(appUrl)}">Abrir mapa e previsão</a>`);
  return lines.join('\n');
}

// ---------- grade para o mapa (cores contínuas e partículas de vento) ----------
export const GRID_N = 11;          // 11 x 11 = 121 pontos
export const GRID_HALF_KM = 75;    // cobre ±75 km em volta do centro (pontos a cada 15 km)
const GRID_HOURLY = 'temperature_2m,precipitation,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m';
export const GRID_FIELDS = { temp: 'temperature_2m', precip: 'precipitation', clouds: 'cloud_cover', wind: 'wind_speed_10m', dir: 'wind_direction_10m', gust: 'wind_gusts_10m' };

export function gridSpec(lat, lon, n = GRID_N, halfKm = GRID_HALF_KM) {
  const dLat = halfKm / 110.57;
  const dLon = halfKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  const g = { n, north: lat + dLat, south: lat - dLat, west: lon - dLon, east: lon + dLon, points: [] };
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    g.points.push({ lat: g.north - (r / (n - 1)) * (g.north - g.south), lon: g.west + (c / (n - 1)) * (g.east - g.west) });
  }
  return g;
}

export function gridUrl(g) {
  const q = new URLSearchParams({
    latitude: g.points.map((p) => p.lat.toFixed(3)).join(','),
    longitude: g.points.map((p) => p.lon.toFixed(3)).join(','),
    hourly: GRID_HOURLY,
    // Só as horas usadas pelo mapa (resposta ~25% menor que 4 dias inteiros).
    past_hours: '1',
    forecast_hours: '73',
    timezone: 'auto',
    wind_speed_unit: 'kmh',
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

// Hora local atual da região no formato das respostas ("2026-12-12T05:00").
function localHour(offsetSec, now) {
  return new Date(now + offsetSec * 1000).toISOString().slice(0, 13) + ':00';
}

// Converte as respostas em campos: fields[k][hora] = Float32Array(n*n), linha a linha (norte→sul, oeste→leste).
export function buildGrid(g, data, now = Date.now(), hours = WINDOW_HOURS) {
  const first = data[0];
  let start = first.hourly.time.indexOf(localHour(first.utc_offset_seconds || 0, now));
  if (start < 0) start = 0;
  const times = first.hourly.time.slice(start, start + hours);
  const fields = {};
  for (const [k, src] of Object.entries(GRID_FIELDS)) {
    fields[k] = times.map((_, h) => Float32Array.from(data, (d) => Number(d.hourly[src][start + h]) || 0));
  }
  return { ...g, times, fields };
}

export async function fetchGrid(lat, lon, fetchImpl = fetch) {
  const g = gridSpec(lat, lon);
  let data = await getJson(gridUrl(g), fetchImpl);
  if (!Array.isArray(data)) data = [data];
  return buildGrid(g, data);
}

// Valor bilinear na grade; null fora dela.
export function sampleGrid(grid, arr, lat, lon) {
  const n = grid.n;
  const gx = ((lon - grid.west) / (grid.east - grid.west)) * (n - 1);
  const gy = ((grid.north - lat) / (grid.north - grid.south)) * (n - 1);
  if (gx < 0 || gy < 0 || gx > n - 1 || gy > n - 1) return null;
  const x0 = Math.min(n - 2, Math.floor(gx)), y0 = Math.min(n - 2, Math.floor(gy));
  const fx = gx - x0, fy = gy - y0;
  const i = y0 * n + x0;
  return (arr[i] * (1 - fx) + arr[i + 1] * fx) * (1 - fy) + (arr[i + n] * (1 - fx) + arr[i + n + 1] * fx) * fy;
}
