// Autorização do gerente sem internet: o pacote do servidor + a conferência
// do app desktop (electron/offlineApprove.cjs) + a verificação na sincronização
// têm de bater entre si. Sem banco: Prisma mockado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';
import { hashPassword } from '../utils/crypto.js';
import {
  buildOfflineApprovalBundle, verifyOfflineApproval, offlinePayload,
} from './offlineApproval.js';

const require = createRequire(import.meta.url);
const { approveWithBundle } = require('../../electron/offlineApprove.cjs');

const makePrisma = ({ managerPassword, users }) => ({
  companySettings: { findUnique: async () => ({ managerPassword }) },
  user: { findMany: async () => users },
});

const managerUser = (id, password, roleId = 'gerente') =>
  ({ id, name: `Usuário ${id}`, username: id, password, roleId, role: { name: roleId } });

const prisma = makePrisma({
  managerPassword: hashPassword('Gerencia2026'),
  users: [
    managerUser('ana', hashPassword('ana-senha-1')),
    managerUser('op', hashPassword('operador-1'), 'caixa'), // não é gerente: fora do pacote
    managerUser('legado', 'texto-puro'),                     // hash antigo: fora do pacote
  ],
});

const entry = { id: 'cf_1', type: 'out', amount: 150.5, registerId: 'reg_1' };

test('pacote não leva hash de senha, só sal e verificador dos gerentes', async () => {
  const bundle = await buildOfflineApprovalBundle(prisma);
  assert.deepEqual(bundle.credentials.map(c => c.credId).sort(), ['ana', 'company']);
  const json = JSON.stringify(bundle);
  for (const c of bundle.credentials) {
    assert.match(c.salt, /^[0-9a-f]{32}$/);
    assert.match(c.check, /^[0-9a-f]{64}$/);
  }
  assert.ok(!json.includes('scrypt$'), 'hash de senha não pode ir no pacote');
});

test('senha gerencial certa: o computador gera a prova e o servidor aceita', async () => {
  const bundle = await buildOfflineApprovalBundle(prisma);
  const payload = offlinePayload.cashEntry(entry);
  const r = await approveWithBundle({ password: 'Gerencia2026', bundle, payload });
  assert.equal(r.ok, true);
  assert.equal(r.credId, 'company');
  const auth = await verifyOfflineApproval(prisma, { credId: r.credId, proof: r.proof }, payload);
  assert.equal(auth?.authorizerName, 'Senha Gerencial');
  assert.equal(auth?.method, 'offline_manager_password');
});

test('senha pessoal do gerente também vale', async () => {
  const bundle = await buildOfflineApprovalBundle(prisma);
  const payload = offlinePayload.registerClose({ registerId: 'reg_1' });
  const r = await approveWithBundle({ password: 'ana-senha-1', bundle, payload });
  assert.equal(r.ok, true);
  const auth = await verifyOfflineApproval(prisma, { credId: r.credId, proof: r.proof }, payload);
  assert.equal(auth?.authorizerId, 'ana');
});

test('senha errada ou de operador comum é recusada no computador', async () => {
  const bundle = await buildOfflineApprovalBundle(prisma);
  const payload = offlinePayload.cashEntry(entry);
  assert.equal((await approveWithBundle({ password: 'errada', bundle, payload })).ok, false);
  assert.equal((await approveWithBundle({ password: 'operador-1', bundle, payload })).ok, false);
});

test('prova não serve para outra operação (valor ou caixa alterado)', async () => {
  const bundle = await buildOfflineApprovalBundle(prisma);
  const r = await approveWithBundle({ password: 'Gerencia2026', bundle, payload: offlinePayload.cashEntry(entry) });
  const approval = { credId: r.credId, proof: r.proof };
  assert.equal(await verifyOfflineApproval(prisma, approval, offlinePayload.cashEntry({ ...entry, amount: 1500.5 })), null);
  assert.equal(await verifyOfflineApproval(prisma, approval, offlinePayload.cashEntry({ ...entry, registerId: 'reg_2' })), null);
  assert.equal(await verifyOfflineApproval(prisma, approval, offlinePayload.registerClose({ registerId: 'reg_1' })), null);
});

test('o verificador do pacote não permite forjar a prova', async () => {
  const bundle = await buildOfflineApprovalBundle(prisma);
  const crypto = await import('crypto');
  const cred = bundle.credentials.find(c => c.credId === 'company');
  const forged = crypto.createHmac('sha256', Buffer.from(cred.check, 'hex')).update(offlinePayload.cashEntry(entry)).digest('hex');
  assert.equal(await verifyOfflineApproval(prisma, { credId: 'company', proof: forged }, offlinePayload.cashEntry(entry)), null);
});

test('senha trocada depois da autorização offline: servidor recusa', async () => {
  const bundle = await buildOfflineApprovalBundle(prisma);
  const payload = offlinePayload.cashEntry(entry);
  const r = await approveWithBundle({ password: 'Gerencia2026', bundle, payload });
  const changed = makePrisma({ managerPassword: hashPassword('NovaSenha2026'), users: [] });
  assert.equal(await verifyOfflineApproval(changed, { credId: r.credId, proof: r.proof }, payload), null);
});

test('prova malformada ou credencial inexistente: recusa sem erro', async () => {
  const payload = offlinePayload.cashEntry(entry);
  assert.equal(await verifyOfflineApproval(prisma, null, payload), null);
  assert.equal(await verifyOfflineApproval(prisma, { credId: 'company', proof: 'xyz' }, payload), null);
  assert.equal(await verifyOfflineApproval(prisma, { credId: 'nao-existe', proof: '0'.repeat(64) }, payload), null);
});

test('texto da operação é igual no app e no servidor', async () => {
  // Cópia de offlineApprovalPayload (src/store/data.ts) — se um mudar, o outro tem de mudar junto
  const client = {
    cashEntry: (e) => `cashEntry|${e.id}|${e.type}|${Number(e.amount).toFixed(2)}|${e.registerId}`,
    registerClose: (e) => `registerClose|${e.registerId}`,
  };
  assert.equal(client.cashEntry(entry), offlinePayload.cashEntry(entry));
  assert.equal(client.registerClose({ registerId: 'r' }), offlinePayload.registerClose({ registerId: 'r' }));
});
