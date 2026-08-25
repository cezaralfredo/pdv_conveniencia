import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { verifyPassword } from '../utils/crypto.js';
import { zodError } from '../utils/formatting.js';
import { checkLoginRateLimit, registerLoginFailure, clearLoginAttempts } from '../middleware/rateLimit.js';
import { issueOverrideToken } from '../services/overrideAuth.js';

// Sprint 1 da auditoria do PDV — Correção 3 (controle de desconto/preço manual).
//
// Verifica a senha de gerente CONTRA O BANCO (nunca aceita a palavra do
// cliente de que "já foi autorizado") e, se válida, emite um token de uso
// único que o checkout exige e consome quando o desconto/preço ultrapassa o
// limite configurado — ver server/services/overrideAuth.js e o uso em
// server/routes/checkout.routes.js. Sem esse token (ou com um token
// inválido/expirado/reaproveitado), o checkout REJEITA a venda.
const VerifySchema = z.object({
  password: z.string().min(1, 'Senha obrigatória'),
  type: z.enum(['discount', 'manualPrice']),
  reason: z.string().max(500).optional().default(''),
  actionLabel: z.string().max(200).optional(),
  actionDetails: z.string().max(500).optional(),
});

export function registerManagerAuthRoutes(app, { prisma }) {
  app.post('/api/manager-auth/verify', requireAuth, async (req, res) => {
    const parsed = VerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
    }
    const { password, type, reason, actionLabel, actionDetails } = parsed.data;
    const session = req.sessionData;
    const rateLimitKey = `mgr-auth:${session.userId}`;

    const rateCheck = checkLoginRateLimit(rateLimitKey);
    if (!rateCheck.allowed) {
      return res.status(429).json({ error: `Muitas tentativas. Aguarde ${rateCheck.remaining}s antes de tentar novamente.` });
    }

    let authorized = false;
    let authorizerId = null;
    let authorizerName = 'Não autorizado';
    let method = 'unknown';

    // 1. Senha gerencial compartilhada (CompanySettings.managerPassword)
    const settings = await prisma.companySettings.findUnique({ where: { id: 'company' }, select: { managerPassword: true } });
    if (settings?.managerPassword && verifyPassword(password, settings.managerPassword)) {
      authorized = true;
      authorizerName = 'Senha Gerencial';
      method = 'manager_password';
    } else {
      // 2. Senha de algum usuário ativo com papel gerencial (admin/gerente)
      const users = await prisma.user.findMany({
        where: { active: true },
        select: { id: true, name: true, username: true, password: true, roleId: true, role: { select: { name: true } } },
      });
      for (const user of users) {
        const roleId = (user.roleId || '').toLowerCase();
        const roleName = (user.role?.name || '').toLowerCase();
        const isManagerial = roleId === 'admin' || roleId === 'gerente' || roleName.includes('admin') || roleName.includes('gerente');
        if (isManagerial && user.password && verifyPassword(password, user.password)) {
          authorized = true;
          authorizerId = user.id;
          authorizerName = user.name || user.username;
          method = 'user_password';
          break;
        }
      }
    }

    // Registro em ManagerAuthLog SEMPRE — aprovado ou negado — gravado pelo
    // servidor (não pelo cliente), com o solicitante vindo da sessão real.
    await prisma.managerAuthLog.create({
      data: {
        id: `mgrauth_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        action: actionLabel || (type === 'discount' ? 'Desconto acima do limite' : 'Preço manual fora da camada'),
        details: actionDetails || reason || '',
        location: 'PDV',
        status: authorized ? 'approved' : 'denied',
        requesterId: session.userId,
        requesterName: session.username,
        authorizerId,
        authorizerName,
        method,
      },
    }).catch(() => {}); // log nunca derruba a resposta principal

    if (!authorized) {
      registerLoginFailure(rateLimitKey);
      return res.status(401).json({ error: 'Senha incorreta ou usuário não autorizado.' });
    }
    clearLoginAttempts(rateLimitKey);

    const token = issueOverrideToken({
      type,
      requesterId: session.userId,
      requesterUsername: session.username,
      authorizerId,
      authorizerName,
      method,
      reason,
    });

    res.json({ ok: true, token, authorizerName });
  });
}
