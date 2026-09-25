// Um pedido (Presale) "reservou" estoque quando o estoque dos itens dele já
// foi baixado ao salvar o pedido. Só o PDV faz isso (POS/POS2 ajustam o
// estoque antes de gravar o pedido). Pedido que chega de fora — catálogo,
// atacado, iFood, Zé — é gravado sem mexer no estoque.
//
// Antes o servidor tratava TODO pedido como reservado: finalizar um pedido do
// catálogo/atacado não baixava nada (descontava uma reserva que não existia)
// e cancelar devolvia ao estoque o que nunca tinha saído.
//
// `stockReserved` é gravado pelo PDV a partir desta versão; pedido antigo sem
// o campo segue a regra de antes pela origem (sem origem = criado no PDV).
const PDV_SOURCES = new Set(['pos', 'local']);

export const presaleReservesStock = (presale) => {
  if (!presale) return false;
  if (presale.stockReserved === true || presale.stockReserved === false) return presale.stockReserved;
  return !presale.source || PDV_SOURCES.has(presale.source);
};
