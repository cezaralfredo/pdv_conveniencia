/**
 * Testes do Grupo 19 — server/db/migrations.js + server/db/seed.js
 */

import { strict as assert } from 'assert';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir   = path.join(__dirname, '..', '..');

let passed = 0;
let failed = 0;

function test(label, fn) {
  try {
    fn();
    console.log(`  PASS: ${label}`);
    passed++;
  } catch (e) {
    console.error(`  FAIL: ${label}`);
    console.error(`        ${e.message}`);
    failed++;
  }
}

// ─── [1] node --check ────────────────────────────────────────────────────────

console.log('\n[1] node --check migrations.js');
test('node --check migrations.js', () => {
  execSync('node --check server/db/migrations.js', { cwd: rootDir, stdio: 'pipe' });
});

console.log('\n[2] node --check seed.js');
test('node --check seed.js', () => {
  execSync('node --check server/db/seed.js', { cwd: rootDir, stdio: 'pipe' });
});

console.log('\n[3] node --check server.js');
test('node --check server.js', () => {
  execSync('node --check server.js', { cwd: rootDir, stdio: 'pipe' });
});

// ─── [4] Imports corretos em server.js ───────────────────────────────────────

const serverSrc = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');

console.log('\n[4] server.js importa os módulos do Grupo 19');
test('import applyMigrations presente', () => {
  assert(serverSrc.includes("import { applyMigrations } from './server/db/migrations.js'"));
});
test('import seedDefaultData + warmSyncCache presente', () => {
  assert(serverSrc.includes("import { seedDefaultData, warmSyncCache } from './server/db/seed.js'"));
});

// ─── [5] Funções não estão mais inline em server.js ──────────────────────────

console.log('\n[5] Funções não estão mais inline em server.js');
test('async function applyMigrations removida', () => {
  assert(!serverSrc.includes('async function applyMigrations'));
});
test('async function seedDefaultData removida', () => {
  assert(!serverSrc.includes('async function seedDefaultData'));
});
test('async function warmSyncCache removida', () => {
  assert(!serverSrc.includes('async function warmSyncCache'));
});

// ─── [6] Bootstrap chain com prisma ──────────────────────────────────────────

console.log('\n[6] Bootstrap chain passa prisma como parâmetro');
test('applyMigrations(prisma) no bootstrap', () => {
  assert(serverSrc.includes('applyMigrations(prisma)'));
});
test('seedDefaultData(prisma) no bootstrap', () => {
  assert(serverSrc.includes('seedDefaultData(prisma)'));
});
test('warmSyncCache(prisma) no bootstrap', () => {
  assert(serverSrc.includes('warmSyncCache(prisma)'));
});
test('ordem do bootstrap preservada (.then encadeados)', () => {
  const idx1 = serverSrc.indexOf('applyMigrations(prisma)');
  const idx2 = serverSrc.indexOf('seedDefaultData(prisma)');
  const idx3 = serverSrc.indexOf('warmSyncCache(prisma)');
  assert(idx1 < idx2 && idx2 < idx3, 'Ordem: applyMigrations → seedDefaultData → warmSyncCache');
});

// ─── [7] Todos os 14 register calls ainda presentes ──────────────────────────

console.log('\n[7] Todos os 14 register calls ainda presentes em server.js');
const registerCalls = [
  'registerProductRoutes', 'registerSettingsRoutes', 'registerSyncRoutes',
  'registerPublicRoutes', 'registerAuthRoutes', 'registerStockRoutes',
  'registerReturnsRoutes', 'registerCheckoutRoutes', 'registerCashFlowRoutes',
  'registerSalesRoutes', 'registerCashRegisterRoutes', 'registerAdminRoutes',
  'registerCrudRoutes', 'registerMediaRoutes',
];
for (const name of registerCalls) {
  test(`${name} presente`, () => {
    assert(serverSrc.includes(name + '('), `${name}( não encontrado em server.js`);
  });
}

// ─── [8] migrations.js — estrutura correta ───────────────────────────────────

