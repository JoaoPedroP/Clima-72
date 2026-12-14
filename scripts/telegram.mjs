// Envio para o Telegram, usado pelo clima (report.mjs) e pelo resumo pluviométrico (send-message.mjs).
// Variáveis: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (vários separados por vírgula), DRY_RUN=1 só imprime.
// Conexão: quem importa já força IPv4 (ver report.mjs / send-message.mjs).
// TELEGRAM_CHAT_ID aceita vários destinos separados por vírgula (pessoas, grupos ou canais).
export async function sendTelegram(text, env = process.env) {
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

