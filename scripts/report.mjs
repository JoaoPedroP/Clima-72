// Envia o resumo diário (MODE=daily), a atualização de 6 em 6 h (MODE=update)
// ou alertas de curto prazo (MODE=alert) para o Telegram.
// Variáveis: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, LAT, LON, REGION_NAME, APP_URL,
//            SEND_AT (ex. 05:30), TZ_NAME (ex. America/Sao_Paulo), ALERT_HOURS (padrão 3), DRY_RUN=1
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import dns from 'node:dns';
import net from 'node:net';

// Nos servidores do GitHub o IPv6 não tem rota e o Node desiste rápido demais do IPv4
// (erro "fetch failed / ETIMEDOUT"). Forçamos IPv4 e damos mais tempo à conexão.
dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);
import { fetchRegion, telegramReport, telegramAlert, telegramUpdate, forecastSnapshot, computeAlerts } from '../lib/weather.js';

// Região padrão em config/region.json; variáveis do repositório (vars.*) têm prioridade.
let fileCfg = {};
try { fileCfg = JSON.parse(readFileSync(new URL('../config/region.json', import.meta.url), 'utf8')); } catch {}
const env = { ...process.env };
for (const [k, v] of Object.entries(fileCfg)) if (!env[k]) env[k] = v;
const MODE = env.MODE || 'daily';
const lat = Number(env.LAT);
const lon = Number(env.LON);
const name = env.REGION_NAME || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;

if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
  console.error('Defina LAT e LON (variáveis do repositório).');
  process.exit(1);
}

// Minutos do dia no fuso indicado.
function minutesNow(tz) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const get = (t) => Number(p.find((x) => x.type === t).value);
  return (get('hour') % 24) * 60 + get('minute');
}

// O agendamento do GitHub roda às 05:00 e pode atrasar; esperamos até o horário exato.
async function waitUntil(hhmm, tz) {
  const [h, m] = hhmm.split(':').map(Number);
  const target = h * 60 + m;
  const diff = target - minutesNow(tz);
  // Até 3 h de espera: os disparos agendados começam por volta das 03:40 (horário local).
  if (diff > 0 && diff <= 180) {
    console.log(`Aguardando ${diff} min até ${hhmm} (${tz})...`);
    await new Promise((r) => setTimeout(r, diff * 60_000));
  }
}

// TELEGRAM_CHAT_ID aceita vários destinos separados por vírgula (pessoas, grupos ou canais).
async function send(text) {
  if (env.DRY_RUN === '1') { console.log(text); return; }
  const token = env.TELEGRAM_BOT_TOKEN;
  const chats = String(env.TELEGRAM_CHAT_ID || '').split(',').map((c) => c.trim()).filter(Boolean);
  if (!token || !chats.length) throw new Error('Defina os secrets TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID.');
  const failed = [];
  for (const [n, chat] of chats.entries()) {
    const tag = `Destino ${n + 1} de ${chats.length}`;
    let lastErr = '';
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }),
          signal: AbortSignal.timeout(30_000),
        });
        const body = await res.json();
        if (body.ok) { console.log(`${tag}: enviado.`); lastErr = ''; break; }
        lastErr = body.description;
        if (res.status < 500 && res.status !== 429) break; // erro definitivo (ex.: chat errado)
      } catch (e) {
        lastErr = e.cause?.code || e.message; // nunca imprime a URL (contém o token)
      }
      if (attempt < 4) { console.warn(`${tag}: falhou (${lastErr}), nova tentativa em ${attempt * 15}s`); await new Promise((r) => setTimeout(r, attempt * 15_000)); }
    }
    if (lastErr) { console.error(`${tag}: ${lastErr}`); failed.push(chat); }
  }
  if (failed.length) throw new Error(`${failed.length} de ${chats.length} destinos falharam (veja acima).`);
}

async function fetchWithRetry(tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fetchRegion(lat, lon); } catch (e) {
      if (i >= tries) throw e;
      console.warn(`Falha (${e.message}), nova tentativa em ${i * 20}s`);
      await new Promise((r) => setTimeout(r, i * 20_000));
    }
  }
}

// Espera até o horário nos envios automáticos: agendados pelo GitHub ou disparados pelo
// despertador externo (AUTO=1), que chama um ou dois minutos antes.
const TZ = env.TZ_NAME || 'America/Sao_Paulo';
let slot = env.SEND_AT;
if ((MODE === 'daily' || MODE === 'update') && env.SEND_AT && (env.GITHUB_EVENT_NAME === 'schedule' || env.AUTO === '1')) {
  await waitUntil(env.SEND_AT, TZ);
  // Se saiu atrasado (o agendador do GitHub chega a atrasar horas), mostra a hora real.
  const [h, m] = env.SEND_AT.split(':').map(Number);
  const late = (minutesNow(TZ) - (h * 60 + m) + 1440) % 1440;
  if (late > 15 && late < 720) { const n = minutesNow(TZ); slot = `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; console.log(`Atraso de ${late} min.`); }
}

const locs = await fetchWithRetry();

// Link único a cada envio, para o navegador do Telegram não abrir uma versão guardada em cache.
if (env.APP_URL) {
  try { const u = new URL(env.APP_URL); u.searchParams.set('t', Date.now().toString(36)); env.APP_URL = u.toString(); } catch {}
}

if (MODE === 'alert') {
  const hours = Number(env.ALERT_HOURS || 3);
  const severe = computeAlerts(locs, hours).filter((a) => a.level >= 2);
  if (!severe.length) { console.log(`Nenhum alerta severo nas próximas ${hours} h.`); process.exit(0); }
  await send(telegramAlert(name, severe, env.APP_URL, locs, hours));
} else {
  // Retrato da previsão enviada, guardado no cache do Actions para dizer "o que mudou" depois.
  const STATE = new URL('../.state/last.json', import.meta.url);
  let prev = null;
  try {
    prev = JSON.parse(readFileSync(STATE, 'utf8'));
    // Retrato velho demais (mais de 14 h) não serve para comparar.
    if (!prev.sentAt || Date.now() - prev.sentAt > 14 * 3600e3) prev = null;
  } catch {}
  if (MODE === 'update') await send(telegramUpdate(name, locs, env.APP_URL, { slot, prev }));
  else await send(telegramReport(name, locs, env.APP_URL));
  if (env.DRY_RUN !== '1') {
    mkdirSync(new URL('../.state/', import.meta.url), { recursive: true });
    writeFileSync(STATE, JSON.stringify({ ...forecastSnapshot(locs), sentAt: Date.now() }));
  }
}
