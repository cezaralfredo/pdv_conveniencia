import { PrismaClient } from '@prisma/client';

// Singleton — uma única instância compartilhada por todo o processo.
// Nunca instanciar PrismaClient fora deste módulo.
const prisma = new PrismaClient();

export default prisma;
