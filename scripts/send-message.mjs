// Envia uma mensagem pronta (HTML do Telegram) aos destinos de sempre.
// Usado pela página de pluviometria: o texto chega pelo workflow pluvio.yml (variável MESSAGE).
import dns from 'node:dns';
import net from 'node:net';
import { sendTelegram } from './telegram.mjs';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

const text = String(process.env.MESSAGE || '').trim();
if (!text) { console.error('Mensagem vazia.'); process.exit(1); }
if (text.length > 4000) { console.error(`Mensagem longa demais (${text.length} caracteres; máximo 4000).`); process.exit(1); }
// Só aceita as marcações simples que a página gera.
const tags = [...text.matchAll(/<\/?([a-z]+)[^>]*>/gi)].map((m) => m[1].toLowerCase());
if (tags.some((t) => !['b', 'i'].includes(t))) { console.error('Mensagem com marcação não permitida.'); process.exit(1); }

await sendTelegram(text, process.env);
console.log(`Resumo enviado (${text.length} caracteres).`);
