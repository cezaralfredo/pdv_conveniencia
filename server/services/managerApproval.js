import { getPermissionInfo } from '../middleware/auth.js';
import { prepareOverrideTokens } from './overrideAuth.js';

// Aprovação de gerente conferida NO SERVIDOR para ações que mexem em venda já
// fechada (cancelar, editar, devolver/trocar). Antes a senha era pedida só na
// tela: o servidor aceitava qualquer usuário logado, então dava pra cancelar
// uma venda (e o dinheiro sumir do caixa) chamando a API direto.
//
// Admin/gerente logado passa direto. Os demais precisam do token de aprovação
// que POST /api/manager-auth/verify-basic emite quando a senha do gerente
// confere (tipo 'approval', uso único). Chamar com o `tx` da operação: se ela
// falhar, o consumo do token é desfeito junto.
export class ManagerApprovalError extends Error {
  constructor() {
    super('Esta ação exige a senha de um gerente ou administrador.');
    this.status = 403;
  }
}

export async function requireManagerApproval(db, { userId, token, entityId }) {
  const info = await getPermissionInfo(userId);
  if (info.isAdmin) return null;
  const tokens = await prepareOverrideTokens(db, token ? [token] : []);
  const entry = tokens.consume(token, 'approval');
  if (!entry) throw new ManagerApprovalError();
  await tokens.commit(entityId);
  return entry;
}
