import crypto from 'crypto';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';
import { zodError } from '../utils/formatting.js';
import { parsePixNotification, notificationDedupKey, hashDeviceToken } from '../services/pixNotification.js';

// ============================================================
// PIX RECEBIDOS — lidos das notificações do app do banco
// O celular da loja (app Geladão Sul) lê as notificações do app do Itaú e
// manda pra cá com um token próprio do aparelho (não a sessão do usuário,
// que expira em 24 h — o celular manda mesmo com o app fechado).
// ============================================================

const NotificationsSchema = z.object({
  notifications: z.array(z.object({
    packageName: z.string().min(1).max(200),
    title: z.string().max(500).nullish(),
    text: z.string().max(2000).nullish(),
    postedAt: z.number().int().positive(), // epoch ms
  })).min(1).max(200),
});

export function registerPixRoutes(app, { prisma, io }) {
  const guard = [requireAuth, requirePermission('caixa')];

  // Gera o token do celular (mostrado uma vez; o app guarda e usa nos envios)
  app.post('/api/pix-devices', ...guard, async (req, res) => {
    const name = String(req.body?.name || 'Celular').slice(0, 100);
    const token = crypto.randomBytes(32).toString('hex');
    const id = `pixdev_${crypto.randomBytes(6).toString('hex')}`;
    try {
      await prisma.pixDevice.create({
        data: { id, name, tokenHash: hashDeviceToken(token), createdBy: req.sessionData?.username || null },
      });
      auditLog({ userId: req.sessionData?.userId, username: req.sessionData?.username, action: 'PIX_DEVICE_CREATED', entityType: 'pixDevice', entityId: id, ip: req.ip });
      res.json({ success: true, device: { id, name }, token });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.get('/api/pix-devices', ...guard, async (req, res) => {
    try {
      const devices = await prisma.pixDevice.findMany({
        where: { revokedAt: null },
        select: { id: true, name: true, createdAt: true, createdBy: true, lastSeenAt: true },
        orderBy: { createdAt: 'desc' },
      });
      res.json(devices);
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.delete('/api/pix-devices/:id', ...guard, async (req, res) => {
    try {
      await prisma.pixDevice.update({ where: { id: req.params.id }, data: { revokedAt: new Date() } });
      res.json({ success: true });
    } catch (error) { res.status(400).json({ error: error.message }); }
  });

  // Recebe as notificações do celular (autenticado pelo token do aparelho)
  app.post('/api/pix-notifications', async (req, res) => {
    const token = req.get('X-Device-Token');
    if (!token) return res.status(401).json({ error: 'Token do aparelho ausente.' });
    const parsed = NotificationsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    try {
      const device = await prisma.pixDevice.findUnique({ where: { tokenHash: hashDeviceToken(token) } });
      if (!device || device.revokedAt) return res.status(401).json({ error: 'Aparelho não autorizado.' });

      let created = 0;
      for (const n of parsed.data.notifications) {
        const dedupKey = notificationDedupKey(device.id, n);
        const info = parsePixNotification(n);
        const result = await prisma.pixNotification.upsert({
          where: { dedupKey },
          update: {},
          create: {
            id: `pixn_${crypto.randomBytes(8).toString('hex')}`,
            deviceId: device.id,
            dedupKey,
            packageName: n.packageName,
            title: n.title || null,
            text: n.text || null,
            postedAt: new Date(n.postedAt),
            kind: info.kind,
            amount: info.amount,
            payerName: info.payerName,
          },
        });
        if (Date.now() - new Date(result.createdAt).getTime() < 5000) created++;
      }
      await prisma.pixDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
      if (created > 0) io.emit('data:changed', { model: 'pixNotification' });
      res.json({ success: true, received: parsed.data.notifications.length });
    } catch (error) {
      console.error('[PIX NOTIFICATIONS]', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // Lista do período (padrão: hoje). all=1 inclui as que não foram
  // reconhecidas como Pix recebido (pra ajustar a leitura).
  app.get('/api/pix-notifications', ...guard, async (req, res) => {
    try {
      const start = req.query.start ? new Date(String(req.query.start)) : (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
      const end = req.query.end ? new Date(String(req.query.end)) : new Date(Date.now() + 60_000);
      const where = { postedAt: { gte: start, lte: end }, ...(req.query.all === '1' ? {} : { kind: 'received' }) };
      const rows = await prisma.pixNotification.findMany({ where, orderBy: { postedAt: 'desc' }, take: 1000 });
      // Leitura melhorou depois de gravar? Mostra o pagador relido do texto
      // original (não altera o banco).
      res.json(rows.map(r => (r.kind === 'received' && !r.payerName
        ? { ...r, payerName: parsePixNotification(r).payerName }
        : r)));
    } catch (error) { res.status(500).json({ error: error.message }); }
  });
}
