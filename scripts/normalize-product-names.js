import prisma from '../server/db/client.js';
import { formatTitleCase } from '../server/utils/formatting.js';

async function main() {
  console.log('🔄 Iniciando normalização tipográfica dos produtos para Title Case inteligente...');
  
  const products = await prisma.product.findMany({
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' }
  });

  console.log(`📦 Total de produtos no banco: ${products.length}`);
  let changed = 0;

  for (const p of products) {
    if (!p.name) continue;
    const formatted = formatTitleCase(p.name);
    if (formatted !== p.name) {
      console.log(`  [Cód ${p.code ?? '-'}] "${p.name}"  ==>  "${formatted}"`);
      await prisma.product.update({
        where: { id: p.id },
        data: { name: formatted }
      });
      changed++;
    }
  }

  if (changed === 0) {
    console.log('✨ Todos os produtos já estão padronizados com Title Case inteligente!');
  } else {
    console.log(`✅ Sucesso! ${changed} de ${products.length} produtos foram atualizados.`);
  }

  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error('❌ Erro na normalização:', e);
  await prisma.$disconnect();
  process.exit(1);
});
