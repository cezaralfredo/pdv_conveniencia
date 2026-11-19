import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';

export function registerSalesRoutes(app, { prisma, io }) {

  // Bloqueia DELETE de venda após fechamento do caixa (exige autorização gerencial)
  app.delete('/api/sale/:id', requireAuth, async (req, res) => {
    try {
      const sale = await prisma.sale.findUnique({ where: { id: req.params.id } });
      if (!sale) return res.status(404).json({ error: 'Venda não encontrada.' });

      // Sprint 3B: operador comum só pode deletar suas próprias vendas
      const deleteScope = await getAccessScope(req);
      if (!deleteScope.canViewAll && sale.operatorId && sale.operatorId !== deleteScope.userId) {
        auditLog({
          userId: req.sessionData?.userId, username: req.sessionData?.username,
          action: 'SALE_DELETE_BLOCKED', entityType: 'sale', entityId: req.params.id,
          meta: { reason: 'not_owner', saleOperatorId: sale.operatorId }, ip: req.ip
        });
        return res.status(403).json({ error: 'Você não tem permissão para excluir esta venda.' });
      }

      // Venda ativa já baixou o estoque: apagar direto sumiria com a baixa sem
      // devolver nada. Precisa cancelar antes (/api/sales/:id/cancel devolve).
      if (sale.status !== 'cancelled') {
        return res.status(409).json({
          error: 'Esta venda ainda está ativa e afeta o estoque. Cancele a venda antes de excluí-la.',
          hint: 'Use POST /api/sales/:id/cancel para cancelar (devolve o estoque) e depois exclua.',
        });
      }

      if (sale.registerId) {
        const register = await prisma.cashRegister.findUnique({ where: { id: sale.registerId } });
        if (register?.status === 'closed') {
          auditLog({
            userId: req.sessionData?.userId, username: req.sessionData?.username,
            action: 'SALE_DELETE_BLOCKED', entityType: 'sale', entityId: req.params.id,
            meta: { reason: 'register_closed', registerId: sale.registerId }, ip: req.ip
          });
          return res.status(403).json({
            error: 'Não é possível excluir vendas de um caixa fechado.',
            hint: 'Use o módulo de Estorno ou reabra o caixa com autorização gerencial.'
          });
        }
      }

      // Registra exclusão com dado histórico antes de deletar
      const items = await prisma.saleItem.findMany({ where: { saleId: req.params.id } });
      await prisma.saleItem.deleteMany({ where: { saleId: req.params.id } });
      await prisma.sale.delete({ where: { id: req.params.id } });

      auditLog({
        userId: req.sessionData?.userId, username: req.sessionData?.username,
        action: 'SALE_DELETED', entityType: 'sale', entityId: req.params.id,
        oldValue: { ...sale, items },
        ip: req.ip
      });

      io.emit('data:changed', { model: 'sale' });
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

}
