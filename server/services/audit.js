import crypto from 'crypto';
import prisma from '../db/client.js';

// Registra eventos financeiros/segurança na tabela AuditLog (imutável — nunca deleta)
// Graceful: nunca quebra a operação principal em caso de falha
export const auditLog = async ({ userId, username, action, entityType, entityId, oldValue, newValue, meta, ip, sessionId } = {}) => {
  try {
    const id = `${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    await prisma.$executeRawUnsafe(
      `INSERT INTO "AuditLog" ("id","userId","username","action","entityType","entityId","oldValue","newValue","meta","ip","sessionId")
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11)`,
      id, userId || null, username || null, action,
      entityType || null, entityId || null,
      oldValue ? JSON.stringify(oldValue) : null,
      newValue ? JSON.stringify(newValue) : null,
      meta ? JSON.stringify(meta) : null,
      ip || null, sessionId || null
    );
  } catch (e) {
    if (!e.message?.includes('does not exist') && !e.message?.includes('relation')) {
      console.warn('[AUDIT]', action, e.message);
    }
  }
};
