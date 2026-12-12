// Gera respostas sintéticas no formato da Open-Meteo (para testes sem rede).
export function fakeLocation(i, { storm = false } = {}) {
  const time = [], t = [], rh = [], p = [], pp = [], code = [], ws = [], wg = [], wd = [], cc = [];
  for (let d = 12; d < 16; d++) for (let h = 0; h < 24; h++) {
    const k = (d - 12) * 24 + h;
    time.push(`2026-12-${d}T${String(h).padStart(2, '0')}:00`);
    t.push(+(22 + 7 * Math.sin(((h - 9) / 24) * 2 * Math.PI) + i * 0.3).toFixed(1));
    rh.push(70);
    const rainy = h >= 15 && h <= 18;
    p.push(rainy ? (storm && k === 40 ? 28 : 2.4 + (i % 3)) : 0);
    pp.push(rainy ? 80 : 10);
    code.push(storm && k === 40 ? 95 : rainy ? 63 : h > 6 && h < 19 ? 2 : 0);
    ws.push(12 + (h % 6) * 3); cc.push(h > 12 ? 80 : 20); wd.push((90 + h * 10 + i * 20) % 360); wg.push(storm && k === 40 ? 72 : 30);
  }
  return {
    latitude: -23.5, longitude: -46.6, timezone: 'America/Sao_Paulo', utc_offset_seconds: -10800,
    current: { time: '2026-12-12T05:30', temperature_2m: 19.4, relative_humidity_2m: 81, apparent_temperature: 20.1, precipitation: 0, weather_code: 2, cloud_cover: 40, wind_speed_10m: 9, wind_direction_10m: 135, wind_gusts_10m: 21 },
    hourly: { time, temperature_2m: t, relative_humidity_2m: rh, precipitation: p, precipitation_probability: pp, weather_code: code, cloud_cover: cc, wind_speed_10m: ws, wind_direction_10m: wd, wind_gusts_10m: wg },
  };
}
export const fakeRegion = (n = 15) => Array.from({ length: n }, (_, i) => fakeLocation(i, { storm: i === 4 }));
