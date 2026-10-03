// Pix recebidos lidos das notificações do celular: leitura do texto e rotas
// (Postgres real, banco de teste).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import prisma from '../db/client.js';
import { api, startTestServer, stopTestServer } from './_testHarness.js';
import { parsePixNotification } from '../services/pixNotification.js';

const createdDevices = [];
before(async () => { await startTestServer(); });
after(async () => {
  await prisma.pixNotification.deleteMany({ where: { deviceId: { in: createdDevices } } }).catch(() => {});
  await prisma.pixDevice.deleteMany({ where: { id: { in: createdDevices } } }).catch(() => {});
  await stopTestServer();
});

test('leitura: Pix recebido com valor e pagador, em variações comuns do texto', () => {
  const cases = [
    [{ title: 'Pix recebido', text: 'Você recebeu um Pix de R$ 25,14 de JOAO DA SILVA.' }, 25.14, 'JOAO DA SILVA'],
    [{ title: 'Você recebeu um Pix', text: 'R$ 1.234,56 de Maria Souza Lima' }, 1234.56, 'Maria Souza Lima'],
    [{ title: 'Pix recebido!', text: 'Chegou R$ 7,00 de BAR DO SITONIO via Pix' }, 7, 'BAR DO SITONIO'],
    [{ title: 'Itaú', text: 'Pix de R$ 12,00 recebido de Darlison em 03/10 às 10:42' }, 12, 'Darlison'],
    // Texto real do Itaú (out/2026)
    [{ title: 'Pix recebido', text: 'Você recebeu R$ 0,01 de Miguel, CPF XXX.165.743-XX.' }, 0.01, 'Miguel'],
    [{ title: 'Pix recebido', text: 'Você recebeu R$ 0,02 de 40.004.026 ANTONIO, CNPJ 40.004.026/0001.22.' }, 0.02, 'ANTONIO'],
  ];
  for (const [n, amount, payer] of cases) {
    const r = parsePixNotification(n);
    assert.equal(r.kind, 'received', JSON.stringify(n));
    assert.equal(r.amount, amount, JSON.stringify(n));
    assert.equal(r.payerName, payer, JSON.stringify(n));
  }
});

test('leitura: Pix enviado, pagamento e notificação sem valor não contam como recebido', () => {
  for (const n of [
    { title: 'Pix enviado', text: 'Você enviou um Pix de R$ 50,00 para FULANO' },
    { title: 'Pagamento efetuado', text: 'Pix de R$ 30,00 pago para Loja X' },
    { title: 'Pix recebido', text: 'Toque para ver o comprovante' },
    { title: 'Itaú', text: 'Sua fatura de R$ 300,00 vence amanhã' },
  ]) {
    assert.equal(parsePixNotification(n).kind, 'other', JSON.stringify(n));
  }
});

test('rotas: celular ativado envia Pix; reenvio não duplica; token inválido é recusado; lista só traz recebidos', async () => {
  const { baseUrl } = await startTestServer();
  const dev = await api('POST', '/api/pix-devices', { name: 'Celular Teste' });
  assert.equal(dev.status, 200, JSON.stringify(dev.json));
  createdDevices.push(dev.json.device.id);
  const token = dev.json.token;

  const postedAt = Date.now() - 60_000;
  const body = { notifications: [
    { packageName: 'com.itau', title: 'Pix recebido', text: 'Você recebeu um Pix de R$ 25,14 de JOAO TESTE.', postedAt },
    { packageName: 'com.itau', title: 'Itaú', text: 'Sua fatura de R$ 300,00 vence amanhã', postedAt: postedAt + 1 },
  ] };
  const send = (t) => fetch(`${baseUrl}/api/pix-notifications`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Token': t }, body: JSON.stringify(body),
  });

  assert.equal((await send('token-errado')).status, 401);
  assert.equal((await send(token)).status, 200);
  assert.equal((await send(token)).status, 200); // retry do celular
  assert.equal(await prisma.pixNotification.count({ where: { deviceId: dev.json.device.id } }), 2, 'sem duplicar');

  const list = await api('GET', '/api/pix-notifications');
  const mine = list.json.filter(r => r.deviceId === dev.json.device.id);
  assert.equal(mine.length, 1, 'só o recebido');
  assert.equal(mine[0].amount, 25.14);
  assert.equal(mine[0].payerName, 'JOAO TESTE');

  const all = await api('GET', '/api/pix-notifications?all=1');
  assert.equal(all.json.filter(r => r.deviceId === dev.json.device.id).length, 2, 'all=1 traz a outra também');

  // Celular desativado não envia mais
  await api('DELETE', `/api/pix-devices/${dev.json.device.id}`);
  assert.equal((await send(token)).status, 401);
});
