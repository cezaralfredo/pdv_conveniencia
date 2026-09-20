// Retry para conflitos de concorrência do Postgres em transações Serializable.
//
// Sob isolationLevel: 'Serializable', duas transações que disputam a mesma
// linha/chave (ex.: duas requisições simultâneas com a mesma idempotencyKey,
// ou dois cancelamentos simultâneos da mesma venda) fazem o Postgres abortar
// UMA delas com "serialization failure" (SQLSTATE 40001 — o Prisma mapeia
// isso para o código P2034). Isso não é um erro real: é o banco garantindo
// que as duas não corrompam o estado uma da outra. A prática recomendada
// (inclusive pela própria documentação do Postgres) é reexecutar a transação
// perdedora — ao reexecutar, ela enxerga o resultado já commitado da vencedora
// e se comporta de forma idempotente (ex.: encontra o idempotencyKey já
// aplicado e não duplica nada).
//
// Isto NÃO é um retry genérico de qualquer erro — só de conflito de
// serialização. Qualquer outro erro (estoque insuficiente, venda não
// encontrada etc.) sobe imediatamente, sem retry.
const isSerializationFailure = (err) => {
  if (!err) return false;
  if (err.code === 'P2034') return true; // Prisma: write conflict / deadlock, retry
  const msg = String(err.message || '');
  // Postgres crú (via $queryRawUnsafe/$executeRawUnsafe) fala "could not
  // serialize access"/"deadlock detected"; o query builder do Prisma
  // (tx.product.update, tx.product.findMany etc.) embrulha o MESMO erro
  // (código P2034) na sua própria frase — "Transaction failed due to a
  // write conflict or a deadlock. Please retry your transaction". Ambas
  // precisam ser reconhecidas; sem a segunda, chamadas via query builder
  // (não-raw) nunca eram reexecutadas e o erro transitório vazava pro
  // operador como se fosse definitivo.
  if (/could not serialize access|deadlock detected|40001|write conflict or a deadlock/i.test(msg)) return true;
  // Defesa em profundidade: violação do índice único parcial de
  // idempotencyKey só deveria ser alcançável se o isolamento Serializable
  // não tivesse barrado a corrida antes — mas se acontecer, o retry é a
  // recuperação correta (a re-tentativa encontra a chave já aplicada pela
  // transação vencedora e devolve sucesso sem duplicar nada).
  if (/duplicate key value violates unique constraint/i.test(msg) && /idempotencyKey/i.test(msg)) return true;
  return false;
};

export const withSerializableRetry = async (fn, { retries = 8, baseDelayMs = 15, maxDelayMs = 400 } = {}) => {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt > retries || !isSerializationFailure(err)) throw err;
      // Atraso exponencial com jitter — sob alta contenção (muitas
      // transações Serializable disputando as mesmas linhas ao mesmo
      // tempo, como em execuções de suíte completa de testes), um atraso
      // fixo pequeno esgota o orçamento de tentativas antes que a disputa
      // se resolva. Crescer o atraso a cada tentativa dá mais chance da
      // transação vencedora liberar a linha antes da próxima rodada.
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      await new Promise((resolve) => setTimeout(resolve, exp + Math.random() * exp));
    }
  }
};
