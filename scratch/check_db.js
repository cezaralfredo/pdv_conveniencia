
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function main() {
  const registers = await prisma.cashRegister.findMany();
  console.log('--- Cash Registers ---');
  console.log(JSON.stringify(registers, null, 2));

  const flows = await prisma.cashFlow.findMany();
  console.log('\n--- Cash Flows ---');
  console.log(JSON.stringify(flows, null, 2));
}

main()
  .catch(e => console.error(e))
  .finally(async () => await prisma.$disconnect());
