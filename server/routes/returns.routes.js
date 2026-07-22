import { requireAuth } from '../middleware/auth.js';

export function registerReturnsRoutes(app, { prisma, io }) {

  // --- PRODUCT RETURNS (DEVOLUÇÕES) ---

  app.get('/api/returns', requireAuth, async (req, res) => {
    try {
      const since90 = new Date();
      since90.setDate(since90.getDate() - 90);
      const returns = await prisma.productReturn.findMany({
        where: { date: { gte: since90 } },
        orderBy: { date: 'desc' },
        take: 500,
      });
      res.json(returns);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/returns', requireAuth, async (req, res) => {
    try {
      const ret = await prisma.productReturn.create({
        data: req.body
      });
      io.emit('data:changed', { model: 'returns' });
      res.json(ret);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete('/api/returns/:id', requireAuth, async (req, res) => {
    try {
      await prisma.productReturn.delete({ where: { id: req.params.id } });
      io.emit('data:changed', { model: 'returns' });
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

}
