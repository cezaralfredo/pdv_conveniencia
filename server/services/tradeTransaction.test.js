// Testes de falha da transação de troca (Sprint 1 da auditoria do PDV).
//
// `runTradeTransaction` é o corpo que o Prisma executa dentro de
// `$transaction(tx => runTradeTransaction(tx, ...))` — aqui ele é chamado
// direto com um `tx` simulado, sem precisar de um banco real. O objetivo
// de cada teste de falha é provar que, quando uma etapa lança erro, as
// etapas SEGUINTES nunca são chamadas (nada fica "pela metade") e o erro
// sobe pra quem chamou em vez de ser engolido — é esse erro que faz o
// Prisma desfazer a transação inteira de verdade num banco real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTradeTransaction } from './tradeTransaction.js';

// tx simulado: cada método registra a chamada e pode ser configurado pra
// lançar erro exatamente numa etapa (`failAt`), imitando falha ao salvar
// venda, falha ao atualizar estoque, etc.
function makeFakeTx({ failAt, stockOnHand = 10 } = {}) {
  const calls = [];
  const maybeFail = (name) => {
    if (failAt === name) throw new Error(`falha simulada em ${name}`);
  };

  return {
    calls,
    sale: {
      findUnique: async (args) => {
        calls.push('sale.findUnique');
        maybeFail('sale.findUnique');
        return { id: args.where.id };
      },
      update: async (args) => {
        calls.push('sale.update');
        maybeFail('sale.update');
        return { id: args.where.id, ...args.data };
      },
    },
    product: {
      findUnique: async (args) => {
        calls.push('product.findUnique');
        maybeFail('product.findUnique');
        return { id: args.where.id, name: 'Produto Teste', stock: stockOnHand };
      },
      findMany: async () => {
        calls.push('product.findMany');
        maybeFail('product.findMany');
        return [];
      },
    },
    saleItem: {
      deleteMany: async () => {
        calls.push('saleItem.deleteMany');
        maybeFail('saleItem.deleteMany');
        return { count: 0 };
      },
      createMany: async () => {
        calls.push('saleItem.createMany');
        maybeFail('saleItem.createMany');
        return { count: 0 };
      },
    },
    cashFlow: {
      upsert: async () => {
        calls.push('cashFlow.upsert');
        maybeFail('cashFlow.upsert');
        return {};
      },
    },
    $queryRawUnsafe: async (_sql, delta) => {
      calls.push('$queryRawUnsafe');
      maybeFail('$queryRawUnsafe');
      return [{ stock: Math.max(0, stockOnHand + delta) }];
    },
    $executeRawUnsafe: async () => {
      calls.push('$executeRawUnsafe');
      // createStockMovement engole os próprios erros — não propaga daqui
    },
  };
}

const baseArgs = {
  sale: {
    id: 'sale-1',
    total: 50,
    registerId: 'reg-1',
    items: [{ productId: 'p1', quantity: 2, price: 25 }],
  },
  stockChanges: [{ productId: 'p1', delta: -2 }],
  cashFlowEntries: [{ id: 'cf-1', type: 'in', amount: 5, description: 'Troca - complemento' }],
  session: { userId: 'u1', username: 'operador' },
};

test('caminho feliz: estoque, venda e caixa são todos aplicados', async () => {
  const tx = makeFakeTx();
  const result = await runTradeTransaction(tx, baseArgs);

  assert.equal(result.id, 'sale-1');
  assert.equal(result.total, 50);
  assert.ok(tx.calls.includes('$queryRawUnsafe'), 'ajustou estoque');
  assert.ok(tx.calls.includes('sale.update'), 'atualizou a venda');
  assert.ok(tx.calls.includes('saleItem.createMany'), 'gravou os itens novos');
  assert.ok(tx.calls.includes('cashFlow.upsert'), 'lançou o caixa');
});

test('falha ao atualizar estoque: erro sobe e a venda nunca chega a ser salva', async () => {
  const tx = makeFakeTx({ failAt: '$queryRawUnsafe' });

  await assert.rejects(
    () => runTradeTransaction(tx, baseArgs),
    /falha simulada em \$queryRawUnsafe/
  );

  // Nada depois da etapa de estoque pode ter rodado
  assert.ok(!tx.calls.includes('sale.update'), 'venda não deve ser atualizada');
  assert.ok(!tx.calls.includes('saleItem.createMany'), 'itens não devem ser gravados');
  assert.ok(!tx.calls.includes('cashFlow.upsert'), 'caixa não deve ser lançado');
});

test('falha ao salvar a venda: erro sobe e itens/caixa nunca são gravados', async () => {
  const tx = makeFakeTx({ failAt: 'sale.update' });

  await assert.rejects(
    () => runTradeTransaction(tx, baseArgs),
    /falha simulada em sale\.update/
  );

  // O ajuste de estoque já rodou (vem antes), mas nada depois da venda
  assert.ok(tx.calls.includes('$queryRawUnsafe'), 'estoque roda antes da venda na sequência');
  assert.ok(!tx.calls.includes('saleItem.createMany'), 'itens não devem ser gravados');
  assert.ok(!tx.calls.includes('cashFlow.upsert'), 'caixa não deve ser lançado');
});

test('venda original inexistente: aborta antes de tocar em estoque ou caixa', async () => {
  const tx = makeFakeTx();
  tx.sale.findUnique = async () => null; // venda não existe mais

  await assert.rejects(
    () => runTradeTransaction(tx, baseArgs),
    /Venda original não encontrada/
  );

  assert.ok(!tx.calls.includes('$queryRawUnsafe'), 'não deve mexer em estoque');
  assert.ok(!tx.calls.includes('cashFlow.upsert'), 'não deve lançar caixa');
});
