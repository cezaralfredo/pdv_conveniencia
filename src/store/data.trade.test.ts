// Teste de falha de rede da troca (Sprint 1 da auditoria do PDV).
//
// Antes, o fluxo de troca no PDV chamava saveSale(...) sem await e sem
// checar o retorno — uma falha de rede nessa chamada deixava o estoque já
// ajustado (chamada anterior, separada) e a venda sem ser salva, com a
// tela mostrando sucesso do mesmo jeito. `submitTradeCheckout` faz tudo
// numa chamada só (POST /api/checkout/trade) e só atualiza o estado local
// DEPOIS de confirmar que o servidor respondeu com sucesso — este teste
// simula a rede caindo e prova que, nesse caso, nada no estado local muda
// e a função reporta erro em vez de fingir sucesso.
import test from 'node:test';
import assert from 'node:assert/strict';

// data.ts é escrito para rodar no navegador — cria um shim mínimo de
// window/document/localStorage pra poder importá-lo sob Node puro.
(globalThis as any).window ??= {};
(globalThis as any).window.addEventListener ??= () => {};
(globalThis as any).window.dispatchEvent ??= () => {};
(globalThis as any).window.location ??= { origin: 'http://localhost' };
(globalThis as any).window.parent = (globalThis as any).window;
(globalThis as any).document ??= { addEventListener() {}, visibilityState: 'visible' };
(globalThis as any).localStorage ??= {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

const { submitTradeCheckout, getSales, getProducts } = await import('./data.ts');

test('submitTradeCheckout: erro de rede não atualiza estado local nem finge sucesso', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('network down');
  }) as typeof fetch;

  try {
    const salesBefore = getSales().length;
    const productsBefore = JSON.stringify(getProducts());

    const result = await submitTradeCheckout(
      { id: 'trade-sale-1', items: [], total: 10 } as any,
      [{ productId: 'produto-x', delta: -1 }],
      []
    );

    assert.equal(result.ok, false, 'não pode reportar sucesso quando a rede falha');
    assert.ok(result.error, 'deve trazer uma mensagem de erro pro showAlert exibir');

    // Nada no estado local pode ter mudado — a venda "otimista" de antes
    // (que mutava o cache antes mesmo do fetch responder) é exatamente o
    // que causava a inconsistência.
    assert.equal(getSales().length, salesBefore, 'nenhuma venda deve ser adicionada ao cache local');
    assert.equal(JSON.stringify(getProducts()), productsBefore, 'estoque local não pode mudar sem confirmação do servidor');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
