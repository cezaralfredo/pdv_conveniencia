import crypto from 'crypto';
import { isModernHash } from '../utils/crypto.js';

// Autorização do gerente SEM INTERNET (app desktop, fila offline).
//
// Enquanto está online, o app baixa um "pacote" com, para cada senha
// gerencial (Senha Gerencial da empresa + senha pessoal de cada admin/gerente
// ativo), o sal do scrypt e um VERIFICADOR derivado do hash — nunca o hash em
// si. Sem internet, o app desktop (processo principal do Electron, com o
// crypto do Node) calcula h = scrypt(senha digitada, sal) e confere
// derive(h) === verificador. Se bater, gera a prova HMAC(h, operação) que vai
// junto na fila.
//
// Na sincronização o servidor recalcula HMAC(hash guardado no banco, operação):
// só quem digitou a senha certa consegue produzir essa prova, e ela vale só
// para aquela operação (id, valor, caixa). O verificador não permite gerar a
// prova (é derivado do hash, não o contrário).
//
// Limite conhecido (aceito pelo dono do sistema): com acesso ao computador,
// dá para tentar adivinhar a senha a partir do verificador. Por isso ele custa
// um scrypt a mais por tentativa, e a senha gerencial deve ter letras e números.
//
// Só senhas no formato novo (scrypt) entram no pacote — as antigas são
// regravadas no formato novo no próximo uso online.

export const OFFLINE_CHECK_SALT = 'geladao-offline-check-v1';
export const OFFLINE_CHECK_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PASSWORD_SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

const isManagerialUser = (user) => {
  const roleId = (user.roleId || '').toLowerCase();
  const roleName = (user.role?.name || '').toLowerCase();
  return roleId === 'admin' || roleId === 'gerente' || roleName.includes('admin') || roleName.includes('gerente');
};

const splitHash = (stored) => {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return null;
  return { saltHex, hash: Buffer.from(hashHex, 'hex') };
};

/** Verificador guardado no computador: deriva do hash, não permite voltar a ele. */
export const offlineCheckFor = (hashBytes) =>
  crypto.scryptSync(hashBytes, OFFLINE_CHECK_SALT, 32, OFFLINE_CHECK_PARAMS).toString('hex');

/** Prova de que quem autorizou sabia a senha, presa a UMA operação. */
export const offlineProofFor = (hashBytes, payload) =>
  crypto.createHmac('sha256', hashBytes).update(String(payload)).digest('hex');

/** Texto canônico de cada operação autorizável sem internet (cliente e servidor montam igual). */
export const offlinePayload = {
  cashEntry: ({ id, type, amount, registerId }) =>
    `cashEntry|${id}|${type}|${Number(amount).toFixed(2)}|${registerId}`,
  registerClose: ({ registerId }) => `registerClose|${registerId}`,
};

/** Credenciais gerenciais com hash scrypt: [{ credId, name, method, stored }]. */
async function loadManagerCredentials(prisma) {
  const [settings, users] = await Promise.all([
    prisma.companySettings.findUnique({ where: { id: 'company' }, select: { managerPassword: true } }),
    prisma.user.findMany({
      where: { active: true },
      select: { id: true, name: true, username: true, password: true, roleId: true, role: { select: { name: true } } },
    }),
  ]);
  const creds = [];
  if (isModernHash(settings?.managerPassword)) {
    creds.push({ credId: 'company', name: 'Senha Gerencial', method: 'manager_password', authorizerId: null, stored: settings.managerPassword });
  }
  for (const u of users) {
    if (isManagerialUser(u) && isModernHash(u.password)) {
      creds.push({ credId: u.id, name: u.name || u.username, method: 'user_password', authorizerId: u.id, stored: u.password });
    }
  }
  return creds;
}

// O verificador custa ~0,1 s por senha; guarda por hash para não recalcular
// a cada pedido do pacote (só muda quando a senha muda).
const checkCache = new Map();
const cachedCheck = (stored, hashBytes) => {
  let check = checkCache.get(stored);
  if (!check) {
    check = offlineCheckFor(hashBytes);
    if (checkCache.size > 200) checkCache.clear();
    checkCache.set(stored, check);
  }
  return check;
};

/** Pacote que o app desktop guarda para conferir a senha do gerente sem internet. */
export async function buildOfflineApprovalBundle(prisma) {
  const creds = await loadManagerCredentials(prisma);
  const credentials = [];
  for (const c of creds) {
    const parts = splitHash(c.stored);
    if (!parts) continue;
    credentials.push({ credId: c.credId, name: c.name, salt: parts.saltHex, check: cachedCheck(c.stored, parts.hash) });
  }
  return {
    version: 1,
    passwordParams: { ...PASSWORD_SCRYPT_PARAMS, keyLength: 32 },
    checkSalt: OFFLINE_CHECK_SALT,
    checkParams: OFFLINE_CHECK_PARAMS,
    credentials,
    issuedAt: new Date().toISOString(),
  };
}

const ApprovalShape = (a) =>
  a && typeof a === 'object'
  && typeof a.credId === 'string' && a.credId.length > 0 && a.credId.length <= 100
  && typeof a.proof === 'string' && /^[0-9a-f]{64}$/.test(a.proof);

/**
 * Confere uma autorização feita sem internet. Devolve quem autorizou ou null
 * (senha trocada depois, prova adulterada, gerente desativado...).
 */
export async function verifyOfflineApproval(prisma, approval, payload) {
  if (!ApprovalShape(approval)) return null;
  const creds = await loadManagerCredentials(prisma);
  const cred = creds.find(c => c.credId === approval.credId);
  if (!cred) return null;
  const parts = splitHash(cred.stored);
  if (!parts) return null;
  const expected = Buffer.from(offlineProofFor(parts.hash, payload), 'hex');
  const actual = Buffer.from(approval.proof, 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  return {
    authorizerId: cred.authorizerId,
    authorizerName: cred.name,
    method: cred.method === 'manager_password' ? 'offline_manager_password' : 'offline_user_password',
  };
}

/** Registra no log de autorizações (/autorizacoes) a autorização feita sem internet. */
export async function logOfflineApproval(prisma, { session, approval, result, action, details, location }) {
  const approvedAt = typeof approval?.approvedAt === 'string' ? approval.approvedAt : null;
  await prisma.managerAuthLog.create({
    data: {
      id: `mgrauth_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      action,
      details: `${details}${approvedAt ? ` · autorizado sem internet em ${new Date(approvedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : ' · autorizado sem internet'}`,
      location,
      status: result ? 'approved' : 'denied',
      requesterId: session?.userId || null,
      requesterName: session?.username || 'desconhecido',
      authorizerId: result?.authorizerId || null,
      authorizerName: result?.authorizerName || 'Não autorizado (offline)',
      method: result?.method || 'offline_invalid',
    },
  }).catch(() => {}); // log nunca derruba a operação principal
}
