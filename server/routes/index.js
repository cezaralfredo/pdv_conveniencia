// Todas as rotas da API, na ordem em que precisam ser registradas. Usado pelo
// server.js e pelo servidor dos testes (_testHarness.js), para os testes
// exercitarem exatamente as rotas de produção.
//
// A ordem importa:
//  - estoque antes de produtos: senão GET /api/products/:id engole
//    GET /api/products/stock-levels;
//  - rotas dedicadas (configurações, caixa, vendas) antes do CRUD genérico,
//    que registra /api/<modelo>/:id para vários modelos.
import { registerStockRoutes } from './stock.routes.js';
import { registerProductRoutes } from './products.routes.js';
import { registerSettingsRoutes } from './settings.routes.js';
import { registerSyncRoutes } from './sync.routes.js';
import { registerPublicRoutes } from './public.routes.js';
import { registerAuthRoutes } from './auth.routes.js';
import { registerManagerAuthRoutes } from './managerAuth.routes.js';
import { registerReturnsRoutes } from './returns.routes.js';
import { registerCheckoutRoutes } from './checkout.routes.js';
import { registerCashFlowRoutes } from './cashFlow.routes.js';
import { registerSalesRoutes } from './sales.routes.js';
import { registerCrudRoutes } from './crud.routes.js';
import { registerBottleRoutes } from './bottles.routes.js';
import { registerFinanceAccountsRoutes } from './financeAccounts.routes.js';
import { registerEmployeeRoutes } from './employees.routes.js';
import { registerPixRoutes } from './pix.routes.js';
import { registerCashRegisterRoutes } from './cashRegister.routes.js';
import { registerAdminRoutes } from './admin.routes.js';
import { registerMediaRoutes } from './media.routes.js';
import { clientIpMiddleware } from '../utils/clientIp.js';

/**
 * @param {import('express').Express} app
 * @param {{ prisma: any, io: any, emitPush: Function, emitPushNoInvalidate: Function,
 *   getSyncCache: Function, setSyncCache: Function, auditLog: Function, uploadsDir: string,
 *   warmImages?: boolean, recompressOnBoot?: boolean }} deps
 */
export function registerApiRoutes(app, deps) {
  const { prisma, io, emitPush, emitPushNoInvalidate, getSyncCache, setSyncCache, auditLog, uploadsDir } = deps;
  // Antes de qualquer rota: req.ip passa a ser o IP real do cliente (atrás do
  // Cloudflare + Traefik) — vale para limites, sessões e auditoria.
  app.use(clientIpMiddleware);
  registerStockRoutes(app, { prisma, io, getSyncCache });
  registerProductRoutes(app, { prisma, emitPush, emitPushNoInvalidate, io });
  registerSettingsRoutes(app, { prisma, emitPush, io });
  registerSyncRoutes(app, { prisma, getSyncCache, setSyncCache });
  registerPublicRoutes(app, { prisma, io, getSyncCache, setSyncCache, uploadsDir, warmImages: !!deps.warmImages });
  registerAuthRoutes(app, { prisma, auditLog });
  registerManagerAuthRoutes(app, { prisma });
  registerReturnsRoutes(app, { prisma, io });
  registerCheckoutRoutes(app, { prisma, io, getSyncCache });
  registerCashFlowRoutes(app, { prisma, io });
  registerSalesRoutes(app, { prisma, io });
  registerBottleRoutes(app, { prisma, io });
  registerCrudRoutes(app, { prisma, io, emitPush });
  registerFinanceAccountsRoutes(app, { prisma, io });
  registerEmployeeRoutes(app, { prisma, io });
  registerPixRoutes(app, { prisma, io });
  registerCashRegisterRoutes(app, { prisma, io });
  registerAdminRoutes(app, { prisma, io });
  registerMediaRoutes(app, { prisma, uploadsDir, recompressOnBoot: !!deps.recompressOnBoot });
}
