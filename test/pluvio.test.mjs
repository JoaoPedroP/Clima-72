import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openXlsx, excelDate } from '../lib/xlsx.js';
import { lerPlanilha, resumoDia, mensagemPluvio, nomeBonito } from '../lib/pluvio.js';

// Planilha fictícia (mesmo formato da real): 3 pontos, chuva de 10 mm em dias alternados.
const abrir = async () => lerPlanilha(await openXlsx((await readFile(new URL('./pluvio-ficticia.xlsx', import.meta.url))).buffer));

test('lê as abas e acha o último dia com leitura', async () => {
  const p = await abrir();
  assert.equal(p.ultimo, '2026-12-13');
  assert.deepEqual(p.cols.map((c) => c.nome), ['Ponto Norte', 'São José', 'Lagoa do Meio']);
  assert.equal(excelDate(46369), '2026-12-13');
});

test('resumo do dia: pontos com chuva, sem leitura e acumulados', async () => {
  const s = resumoDia(await abrir());
  assert.equal(s.pontos, 2, 'São José ficou sem leitura');
  assert.deepEqual(s.semLeitura, ['São José']);
  assert.deepEqual(s.comChuva.map((x) => [x.nome, x.mm]), [['Ponto Norte', 12], ['Lagoa do Meio', 7.5]]);
  const msg = mensagemPluvio(s);
  assert.match(msg, /Resumo pluviométrico Maity/);
  assert.match(msg, /Dom, 13\/12\/2026/);
  assert.match(msg, /choveu em 2 de 2 pluviômetros/);
  assert.match(msg, /☔ Ponto Norte 12 · Lagoa do Meio 7,5 mm/);
  assert.match(msg, /Dezembro: \d+ mm · \d+% da média histórica \(100 mm\)/);
  assert.match(msg, /2026: [\d.]+ mm · \d+% do esperado até a data/);
  assert.match(msg, /Sem leitura: São José/);
  assert.ok(!/undefined|NaN/.test(msg));
  // Só <b> na mensagem (o envio recusa outras marcações).
  assert.deepEqual([...new Set([...msg.matchAll(/<\/?([a-z]+)/g)].map((m) => m[1]))], ['b']);
});

test('nomes legíveis', () => {
  assert.equal(nomeBonito('FAZ. SÃO RAIMUNDO'), 'São Raimundo');
  assert.equal(nomeBonito('RESIDENCIAL MAITY (ALFA II)'), 'Residencial Maity (Alfa II)');
  assert.equal(nomeBonito('SANTA MARIA V'), 'Santa Maria V');
  assert.equal(nomeBonito('1º AÇUDE'), '1º Açude');
});
