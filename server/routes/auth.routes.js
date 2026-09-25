import { z } from 'zod';
import { zodError } from '../utils/formatting.js';
import { checkLoginRateLimit, registerLoginFailure, clearLoginAttempts } from '../middleware/rateLimit.js';
import { activeSessions, createSession, destroySession, getRequestSessionId, setSessionCookie, clearSessionCookie } from '../middleware/session.js';
import { verifyPassword, hashPassword, needsRehash } from '../utils/crypto.js';
import { requireAuth } from '../middleware/auth.js';

const LoginSchema = z.object({
  username: z.string().min(1, 'Username obrigatório').max(100),
  password: z.string().min(1, 'Senha obrigatória').max(200),
});

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Senha atual obrigatória').max(200),
  newPassword: z.string().min(4, 'A nova senha deve ter pelo menos 4 caracteres').max(200),
});

export function registerAuthRoutes(app, { prisma, auditLog }) {

  app.post('/api/auth/login', async (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dados inválidos: ' + zodError(parsed.error) });
    }
    const { username, password } = parsed.data;
    const ip = req.ip || req.headers['x-forwarded-for'];

    // Rate limiting: bloqueia após 5 tentativas por 5 minutos
    const rateCheck = checkLoginRateLimit(username);
    if (!rateCheck.allowed) {
      auditLog({ username, action: 'LOGIN_BLOCKED', meta: { remaining: rateCheck.remaining }, ip });
      return res.status(429).json({
        error: `Muitas tentativas. Aguarde ${rateCheck.remaining}s antes de tentar novamente.`
      });
    }

    try {
      const userCount = await prisma.user.count();

      if (userCount === 0) {
        if (username === 'admin' && password === 'admin') {
          const sessionId = await createSession('admin', 'admin', ip);
          auditLog({ userId: 'admin', username: 'admin', action: 'LOGIN', sessionId, meta: { default: true }, ip });
          const defaultAdmin = { id: 'admin', name: 'Administrador', username: 'admin', role: { name: 'admin', permissions: ['all'] }, active: true };
          res.setHeader('X-Session-Id', sessionId);
          setSessionCookie(req, res, sessionId);
          return res.json({ user: defaultAdmin, sessionId });
        }
        registerLoginFailure(username);
        auditLog({ username, action: 'LOGIN_FAILED', meta: { reason: 'no_users_or_wrong_default' }, ip });
        return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      }

      const user = await prisma.user.findUnique({ where: { username }, include: { role: true, settings: true } });

      if (!user) {
        registerLoginFailure(username);
        auditLog({ username, action: 'LOGIN_FAILED', meta: { reason: 'user_not_found' }, ip });
        return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      }

      if (!user.active) {
        return res.status(403).json({ error: 'Este usuário está inativo. Entre em contato com o administrador.' });
      }

      if (!verifyPassword(password, user.password)) {
        registerLoginFailure(username);
        auditLog({ userId: user.id, username, action: 'LOGIN_FAILED', meta: { reason: 'wrong_password' }, ip });
        return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      }

      // Migração silenciosa: senha em texto puro ou no SHA-256 antigo é
      // regravada no formato novo (scrypt com sal) no primeiro login que dá certo.
      if (needsRehash(user.password)) {
        await prisma.user.update({ where: { id: user.id }, data: { password: hashPassword(password) } });
      }

      clearLoginAttempts(username);
      const sessionId = await createSession(user.id, user.username, ip);
      auditLog({ userId: user.id, username: user.username, action: 'LOGIN', sessionId, ip });

      const userResponse = {
        id: user.id,
        name: user.name,
        username: user.username,
        roleId: user.roleId,
        role: user.role,
        active: user.active,
        settings: user.settings
      };

      res.setHeader('X-Session-Id', sessionId);
      setSessionCookie(req, res, sessionId);
      res.json({ user: userResponse, sessionId });
    } catch (error) {
      console.error('Erro no login:', error);
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    const sessionId = getRequestSessionId(req);
    if (sessionId) {
      const data = activeSessions.get(sessionId);
      await destroySession(sessionId);
      if (data) auditLog({ userId: data.userId, username: data.username, action: 'LOGOUT', sessionId, ip: req.ip });
    }
    clearSessionCookie(req, res);
    res.json({ success: true });
  });

  app.get('/api/auth/me', async (req, res) => {
    try {
      const sessionId = getRequestSessionId(req);
      if (!sessionId) return res.status(401).json({ error: 'Sessão inválida' });

      // Tenta memória primeiro (rápido)
      let sessionData = activeSessions.get(sessionId);

      // Fallback: consulta banco — mesma lógica do requireAuth
      // Garante que restart do servidor não derruba sessões válidas
      if (!sessionData) {
        try {
          const rows = await prisma.$queryRawUnsafe(
            `SELECT "id", "userId", "username", "expiresAt" FROM "Session" WHERE "id" = $1 LIMIT 1`,
            sessionId
          );
          const dbSession = Array.isArray(rows) ? rows[0] : null;
          if (!dbSession || new Date(dbSession.expiresAt) < new Date()) {
            return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
          }
          sessionData = { userId: dbSession.userId, username: dbSession.username, expiresAt: new Date(dbSession.expiresAt).getTime() };
          activeSessions.set(sessionId, sessionData); // restaura na memória
          prisma.$executeRawUnsafe(`UPDATE "Session" SET "lastSeen" = NOW() WHERE "id" = $1`, sessionId).catch(() => {});
        } catch {
          return res.status(401).json({ error: 'Sessão inválida' });
        }
      }

      if (sessionData.expiresAt && Date.now() > sessionData.expiresAt) {
        activeSessions.delete(sessionId);
        return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
      }

      const user = await prisma.user.findUnique({
        where: { id: sessionData.userId },
        include: { role: true, settings: true }
      });

      if (!user || !user.active) {
        activeSessions.delete(sessionId);
        return res.status(401).json({ error: 'Usuário inativo ou não encontrado' });
      }

      res.setHeader('X-Session-Id', sessionId);
      res.json({
        id: user.id,
        name: user.name,
        username: user.username,
        roleId: user.roleId,
        role: user.role,
        active: user.active,
        settings: user.settings
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Troca a própria senha — a senha nunca é enviada ao cliente (omit no
  // GET /api/user), então a validação da senha atual precisa ser feita
  // aqui no servidor, contra o hash salvo no banco.
  app.post('/api/auth/change-password', requireAuth, async (req, res) => {
    const parsed = ChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dados inválidos: ' + zodError(parsed.error) });
    }
    const { currentPassword, newPassword } = parsed.data;
    const { userId, username } = req.sessionData;

    try {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

      if (!verifyPassword(currentPassword, user.password)) {
        auditLog({ userId, username, action: 'PASSWORD_CHANGE_FAILED', meta: { reason: 'wrong_current_password' }, ip: req.ip });
        return res.status(401).json({ error: 'A senha atual está incorreta.' });
      }

      await prisma.user.update({ where: { id: userId }, data: { password: hashPassword(newPassword) } });
      auditLog({ userId, username, action: 'PASSWORD_CHANGED', ip: req.ip });
      res.json({ success: true });
    } catch (error) {
      console.error('Erro ao alterar senha:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // --- USER SETTINGS (PREFERÊNCIAS DE UI) ---
  // IDOR: cada usuário só pode ler/gravar as próprias preferências — o :userId
  // da URL precisa bater com a sessão autenticada.
  app.get('/api/user-settings/:userId', requireAuth, async (req, res) => {
    if (req.params.userId !== req.sessionData.userId) {
      return res.status(403).json({ error: 'Acesso negado.' });
    }
    try {
      const settings = await prisma.userSettings.findUnique({
        where: { userId: req.params.userId }
      });
      res.json(settings || { sidebarCollapsed: false, sidebarExpandedMenus: [] });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put('/api/user-settings/:userId', requireAuth, async (req, res) => {
    if (req.params.userId !== req.sessionData.userId) {
      return res.status(403).json({ error: 'Acesso negado.' });
    }
    try {
      const { sidebarCollapsed, sidebarExpandedMenus } = req.body;
      const settings = await prisma.userSettings.upsert({
        where: { userId: req.params.userId },
        update: { sidebarCollapsed, sidebarExpandedMenus },
        create: { userId: req.params.userId, sidebarCollapsed, sidebarExpandedMenus }
      });
      res.json(settings);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

}
