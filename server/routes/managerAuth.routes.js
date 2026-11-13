import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { verifyPassword, needsRehash, hashPassword } from '../utils/crypto.js';
import { zodError } from '../utils/formatting.js';
import { checkLoginRateLimit, registerLoginFailure, clearLoginAttempts } from '../middleware/rateLimit.js';
import { issueOverrideToken } from '../services/overrideAuth.js';
import { createSession } from '../middleware/session.js';
import { buildOfflineApprovalBundle } from '../services/offlineApproval.js';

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

const ELEVATED_SESSION_TTL_MS = 15 * 60_000;
// Cobre abrir a edição/devolução/troca e concluir — o operador autoriza antes
// de montar a alteração, que pode levar alguns minutos.
const APPROVAL_TOKEN_TTL_MS = 30 * 60_000;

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
      // Senha gerencial ainda em texto puro / SHA-256 antigo → regrava no formato novo (scrypt).
      if (needsRehash(settings.managerPassword)) {
        await prisma.companySettings.update({ where: { id: 'company' }, data: { managerPassword: hashPassword(password) } }).catch(() => {});
      }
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

    const token = await issueOverrideToken(prisma, {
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

  const VerifyBasicSchema = z.object({
    password: z.string().min(1, 'Senha obrigatória'),
    actionLabel: z.string().max(200).optional().default('Autorização Gerencial'),
    actionDetails: z.string().max(500).optional().default(''),
    actionLocation: z.string().max(100).optional().default('Sistema'),
  });

  // Autorização gerencial genérica (fechar caixa, zerar histórico, excluir
  // produto, lançamento manual de caixa etc.) — mesma verificação do /verify
  // acima, mas sem exigir motivo nem emitir token de checkout.
  //
  // Antes, essas telas validavam a senha só no CLIENTE (validateManagerAuthorization
  // em data.ts), comparando com `user.password` — campo que o servidor NUNCA
  // envia ao navegador (omit no GET /api/user, por segurança). Ou seja, a opção
  // "autorizar com a senha pessoal de um admin/gerente" nunca funcionava de
  // verdade; só a Senha Gerencial compartilhada (CompanySettings.managerPassword)
  // passava. Se ela não estivesse configurada (ou o usuário tentasse a própria
  // senha de login), a autorização sempre falhava com "senha incorreta".
  //
  // Quando a autorização vem da senha PESSOAL de um admin/gerente, também
  // eleva a sessão (createSession) — mesmo truque do login — pra que a ação
  // seguinte rode com o escopo de quem autorizou, não do operador logado.
  app.post('/api/manager-auth/verify-basic', requireAuth, async (req, res) => {
    const parsed = VerifyBasicSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
    }
    const { password, actionLabel, actionDetails, actionLocation } = parsed.data;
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
    let elevatedSessionId;

    const settings = await prisma.companySettings.findUnique({ where: { id: 'company' }, select: { managerPassword: true } });
    if (settings?.managerPassword && verifyPassword(password, settings.managerPassword)) {
      authorized = true;
      authorizerName = 'Senha Gerencial';
      method = 'manager_password';
      // Senha gerencial ainda em texto puro / SHA-256 antigo → regrava no formato novo (scrypt).
      if (needsRehash(settings.managerPassword)) {
        await prisma.companySettings.update({ where: { id: 'company' }, data: { managerPassword: hashPassword(password) } }).catch(() => {});
      }
    } else {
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
          // Curta (15 min) e só em memória: antes era uma sessão de admin de
          // 30 dias, com renovação automática, entregue ao navegador do
          // operador — dava pra copiá-la e agir como admin indefinidamente.
          elevatedSessionId = await createSession(user.id, user.username, req.ip, { ttlMs: ELEVATED_SESSION_TTL_MS, persist: false });
          break;
        }
      }
    }

    await prisma.managerAuthLog.create({
      data: {
        id: `mgrauth_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        action: actionLabel,
        details: actionDetails,
        location: actionLocation,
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

    // Token de aprovação (uso único) que as rotas de venda fechada exigem no
    // servidor quando quem pede não é admin/gerente — ver services/managerApproval.js.
    const approvalToken = await issueOverrideToken(prisma, {
      type: 'approval',
      requesterId: session.userId,
      requesterUsername: session.username,
      authorizerId,
      authorizerName,
      method,
      reason: actionLabel,
      ttlMs: APPROVAL_TOKEN_TTL_MS,
    });

    res.json({ ok: true, authorizerId, authorizerName, method, sessionId: elevatedSessionId, approvalToken });
  });

  // Pacote para o app desktop conferir a senha do gerente SEM INTERNET
  // (sangria/suprimento e fechamento de caixa offline). Não contém hash de
  // senha — ver server/services/offlineApproval.js.
  app.get('/api/manager-auth/offline-bundle', requireAuth, async (_req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await buildOfflineApprovalBundle(prisma));
    } catch (error) {
      console.error('[offline-bundle]', error);
      res.status(500).json({ error: 'Falha ao gerar pacote de autorização offline.' });
    }
  });
}
