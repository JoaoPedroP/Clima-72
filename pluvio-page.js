// Página de pluviometria: lê a planilha no aparelho, monta o resumo e dispara o envio
// pelo GitHub Actions (workflow pluvio.yml) com a chave de acesso guardada só neste aparelho.
import { openXlsx } from './lib/xlsx.js?v=dev';
import { lerPlanilha, resumoDia, mensagemPluvio, dataBonita } from './lib/pluvio.js?v=dev';

// Não deixa o site abrir dentro de outro site (proteção contra clique disfarçado);
// faz o papel do cabeçalho X-Frame-Options, que o GitHub Pages não permite configurar.
if (window.top !== window.self) {
  document.documentElement.style.display = 'none';
  try { window.top.location.replace(window.location.href); } catch {}
  throw new Error('Página aberta dentro de outro site.');
}

const REPO = 'JoaoPedroP/Clima-72';
const WORKFLOW = 'pluvio.yml';
const API = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}`;
const KEY = 'pluvio.token', SENT = 'pluvio.enviados';
const $ = (id) => document.getElementById(id);

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
function msg(id, text, kind = '') { const el = $(id); el.textContent = text; el.className = `pv-msg ${kind}`; }

async function gh(url, token, opts = {}) {
  return fetch(url, { ...opts, headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
}

// ---------- acesso ----------
function showAccess() {
  const on = !!store.get(KEY);
  $('accessOff').hidden = on;
  $('accessOn').hidden = !on;
  updateSend();
}
$('connect').addEventListener('click', async () => {
  const token = $('token').value.trim();
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) return msg('accessMsg', 'Isso não parece uma chave do GitHub (começa com github_pat_).', 'err');
  msg('accessMsg', 'Conferindo a chave…');
  try {
    const r = await gh(API, token);
    if (r.status === 401) return msg('accessMsg', 'Chave inválida ou vencida.', 'err');
    if (r.status === 404 || r.status === 403) return msg('accessMsg', 'A chave não tem acesso ao projeto Clima-72 (confira "Only select repositories" e "Actions: Read and write").', 'err');
    if (!r.ok) return msg('accessMsg', `O GitHub respondeu ${r.status}. Tente de novo.`, 'err');
    store.set(KEY, token);
    $('token').value = '';
    msg('accessMsg', '');
    showAccess();
  } catch { msg('accessMsg', 'Sem conexão com o GitHub. Tente de novo.', 'err'); }
});
$('disconnect').addEventListener('click', () => {
  if (!confirm('Desconectar este aparelho? Para enviar de novo será preciso colar a chave.')) return;
  store.del(KEY);
  showAccess();
});

// ---------- planilha ----------
let plan = null, texto = '', dia = null;
$('file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  $('fileName').textContent = f.name;
  $('summary').hidden = true;
  msg('fileMsg', 'Lendo a planilha…');
  try {
    if (f.size > 40 * 1024 * 1024) throw new Error('Arquivo grande demais.');
    if (typeof DecompressionStream !== 'function') throw new Error('Este navegador é antigo demais para ler a planilha. Atualize o navegador.');
    plan = await lerPlanilha(await openXlsx(await f.arrayBuffer()));
    if (!plan.ultimo) throw new Error('Não encontrei nenhum dia com leitura na planilha.');
    const sel = $('day');
    sel.innerHTML = '';
    for (const d of plan.datas.slice(-31).reverse()) sel.append(new Option(dataBonita(d), d));
    sel.value = plan.ultimo;
    msg('fileMsg', `Planilha lida: dados até ${dataBonita(plan.ultimo)}.`, 'ok');
    render();
    $('summary').hidden = false;
  } catch (err) {
    plan = null;
    msg('fileMsg', err.message || 'Não consegui ler a planilha.', 'err');
  }
});
$('day').addEventListener('change', render);

function render() {
  dia = $('day').value;
  texto = mensagemPluvio(resumoDia(plan, dia));
  // A mensagem só tem <b> e textos já escapados; a prévia mostra igual ao Telegram.
  $('preview').innerHTML = texto;
  const ja = JSON.parse(store.get(SENT) || '[]').includes(dia);
  msg('sendMsg', ja ? `O resumo de ${dataBonita(dia)} já foi enviado deste aparelho.` : '');
  updateSend();
}

// ---------- envio ----------
function updateSend() {
  const btn = $('send');
  btn.disabled = !plan || !store.get(KEY);
  btn.title = !store.get(KEY) ? 'Conecte este aparelho primeiro' : '';
}
$('send').addEventListener('click', async () => {
  const token = store.get(KEY);
  if (!token || !texto) return;
  const ja = JSON.parse(store.get(SENT) || '[]').includes(dia);
  if (!confirm(`${ja ? 'Este resumo já foi enviado. ' : ''}Enviar o resumo de ${dataBonita(dia)} para os contatos do Telegram?`)) return;
  const btn = $('send');
  btn.disabled = true;
  msg('sendMsg', 'Enviando…');
  const t0 = Date.now();
  try {
    const r = await gh(`${API}/dispatches`, token, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { mensagem: texto } }) });
    if (r.status === 401) { msg('sendMsg', 'A chave deste aparelho venceu ou foi apagada. Desconecte e conecte de novo.', 'err'); return; }
    if (r.status !== 204) { msg('sendMsg', `O GitHub recusou o envio (${r.status}).`, 'err'); return; }
    msg('sendMsg', 'Pedido aceito. Aguardando o envio no Telegram…');
    const res = await acompanhar(token, t0);
    if (res === 'success') {
      const list = JSON.parse(store.get(SENT) || '[]').filter((d) => d !== dia).concat(dia).slice(-60);
      store.set(SENT, JSON.stringify(list));
      msg('sendMsg', `✅ Enviado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`, 'ok');
    } else if (res === 'timeout') {
      msg('sendMsg', 'O envio está demorando. Confira no Telegram em alguns minutos antes de enviar de novo.', 'err');
    } else {
      msg('sendMsg', 'O envio falhou no GitHub. Tente de novo em instantes.', 'err');
    }
  } catch {
    msg('sendMsg', 'Sem conexão. Confira no Telegram antes de tentar de novo.', 'err');
  } finally { updateSend(); }
});

// Acompanha a execução criada depois do clique até terminar (até ~3 min).
async function acompanhar(token, t0) {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const r = await gh(`${API}/runs?event=workflow_dispatch&per_page=5`, token);
      if (!r.ok) continue;
      const run = (await r.json()).workflow_runs?.find((x) => Date.parse(x.created_at) >= t0 - 15000);
      if (run?.status === 'completed') return run.conclusion;
      if (run) msg('sendMsg', 'Enviando no Telegram…');
    } catch {}
  }
  return 'timeout';
}

showAccess();
