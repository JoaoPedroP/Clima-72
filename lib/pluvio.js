// Resumo pluviométrico a partir da planilha de precipitação (abas bdPrecipitação, Base e Média Histórica).
import { excelDate } from './xlsx.js?v=dev';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MINUSC = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const ROMANOS = /^(I|II|III|IV|V|VI|VII|VIII|IX|X)$/;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// "FAZ. SÃO RAIMUNDO" -> "São Raimundo"; "RESIDENCIAL MAITY (ALFA II)" -> "Residencial Maity (Alfa II)"
export function nomeBonito(s) {
  const t = String(s).trim().replace(/^FAZ\.?\s+/i, '').replace(/\s+/g, ' ');
  return t.split(' ').map((w, i) => {
    const bare = w.replace(/[()]/g, '');
    if (ROMANOS.test(bare)) return w;
    const lw = w.toLocaleLowerCase('pt-BR');
    if (i > 0 && MINUSC.has(lw)) return lw;
    return lw.replace(/^([("]?)(\p{L})/u, (_, p, c) => p + c.toLocaleUpperCase('pt-BR'));
  }).join(' ');
}

const n0 = (v) => Math.round(v).toLocaleString('pt-BR');
const n1 = (v) => (Math.round(v * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Lê as abas e organiza: pontos, chuva por dia e médias históricas.
export async function lerPlanilha(book) {
  const bd = await book.sheet('bdPrecipitação');
  if (!bd) throw new Error('Aba "bdPrecipitação" não encontrada na planilha.');
  const hi = bd.findIndex((r) => String(r?.[0] ?? '').trim().toUpperCase() === 'DIA');
  if (hi < 0) throw new Error('Cabeçalho "DIA" não encontrado na aba bdPrecipitação.');
  const head = bd[hi];
  const cols = [];
  head.forEach((h, j) => {
    const m = /^\s*(\d+)\s*-\s*(.+?)\s*$/.exec(String(h ?? ''));
    if (j >= 3 && m) cols.push({ j, cod: Number(m[1]), nome: nomeBonito(m[2]) });
  });
  const dias = new Map(); // "AAAA-MM-DD" -> linha
  for (let i = hi + 1; i < bd.length; i++) {
    const d = excelDate(bd[i][0]);
    if (d) dias.set(d, bd[i]);
  }

  // Base: nomes mais completos e marcação de "sem leitura" ("-") por dia.
  const semLeitura = new Map(); // data -> Set(cod)
  const nomes = new Map();
  let ultimo = null;
  const base = await book.sheet('Base');
  if (base) {
    for (const r of base.slice(1)) {
      const d = excelDate(r?.[1]);
      if (!d || r[2] == null) continue;
      nomes.set(Number(r[2]), nomeBonito(r[3] ?? ''));
      if (isNum(r[4])) { if (!ultimo || d > ultimo) ultimo = d; } else {
        if (!semLeitura.has(d)) semLeitura.set(d, new Set());
        semLeitura.get(d).add(Number(r[2]));
      }
    }
  }
  for (const c of cols) if (nomes.get(c.cod)) c.nome = nomes.get(c.cod);

  // Último dia com leitura: o da Base; sem a Base, o último dia com algum valor diferente de vazio.
  if (!ultimo) for (const [d, r] of dias) if (cols.some((c) => isNum(r[c.j])) && (!ultimo || d > ultimo)) ultimo = d;

  const mh = await book.sheet('Média Histórica');
  const media = mh?.find((r) => /m[ée]dia/i.test(String(r?.[0] ?? '')));
  const mediaMes = media ? media.slice(1, 13).map((v) => (isNum(v) ? v : null)) : Array(12).fill(null);

  return { cols, dias, semLeitura, ultimo, mediaMes, datas: [...dias.keys()].filter((d) => d <= (ultimo || '9999')).sort() };
}

// Soma por ponto num intervalo de datas (inclusive); só entram pontos com alguma leitura no período
// (dias marcados "-" na Base não contam, mesmo que a bdPrecipitação tenha 0).
function somas(p, de, ate) {
  const acc = new Map();
  for (const [d, r] of p.dias) {
    if (d < de || d > ate) continue;
    const sem = p.semLeitura.get(d);
    for (const c of p.cols) if (isNum(r[c.j]) && !sem?.has(c.cod)) acc.set(c.cod, (acc.get(c.cod) || 0) + r[c.j]);
  }
  return acc;
}
const mediaDe = (acc) => (acc.size ? [...acc.values()].reduce((a, b) => a + b, 0) / acc.size : 0);
const addDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

export function resumoDia(p, data = p.ultimo) {
  const r = p.dias.get(data);
  if (!r) throw new Error(`Sem dados para ${data}.`);
  const sem = p.semLeitura.get(data) || new Set();
  const nome = new Map(p.cols.map((c) => [c.cod, c.nome]));
  const ano = data.slice(0, 4), mes = Number(data.slice(5, 7));
  // Pontos ativos: tiveram leitura em algum dia do ano.
  const anoAcc = somas(p, `${ano}-01-01`, data);
  const leituras = p.cols.filter((c) => anoAcc.has(c.cod) && !sem.has(c.cod) && isNum(r[c.j])).map((c) => ({ cod: c.cod, nome: c.nome, mm: r[c.j] }));
  const comChuva = leituras.filter((x) => x.mm > 0).sort((a, b) => b.mm - a.mm || a.nome.localeCompare(b.nome));
  const mesAcc = somas(p, `${data.slice(0, 7)}-01`, data);
  const semanaAcc = somas(p, addDias(data, -6), data);
  // Média histórica esperada até a data: meses completos + fração do mês atual.
  const diasNoMes = new Date(Date.UTC(+ano, mes, 0)).getUTCDate();
  const hist = p.mediaMes;
  const esperadoAno = hist.every((v) => v != null) ? hist.slice(0, mes - 1).reduce((a, b) => a + b, 0) + hist[mes - 1] * (Number(data.slice(8, 10)) / diasNoMes) : null;
  const top = (acc) => [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([cod, mm]) => ({ nome: nome.get(cod), mm }));
  return {
    data,
    pontos: leituras.length,
    media: leituras.length ? leituras.reduce((a, x) => a + x.mm, 0) / leituras.length : 0,
    comChuva,
    semLeitura: [...sem].map((c) => nome.get(c)).filter(Boolean),
    semana: mediaDe(semanaAcc),
    mes: { nome: MESES[mes - 1], media: mediaDe(mesAcc), historica: hist[mes - 1], top: top(mesAcc) },
    ano: { ano, media: mediaDe(anoAcc), esperado: esperadoAno, anual: hist.every((v) => v != null) ? hist.reduce((a, b) => a + b, 0) : null, top: top(anoAcc) },
  };
}

export function dataBonita(d) {
  const wd = SEMANA[new Date(d + 'T12:00:00Z').getUTCDay()];
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)}, ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

// Mensagem do Telegram (HTML).
export function mensagemPluvio(s, titulo = 'Maity') {
  const L = [`🌧 <b>Resumo pluviométrico ${esc(titulo)}</b>`, `<b>${dataBonita(s.data)}</b>`, '', '<b>No dia</b>'];
  L.push(`Média: ${n1(s.media)} mm · choveu em ${s.comChuva.length} de ${s.pontos} pluviômetros`);
  if (s.comChuva.length) L.push(`☔ ${s.comChuva.map((x) => `${esc(x.nome)} ${n1(x.mm)}`).join(' · ')} mm`);
  else L.push('☀️ Nenhum pluviômetro registrou chuva');

  L.push('', '<b>Acumulado</b> (média dos pluviômetros)');
  L.push(`Últimos 7 dias: ${n1(s.semana)} mm`);
  const pm = s.mes.historica ? ` · ${n0((s.mes.media / s.mes.historica) * 100)}% da média histórica (${n0(s.mes.historica)} mm)` : '';
  L.push(`${s.mes.nome.charAt(0).toUpperCase() + s.mes.nome.slice(1)}: ${n0(s.mes.media)} mm${pm}`);
  const pa = s.ano.esperado ? ` · ${n0((s.ano.media / s.ano.esperado) * 100)}% do esperado até a data (${n0(s.ano.esperado)} mm)` : '';
  L.push(`${s.ano.ano}: ${n0(s.ano.media)} mm${pa}`);

  if (s.mes.top.length && s.mes.top[0].mm > 0) L.push('', `<b>Mais chuva em ${s.mes.nome}</b>`, s.mes.top.map((x) => `${esc(x.nome)} ${n0(x.mm)}`).join(' · ') + ' mm');
  if (s.ano.top.length) L.push('', `<b>Mais chuva em ${s.ano.ano}</b>`, s.ano.top.map((x) => `${esc(x.nome)} ${n0(x.mm)}`).join(' · ') + ' mm');
  if (s.semLeitura.length) L.push('', `⚠️ Sem leitura: ${s.semLeitura.map(esc).join(', ')}`);
  return L.join('\n');
}