const migSrc = fs.readFileSync(path.join(rootDir, 'server/db/migrations.js'), 'utf8');

console.log('\n[8] migrations.js — estrutura e dependências');
test('export async function applyMigrations', () => {
  assert(migSrc.includes('export async function applyMigrations(prisma)'));
});
test('import crypto de node built-in', () => {
  assert(migSrc.includes("import crypto from 'crypto'"));
});
test('import DEFAULT_PKG de constants', () => {
  assert(migSrc.includes('DEFAULT_PKG'));
  assert(migSrc.includes("from '../utils/constants.js'"));
});
test('não importa prisma (recebe como parâmetro)', () => {
  assert(!migSrc.includes("from '../db/client.js'"));
});
test('SQL crítico Sprint 3B preservado', () => {
  assert(migSrc.includes('ADD COLUMN IF NOT EXISTS "operatorId"'));
});
test('SQL StockMovement preservado', () => {
  assert(migSrc.includes('CREATE TABLE IF NOT EXISTS "StockMovement"'));
});
test('SQL AuditLog preservado', () => {
  assert(migSrc.includes('CREATE TABLE IF NOT EXISTS "AuditLog"'));
});
test('SQL Session preservado', () => {
  assert(migSrc.includes('CREATE TABLE IF NOT EXISTS "Session"'));
});
test('correção de estoque negativo preservada', () => {
  assert(migSrc.includes('Correção de estoque negativo'));
});

// ─── [9] seed.js — estrutura correta ─────────────────────────────────────────

const seedSrc = fs.readFileSync(path.join(rootDir, 'server/db/seed.js'), 'utf8');

console.log('\n[9] seed.js — estrutura e dependências');
test('export async function seedDefaultData', () => {
  assert(seedSrc.includes('export async function seedDefaultData(prisma)'));
});
test('export async function warmSyncCache', () => {
  assert(seedSrc.includes('export async function warmSyncCache(prisma)'));
});
test('import DEFAULT_ROLES de constants', () => {
  assert(seedSrc.includes('DEFAULT_ROLES'));
  assert(seedSrc.includes("from '../utils/constants.js'"));
});
test('import hashPassword de crypto', () => {
  assert(seedSrc.includes('hashPassword'));
  assert(seedSrc.includes("from '../utils/crypto.js'"));
});
test('import CUSTOMER_SYNC_SELECT e SYNC_FAST_CACHE_TTL_MS de constants', () => {
  assert(seedSrc.includes('CUSTOMER_SYNC_SELECT'));
  assert(seedSrc.includes('SYNC_FAST_CACHE_TTL_MS'));
});
test('import setSyncCache de cache', () => {
  assert(seedSrc.includes('setSyncCache'));
  assert(seedSrc.includes("from '../middleware/cache.js'"));
});
test('não importa prisma (recebe como parâmetro)', () => {
  assert(!seedSrc.includes("from '../db/client.js'"));
});
test('seedDefaultData: upsert de roles DEFAULT_ROLES', () => {
  assert(seedSrc.includes('prisma.role.upsert'));
});
test('seedDefaultData: cria admin padrão se userCount === 0', () => {
  assert(seedSrc.includes('userCount === 0'));
});
test('warmSyncCache: usa Promise.all para queries paralelas', () => {
  assert(seedSrc.includes('Promise.all'));
});
test('warmSyncCache: chama setSyncCache com fast_shared', () => {
  assert(seedSrc.includes("setSyncCache('fast_shared'"));
});

// ─── [10] Regressão: server.js — tamanho coerente ────────────────────────────

console.log('\n[10] server.js — tamanho coerente (< 250 linhas)');
const serverLines = serverSrc.split('\n').length;
test('server.js tem menos de 250 linhas', () => {
  assert(serverLines < 250, `server.js tem ${serverLines} linhas (esperado < 250)`);
});
test('server.js tem mais de 150 linhas (não truncado)', () => {
  assert(serverLines > 150, `server.js tem ${serverLines} linhas (esperado > 150)`);
});

// ─── Resultado ────────────────────────────────────────────────────────────────

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
