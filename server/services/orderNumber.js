// Próximo número de pedido (Presale.orderNumber).
//
// Antes: cada rota lia o maior número do banco e somava 1. Dois pedidos ao
// mesmo tempo (catálogo + PDV, ou dois clientes no catálogo) liam o mesmo
// máximo e gravavam o MESMO número — não há @unique na coluna.
//
// Agora o número é reservado em memória logo depois da leitura: o trecho
// entre o `await` e o `return` é síncrono, então duas chamadas concorrentes
// nunca recebem o mesmo valor. Sem mudança no schema (um @unique quebraria o
// deploy se o banco já tiver números repetidos).
//
// Vale para UM processo Node por banco (o caso de hoje: um container por
// loja). Se um dia rodar mais de uma instância no mesmo banco, trocar por uma
// SEQUENCE do Postgres.
let lastIssued = 0;

export async function nextOrderNumber(prisma) {
  const agg = await prisma.presale.aggregate({ _max: { orderNumber: true } });
  const dbMax = agg?._max?.orderNumber || 0;
  lastIssued = Math.max(lastIssued, dbMax) + 1;
  return lastIssued;
}

// Só para testes.
export function _resetOrderNumberCache() { lastIssued = 0; }
