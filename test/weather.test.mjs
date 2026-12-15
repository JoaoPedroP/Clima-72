import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePoints, fetchRegion, computeAlerts, dailySummary, telegramReport, windowHours, forecastUrl } from '../lib/weather.js';
import { fakeRegion, fakeLocation } from './fixture.mjs';
import { gridSpec, buildGrid, sampleGrid } from '../lib/weather.js';

const haversine = (a, b) => {
  const r = (x) => (x * Math.PI) / 180, R = 6371;
  const dl = r(b.lat - a.lat), dn = r(b.lon - a.lon);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const fakeFetch = async () => ({ ok: true, json: async () => fakeRegion() });

test('15 pontos, o mais distante a 30 km', () => {
  const pts = samplePoints(-23.55, -46.63);
  assert.equal(pts.length, 15);
  const max = Math.max(...pts.map((p) => haversine(pts[0], p)));
  assert.ok(Math.abs(max - 30) < 0.5, `max=${max}`);
  assert.match(forecastUrl(pts), /latitude=-23\.5500%2C/);
});

test('janela começa na hora atual e tem 72 h', async () => {
  const locs = await fetchRegion(-23.55, -46.63, fakeFetch);
  const w = windowHours(locs[0]);
  assert.equal(w.length, 72);
  assert.equal(w[0].time, '2026-12-12T05:00');
});

test('alertas agregam tempestade, chuva e rajadas', async () => {
  const locs = await fetchRegion(-23.55, -46.63, fakeFetch);
  const ids = computeAlerts(locs).map((a) => a.id);
  assert.deepEqual(ids.sort(), ['chuva-muito-forte', 'tempestade', 'ventania'].sort());
  const chuva = computeAlerts(locs).find((a) => a.id === 'chuva-muito-forte');
  assert.equal(chuva.value, 28);
  assert.equal(chuva.where, locs[4].label);
  assert.equal(computeAlerts(locs, 3).length, 0, 'nada nas próximas 3 h');
});

test('resumo diário e mensagem do Telegram', async () => {
  const locs = await fetchRegion(-23.55, -46.63, fakeFetch);
  const d = dailySummary(locs[0], 3);
  assert.equal(d.length, 3);
  assert.equal(d[0].date, '2026-12-12');
  assert.equal(d[0].precip, 9.6);
  const msg = telegramReport('São Paulo <SP>', locs, 'https://x.github.io/clima72/');
  assert.match(msg, /São Paulo &lt;SP&gt;/);
  assert.match(msg, /Bom dia, São Paulo &lt;SP&gt;!/);
  assert.match(msg, /No raio de 30 km em 72 h/);
  assert.match(msg, /Mín 15° · Máx 29°/);
  assert.match(msg, /mais provável entre 15h e 19h/);
  assert.match(msg, /Chuva muito forte, até 28 mm\/h · dom 16h/);
  assert.ok(msg.split('\n').length <= 28, 'mensagem ainda cabe numa tela');
  assert.ok(!/undefined|NaN/.test(msg));
  console.log('\n' + msg);
});

test('grade 11x11, campos por hora e interpolação', () => {
  const g = gridSpec(-6.17, -47.36);
  assert.equal(g.points.length, 121);
  const data = g.points.map((_, i) => fakeLocation(i % 7));
  const now = Date.UTC(2026, 11, 12, 8, 10); // 05:10 em UTC-3
  const grid = buildGrid(g, data, now);
  assert.equal(grid.times.length, 72);
  assert.equal(grid.times[0], '2026-12-12T05:00');
  assert.equal(grid.fields.temp[0].length, 121);
  const v = sampleGrid(grid, grid.fields.temp[0], -6.17, -47.36);
  assert.ok(v > 10 && v < 30, `v=${v}`);
  assert.equal(sampleGrid(grid, grid.fields.temp[0], 10, 10), null);
});

test('reanchor recoloca a janela na hora local atual', async () => {
  const { normalize, reanchor } = await import('../lib/weather.js');
  const { fakeLocation } = await import('./fixture.mjs');
  const loc = normalize(fakeLocation(0));
  // 2026-12-12T10:20 em Brasília (UTC-3) = 13:20 UTC
  const r = reanchor(loc, Date.UTC(2026, 11, 12, 13, 20));
  assert.equal(r.hours[r.startIndex].time, '2026-12-12T10:00');
  assert.equal(reanchor(loc, Date.UTC(2027, 0, 1)), null);
});

test('getJson tenta de novo após falha de rede e não repete erro 400', async () => {
  const { getJson } = await import('../lib/weather.js');
  let n = 0;
  const flaky = async () => { if (n++ === 0) throw new TypeError('fetch failed'); return { ok: true, json: async () => ({ ok: 1 }) }; };
  assert.deepEqual(await getJson('x', flaky), { ok: 1 });
  let m = 0;
  const bad = async () => { m++; return { ok: false, status: 400 }; };
  await assert.rejects(getJson('x', bad), /400/);
  assert.equal(m, 1);
});

test('atualização de 6 h: próximas horas, depois e o que mudou', async () => {
  const { telegramUpdate, forecastSnapshot, forecastChanges } = await import('../lib/weather.js');
  const locs = await fetchRegion(-23.55, -46.63, fakeFetch);
  const first = telegramUpdate('São Paulo – SP', locs, 'https://x/', { slot: '11:30' });
  assert.match(first, /Atualização 11:30 · São Paulo<\/b>/);
  assert.match(first, /Próximas 6 horas/);
  assert.ok(!/Mudou desde/.test(first), 'sem retrato anterior não compara');
  assert.match(first, /Chuva provável .* · chance de \d+%|Pouca chance de chuva \(\d+%\)|Sem chuva prevista/);
  assert.ok(!/undefined|NaN/.test(first));

  // Retrato anterior sem chuva e com máxima 4° menor: a mensagem aponta as mudanças.
  const snap = forecastSnapshot(locs);
  assert.equal(snap.hours.length, 24);
  const prev = { ...snap, hours: snap.hours.map((x) => ({ ...x, wet: 0, temp: x.temp - 4 })), alerts: [{ id: 'calor', title: 'Calor intenso', first: '2026-12-13T14:00' }] };
  const ch = forecastChanges(prev, snap);
  assert.ok(ch.some((l) => /Chuva entrou na previsão/.test(l)), ch.join('\n'));
  assert.ok(ch.some((l) => /Máxima subiu de \d+° para \d+°/.test(l)));
  assert.ok(ch.some((l) => /Alerta cancelado: Calor intenso/.test(l)));
  assert.deepEqual(forecastChanges(snap, snap), []);
  const msg = telegramUpdate('São Paulo – SP', locs, 'https://x/', { slot: '11:30', prev });
  assert.match(msg, /Mudou desde a última mensagem/);
  assert.ok(msg.split('\n').length <= 24);
  console.log('\n' + msg);
});

test('alerta severo traz quando, onde, intensidade, agora e o que fazer', async () => {
  const { telegramAlert } = await import('../lib/weather.js');
  const locs = await fetchRegion(-23.55, -46.63, fakeFetch);
  const severe = computeAlerts(locs).filter((a) => a.level >= 2);
  const msg = telegramAlert('Campestre do Maranhão – Maranhão', severe, 'https://x/', locs, 3);
  assert.match(msg, /Alerta de tempo · Campestre do Maranhão<\/b>/);
  assert.match(msg, /Tempestade \/ raios/);
  assert.match(msg, /A partir (das \d+h \(em ~\d+ h\)|de \S+ \d+h)/);
  assert.match(msg, /mais forte (no centro|a \d+ km)/);
  assert.match(msg, /Agora:/);
  assert.match(msg, /💡 /);
  assert.ok(!/undefined|NaN/.test(msg));
  console.log('\n' + msg);
});
