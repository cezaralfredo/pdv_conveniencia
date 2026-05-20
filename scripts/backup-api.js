/**
 * BACKUP JSON via API — Geladão Sul PDV
 *
 * Faz backup de todas as tabelas críticas consultando a API local.
 * NÃO precisa de acesso direto ao banco — usa apenas o servidor rodando.
 *
 * Uso:
 *   node scripts/backup-api.js [http://localhost:3001] [--session SESSAO_ID]
 *
 * Exemplos:
 *   node scripts/backup-api.js
 *   node scripts/backup-api.js http://192.168.1.100:3001
 *   node scripts/backup-api.js http://localhost:3001 --session abc123_xyz
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.argv[2] && !process.argv[2].startsWith('--')
  ? process.argv[2]
  : 'http://localhost:3001';

const sessionArg = process.argv.indexOf('--session');
const SESSION_ID = sessionArg !== -1 ? process.argv[sessionArg + 1] : null;

const BACKUP_DIR = path.join(__dirname, '..', 'backups');
const TIMESTAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const BACKUP_FOLDER = path.join(BACKUP_DIR, `backup_api_${TIMESTAMP}`);

const TABLES = [
  { name: 'Produtos',          endpoint: '/api/products',              critical: true },
  { name: 'Clientes',          endpoint: '/api/customer',              critical: true },
  { name: 'Vendas',            endpoint: '/api/sale',                  critical: true },
  { name: 'Caixa',             endpoint: '/api/cashRegister',          critical: true },
  { name: 'Lançamentos',       endpoint: '/api/cashFlow',              critical: true },
  { name: 'Usuários',          endpoint: '/api/user',                  critical: true },
  { name: 'Configurações',     endpoint: '/api/companySettings',       critical: true },
  { name: 'Categorias',        endpoint: '/api/category',              critical: false },
  { name: 'Unidades',          endpoint: '/api/unit',                  critical: false },
  { name: 'Devoluções',        endpoint: '/api/productReturn',         critical: false },
  { name: 'Consumo Interno',   endpoint: '/api/internalConsumption',  critical: false },
  { name: 'Pedidos',           endpoint: '/api/presale',               critical: false },
  { name: 'Perfis (Roles)',    endpoint: '/api/role',                  critical: false },
  { name: 'Log Gerencial',     endpoint: '/api/managerAuthLog',        critical: false },
];

const headers = {
  'Content-Type': 'application/json',
  ...(SESSION_ID ? { 'X-Session-Id': SESSION_ID } : {}),
};

async function fetchTable(table) {
  try {
    const res = await fetch(`${BASE_URL}${table.endpoint}`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { ok: true, data: Array.isArray(data) ? data : [data] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function main() {
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  BACKUP JSON — Geladão Sul PDV`);
  console.log(`  Servidor: ${BASE_URL}`);
  console.log(`  Data: ${new Date().toLocaleString('pt-BR')}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');

  // Testa conexão primeiro
  try {
    const test = await fetch(`${BASE_URL}/api/products`, { headers });
    if (!test.ok) throw new Error(`Status ${test.status}`);
    console.log('✅ Servidor acessível\n');
  } catch (err) {
    console.error(`❌ Não foi possível conectar ao servidor: ${err.message}`);
    console.error(`   Certifique-se que o servidor está rodando em ${BASE_URL}`);
    process.exit(1);
  }

  fs.mkdirSync(BACKUP_FOLDER, { recursive: true });

  const summary = {
    timestamp: new Date().toISOString(),
    server: BASE_URL,
    folder: BACKUP_FOLDER,
    tables: [],
    totalRecords: 0,
    errors: [],
  };

  for (const table of TABLES) {
    process.stdout.write(`  📦 ${table.name.padEnd(20, ' ')} → `);
    const result = await fetchTable(table);

    if (result.ok) {
      const count = result.data.length;
      const filename = path.join(BACKUP_FOLDER, `${table.name.toLowerCase().replace(/\s+/g, '_')}.json`);
      fs.writeFileSync(filename, JSON.stringify(result.data, null, 2), 'utf-8');
      console.log(`${count} registros  ✅`);
      summary.tables.push({ name: table.name, count, file: filename, critical: table.critical });
      summary.totalRecords += count;
    } else {
      console.log(`ERRO: ${result.error}  ⚠️`);
      summary.errors.push({ name: table.name, error: result.error });
      if (table.critical) {
        console.error(`\n  ❌ ATENÇÃO: Falha em tabela CRÍTICA (${table.name}). Verifique antes de continuar.`);
      }
    }
  }

  // Salva sumário
  const summaryFile = path.join(BACKUP_FOLDER, 'RESUMO_BACKUP.json');
  fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 2), 'utf-8');

  // Relatório final
  console.log('');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  BACKUP CONCLUÍDO');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  Pasta: ${BACKUP_FOLDER}`);
  console.log(`  Total de registros: ${summary.totalRecords}`);
  console.log(`  Tabelas com erro: ${summary.errors.length}`);
  console.log('');

  if (summary.errors.length > 0) {
    console.log('  ⚠️  Tabelas com falha:');
    summary.errors.forEach(e => console.log(`     - ${e.name}: ${e.error}`));
    console.log('');
  }

  const criticalOk = TABLES
    .filter(t => t.critical)
    .every(t => summary.tables.find(s => s.name === t.name)?.count !== undefined);

  if (criticalOk) {
    console.log('  ✅ Todas as tabelas CRÍTICAS foram copiadas com sucesso.');
    console.log('  ✅ Seguro para aplicar migrations.');
  } else {
    console.log('  ❌ ATENÇÃO: Falha em tabelas críticas.');
    console.log('  ❌ NÃO aplique migrations sem resolver os erros acima.');
    process.exit(1);
  }

  console.log('');
  console.log(`  Resumo salvo em: ${summaryFile}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
}

main().catch(err => {
  console.error('Erro fatal no backup:', err);
  process.exit(1);
});
