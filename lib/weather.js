// Lógica compartilhada entre o app (navegador) e o relatório do Telegram (Node).
// Dados: Open-Meteo (gratuito, sem chave de API).

export const RADIUS_KM = 72;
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
const HOURLY = 'temperature_2m,relative_humidity_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m';

export function forecastUrl(points) {
  const f = (v) => v.toFixed(4);
  const q = new URLSearchParams({
    latitude: points.map((p) => f(p.lat)).join(','),
    longitude: points.map((p) => f(p.lon)).join(','),
    current: CURRENT,
    hourly: HOURLY,
    forecast_days: '4',
    timezone: 'auto',
    wind_speed_unit: 'kmh',
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

// Converte uma resposta da Open-Meteo para { current, hours, startIndex }.
export function normalize(raw) {
  const h = raw.hourly;
  const hours = h.time.map((time, i) => ({
    time,
    temp: h.temperature_2m[i],
    rh: h.relative_humidity_2m[i],
    precip: h.precipitation[i] ?? 0,
    prob: h.precipitation_probability[i] ?? 0,
    code: h.weather_code[i],
    wind: h.wind_speed_10m[i],
    gust: h.wind_gusts_10m[i],
  }));
  const c = raw.current;
  const nowHour = c.time.slice(0, 13) + ':00';
  let startIndex = hours.findIndex((x) => x.time === nowHour);
  if (startIndex < 0) startIndex = 0;
  return {
    current: {
      time: c.time,
      temp: c.temperature_2m,
      feels: c.apparent_temperature,
      rh: c.relative_humidity_2m,
      precip: c.precipitation,
      code: c.weather_code,
      cloud: c.cloud_cover,
      wind: c.wind_speed_10m,
      windDir: c.wind_direction_10m,
      gust: c.wind_gusts_10m,
    },
    hours,
    startIndex,
    timezone: raw.timezone,
  };
}

export function windowHours(loc, n = WINDOW_HOURS) {
  return loc.hours.slice(loc.startIndex, loc.startIndex + n);
}

export async function fetchRegion(lat, lon, fetchImpl = fetch) {
  const points = samplePoints(lat, lon);
  const res = await fetchImpl(forecastUrl(points));
  if (!res.ok) throw new Error(`Open-Meteo respondeu ${res.status}`);
  let data = await res.json();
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
          found.set(r.id, { id: r.id, title: r.title, level: r.level, unit: r.unit, first: x.time, value: v, where: l.label, points: new Set([l.label]) });
          continue;
        }
        a.points.add(l.label);
        if (x.time < a.first) a.first = x.time;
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
  return `${a.title}: ${v}, a partir de ${fmtTime(a.first)} (${a.where}; ${a.points} de 15 pontos)`;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Mensagem em HTML do Telegram.
export function telegramReport(name, locs, appUrl) {
  const c = locs[0];
  const now = c.current;
  const lines = [];
  lines.push(`🌦 <b>Clima — ${esc(name)}</b>`);
  lines.push(`<i>Raio de ${RADIUS_KM} km · ${fmtDate(now.time.slice(0, 10))} ${now.time.slice(11, 16)}</i>`);
  lines.push('');
  lines.push(`<b>Agora:</b> ${Math.round(now.temp)}°C (sensação ${Math.round(now.feels)}°), ${describeCode(now.code).label.toLowerCase()}, vento ${Math.round(now.wind)} km/h, umidade ${now.rh}%`);
  lines.push('');
  const days = dailySummary(c, 3);
  days.forEach((d, i) => {
    const tag = i === 0 ? 'Hoje' : fmtDate(d.date);
    lines.push(`<b>${tag}:</b> ${Math.round(d.min)}°–${Math.round(d.max)}° · ${describeCode(d.code).label.toLowerCase()} · chuva ${num(d.precip)} mm (${d.prob}%) · rajadas ${Math.round(d.gust)} km/h`);
  });
  const s = regionStats(locs);
  lines.push('');
  lines.push(`<b>Região em 72 h:</b> ${Math.round(s.tmin)}° a ${Math.round(s.tmax)}°; maior chuva acumulada ${num(s.rainMax)} mm${s.rainWhere ? ` (${esc(s.rainWhere.label)})` : ''}; rajada máx. ${Math.round(s.gustMax)} km/h`);
  const alerts = computeAlerts(locs);
  lines.push('');
  if (alerts.length) {
    lines.push('⚠️ <b>Alertas</b>');
    for (const a of alerts) lines.push(`${a.level === 3 ? '🔴' : a.level === 2 ? '🟠' : '🟡'} ${esc(alertText(a))}`);
  } else {
    lines.push('✅ Sem alertas para as próximas 72 h.');
  }
  if (appUrl) { lines.push(''); lines.push(`<a href="${esc(appUrl)}">Abrir mapa interativo</a>`); }
  return lines.join('\n');
}

export function telegramAlert(name, alerts, appUrl) {
  const lines = [`🚨 <b>Alerta de clima — ${esc(name)}</b>`, '<i>Próximas horas, raio de 72 km</i>', ''];
  for (const a of alerts) lines.push(`${a.level === 3 ? '🔴' : '🟠'} ${esc(alertText(a))}`);
  if (appUrl) { lines.push(''); lines.push(`<a href="${esc(appUrl)}">Abrir mapa</a>`); }
  return lines.join('\n');
}
