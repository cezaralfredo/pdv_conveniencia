import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  getProducts, getCustomers, getCurrentRegister, getCompanySettings, getCurrentUser,
  submitCheckout, buildPaymentCashFlowEntries, computeCardFee,
  Product, Customer, SaleItem, Sale, CashRegister, CompanySettings, CheckoutStockChange,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatCurrency, parseCurrency, generateId } from '@/lib/utils';
import { calculatePrice, applyUnitPriceRules } from '@/lib/pricing';
import { resolveWeightedSale, roundCurrency, formatWeightLabel } from '@/lib/weight';
import { printReceipt } from '@/lib/print';
import { getElectronAPI } from '@/lib/electronBridge';
import { toast } from 'sonner';
import { Printer, CheckCircle2, Trash2, ScanBarcode } from 'lucide-react';

// PDV 2 — terminal estilo fiscal clássico: fluxo orientado a código de
// barras/teclado (bipa → Enter → cai na lista), independente do PDV
// principal (`/pdv`). Não lida com pedidos/entrega/pré-finalização/troca —
// é venda de balcão direta, finalizada na hora ou abandonada (sem rascunho).
// O motor de preço (pricing.ts) e o checkout atômico (submitCheckout) são
// os MESMOS do PDV principal — só a interface/fluxo de captura é diferente.

type PaymentKey = 'Pix' | 'Dinheiro' | 'Débito' | 'Crédito' | 'Crédito Parcelado' | 'Pagar Depois';
const isCardMethod = (m: string) => m === 'Débito' || m === 'Crédito' || m === 'Crédito Parcelado';

export default function POS2() {
  const [products, setProducts] = useState<Product[]>(() => getProducts());
  const [customers, setCustomers] = useState<Customer[]>(() => getCustomers());
  const [currentRegister, setCurrentRegister] = useState<CashRegister | null>(() => getCurrentRegister());
  const [companySettings, setCompanySettings] = useState<CompanySettings>(() => getCompanySettings());

  const [cart, setCart] = useState<SaleItem[]>([]);
  const [codeInput, setCodeInput] = useState('');
  const [qtyInput, setQtyInput] = useState('1');
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [lastAdded, setLastAdded] = useState<{ label: string; code: string; qtyLabel: string; unitPrice: number; totalPrice: number } | null>(null);

  const [weightPromptProduct, setWeightPromptProduct] = useState<Product | null>(null);
  const [weightGramsInput, setWeightGramsInput] = useState('');

  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentKey>('Dinheiro');
  const [paymentMethod2, setPaymentMethod2] = useState<PaymentKey>('Pix');
  const [amountReceived, setAmountReceived] = useState('');
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [splitAmount1, setSplitAmount1] = useState('');
  const [splitAmount2, setSplitAmount2] = useState('');
  const [useCredit, setUseCredit] = useState(false);
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [isCheckoutProcessing, setIsCheckoutProcessing] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);

  const codeInputRef = useRef<HTMLInputElement>(null);
  const currentUser = getCurrentUser();

  useDataSync(['productsUpdated', 'customersUpdated', 'registersUpdated', 'settingsUpdated'], () => {
    setProducts(getProducts());
    setCustomers(getCustomers());
    setCurrentRegister(getCurrentRegister());
    setCompanySettings(getCompanySettings());
  });

  useEffect(() => {
    if (!isPaymentOpen && !isCompleted) codeInputRef.current?.focus();
  }, [isPaymentOpen, isCompleted, cart.length]);

  // ─────────────────────────────────────────────
  // Totais
  // ─────────────────────────────────────────────
  const baseTotal = useMemo(
    () => roundCurrency(cart.reduce((s, it) => s + it.price * it.quantity, 0)),
    [cart],
  );

  const selectedCustomer = useMemo(
    () => customers.find(c => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId],
  );

  const cardFee = useMemo(() => {
    if (isSplitPayment) {
      return roundCurrency(
        computeCardFee(parseCurrency(splitAmount1), paymentMethod, companySettings) +
        computeCardFee(parseCurrency(splitAmount2), paymentMethod2, companySettings)
      );
    }
    return computeCardFee(baseTotal, paymentMethod, companySettings);
  }, [isSplitPayment, splitAmount1, splitAmount2, paymentMethod, paymentMethod2, baseTotal, companySettings]);

  const usedCreditAmount = useMemo(() => {
    if (!useCredit || !selectedCustomer || isSplitPayment) return 0;
    return roundCurrency(Math.min(selectedCustomer.credit || 0, baseTotal + cardFee));
  }, [useCredit, selectedCustomer, isSplitPayment, baseTotal, cardFee]);

  const total = useMemo(
    () => roundCurrency(Math.max(0, baseTotal + cardFee - usedCreditAmount)),
    [baseTotal, cardFee, usedCreditAmount],
  );

  const amountReceivedNum = parseCurrency(amountReceived);
  const troco = paymentMethod === 'Dinheiro' && !isSplitPayment
    ? roundCurrency(Math.max(0, amountReceivedNum - total))
    : 0;

  // ─────────────────────────────────────────────
  // Adicionar item ao carrinho (bipar código + Enter)
  // ─────────────────────────────────────────────
  const addProductToCart = (product: Product, qty: number) => {
    // Compara i.isKit contra o próprio produto — antes excluía QUALQUER
    // linha de kit da soma/merge (mesmo quando o produto escaneado É um
    // kit), então a quantidade já no carrinho nunca era contabilizada e
    // cada nova leitura do mesmo kit criava uma linha nova em vez de somar.
    const isKitProduct = !!product.isKit;
    const existingQty = cart
      .filter(i => i.productId === product.id && !i.isBox && i.isKit === isKitProduct && !i.isWeighted)
      .reduce((s, i) => s + i.quantity, 0);

    if (existingQty + qty > product.stock) {
      setErrorMsg(`Estoque insuficiente: ${product.name} (${product.stock} disponível)`);
      return;
    }

    const { price } = calculatePrice({ product, quantity: existingQty + qty });

    let nextCart = [...cart];
    const idx = nextCart.findIndex(i => i.productId === product.id && i.price === price && !i.isBox && i.isKit === isKitProduct && !i.isWeighted);
    if (idx >= 0) {
      nextCart[idx] = { ...nextCart[idx], quantity: roundCurrency(nextCart[idx].quantity + qty) };
    } else {
      nextCart.push({
        id: generateId(),
        productId: product.id,
        code: product.code,
        name: product.name,
        quantity: qty,
        price,
        imageUrl: product.imageUrl,
        unit: product.unit,
        boxQuantity: product.boxQuantity,
        isWholesale: false,
        isAtacarejo: false,
        isKit: !!product.isKit,
      });
    }
    nextCart = applyUnitPriceRules(nextCart, product);
    setCart(nextCart);
    setLastAdded({
      label: product.name.toUpperCase(),
      code: product.barcode || String(product.code ?? ''),
      qtyLabel: `${qty}`,
      unitPrice: price,
      totalPrice: roundCurrency(price * qty),
    });
    setErrorMsg('');
  };

  const handleCodeSubmit = () => {
    const code = codeInput.trim();
    if (!code) return;

    const product = products.find(p => p.barcode === code || String(p.code ?? '') === code);
    if (!product) {
      setErrorMsg(`Produto não encontrado: ${code}`);
      setCodeInput('');
      return;
    }

    if (product.isWeighted) {
      setWeightPromptProduct(product);
      setCodeInput('');
      return;
    }

    const qty = Math.max(0.001, parseFloat(qtyInput.replace(',', '.')) || 1);
    addProductToCart(product, roundCurrency(qty));
    setCodeInput('');
    setQtyInput('1');
  };

  const confirmWeightedAdd = () => {
    if (!weightPromptProduct) return;
    try {
      const result = resolveWeightedSale({
        mode: 'grams',
        gramsInput: weightGramsInput,
        pricePerKg: weightPromptProduct.pricePerKg || weightPromptProduct.sellPrice || 0,
        availableStockKg: weightPromptProduct.stock,
      });
      const item: SaleItem = {
        id: generateId(),
        productId: weightPromptProduct.id,
        code: weightPromptProduct.code,
        name: weightPromptProduct.name,
        quantity: result.quantityKg,
        price: result.unitPricePerKg,
        isWeighted: true,
        weightGrams: result.weightGrams,
        weightIncrementGrams: result.incrementGrams,
        unit: 'kg',
        imageUrl: weightPromptProduct.imageUrl,
      };
      setCart(prev => [...prev, item]);
      setLastAdded({
        label: weightPromptProduct.name.toUpperCase(),
        code: weightPromptProduct.barcode || String(weightPromptProduct.code ?? ''),
        qtyLabel: formatWeightLabel(result.weightGrams),
        unitPrice: result.unitPricePerKg,
        totalPrice: result.totalPrice,
      });
      setErrorMsg('');
      setWeightPromptProduct(null);
      setWeightGramsInput('');
    } catch (e: any) {
      setErrorMsg(e?.message || 'Peso inválido.');
    }
  };

  const removeSelectedRow = () => {
    if (selectedRowIndex == null) return;
    setCart(prev => prev.filter((_, i) => i !== selectedRowIndex));
    setSelectedRowIndex(null);
  };

  const adjustSelectedQty = (delta: number) => {
    if (selectedRowIndex == null) return;
    const item = cart[selectedRowIndex];
    if (!item || item.isWeighted) return;
    const newQty = roundCurrency(item.quantity + delta);
    if (newQty <= 0) {
      setCart(prev => prev.filter((_, i) => i !== selectedRowIndex));
      setSelectedRowIndex(null);
    } else {
      setCart(prev => prev.map((it, i) => (i === selectedRowIndex ? { ...it, quantity: newQty } : it)));
    }
  };

  // ─────────────────────────────────────────────
  // Atalhos de teclado
  // ─────────────────────────────────────────────
  const keyboardHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyboardHandlerRef.current = (e: KeyboardEvent) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const inInput = tag === 'input' || tag === 'textarea';

    if (e.key === 'F8') {
      e.preventDefault();
      if (cart.length > 0 && !isPaymentOpen && !isCompleted) setIsPaymentOpen(true);
      return;
    }
    if (e.key === 'Escape') {
      if (isPaymentOpen) { setIsPaymentOpen(false); return; }
      if (weightPromptProduct) { setWeightPromptProduct(null); setWeightGramsInput(''); return; }
      return;
    }
    if (inInput) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSelectedRow();
      return;
    }
    if (e.key === '+' || e.key === '=') { adjustSelectedQty(1); return; }
    if (e.key === '-') { adjustSelectedQty(-1); return; }
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => keyboardHandlerRef.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // ─────────────────────────────────────────────
  // Pagamento
  // ─────────────────────────────────────────────
  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return [];
    return customers.filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q)).slice(0, 8);
  }, [customers, customerSearch]);

  const computeBreakdown = (): { error: string | null } => {
    const toPayCents = Math.round(total * 100);

    if (paymentMethod === 'Pagar Depois' && !selectedCustomerId) {
      return { error: 'Selecione um cliente para vender fiado.' };
    }
    if (useCredit && !selectedCustomerId) {
      return { error: 'Selecione um cliente para usar crédito.' };
    }

    if (isSplitPayment) {
      const amt1Cents = Math.round(parseCurrency(splitAmount1) * 100);
      const amt2Cents = Math.round(parseCurrency(splitAmount2) * 100);
      if (amt1Cents <= 0) return { error: 'Informe um valor válido para a 1ª forma de pagamento.' };
      const enteredCents = amt1Cents + amt2Cents;
      if (enteredCents < toPayCents) {
        return { error: `Os valores informados não somam o total (${formatCurrency(total)}). Faltam ${formatCurrency((toPayCents - enteredCents) / 100)}.` };
      }
      const cashCents = paymentMethod === 'Dinheiro' ? amt1Cents : (paymentMethod2 === 'Dinheiro' ? amt2Cents : 0);
      if (enteredCents - toPayCents > cashCents) {
        return { error: 'O excedente não está coberto pela parte em Dinheiro para dar troco.' };
      }
      return { error: null };
    }

    if (paymentMethod === 'Dinheiro') {
      if (Math.round(amountReceivedNum * 100) < toPayCents) {
        return { error: 'Valor recebido é menor que o total da venda!' };
      }
    }
    return { error: null };
  };

  const handleFinalize = async () => {
    if (isCheckoutProcessing) return;
    const { error } = computeBreakdown();
    if (error) { toast.error(error); return; }
    if (!currentRegister && paymentMethod !== 'Pagar Depois') {
      toast.error('O caixa está fechado! Abra o caixa antes de finalizar.');
      return;
    }

    setIsCheckoutProcessing(true);
    try {
      // Estoque — expande kits, mesma convenção do PDV principal
      const stockMap: Record<string, number> = {};
      cart.forEach(item => {
        const product = products.find(p => p.id === item.productId);
        if (product?.isKit && product.kitItems && product.kitItems.length > 0) {
          product.kitItems.forEach(ki => {
            stockMap[ki.productId] = (stockMap[ki.productId] || 0) + ki.quantity * item.quantity;
          });
        } else {
          stockMap[item.productId] = (stockMap[item.productId] || 0) + item.quantity;
        }
      });
      const stockChangesArray: CheckoutStockChange[] = Object.entries(stockMap)
        .filter(([, delta]) => delta > 0)
        .map(([productId, delta]) => ({ productId, delta }));

      const effectivePaymentMethod = isSplitPayment ? `${paymentMethod} + ${paymentMethod2}` : paymentMethod;

      // Split: troco sai da perna em Dinheiro antes de gravar (mesma
      // convenção do PDV principal) — splitAmount1/2 gravados já líquidos.
      let netSplit1: number | undefined;
      let netSplit2: number | undefined;
      if (isSplitPayment) {
        const amt1 = parseCurrency(splitAmount1);
        const amt2 = parseCurrency(splitAmount2);
        const enteredCents = Math.round((amt1 + amt2) * 100);
        const toPayCents = Math.round(total * 100);
        const changeCents = Math.max(0, enteredCents - toPayCents);
        netSplit1 = amt1;
        netSplit2 = amt2;
        if (changeCents > 0) {
          if (paymentMethod === 'Dinheiro') netSplit1 = roundCurrency(amt1 - changeCents / 100);
          else if (paymentMethod2 === 'Dinheiro') netSplit2 = roundCurrency(amt2 - changeCents / 100);
        }
      }

      const newSale: Sale = {
        id: generateId(),
        date: new Date().toISOString(),
        items: cart,
        total,
        paymentMethod: effectivePaymentMethod as any,
        cardFee: cardFee > 0 ? cardFee : undefined,
        usedCredit: usedCreditAmount > 0 ? usedCreditAmount : undefined,
        registerId: currentRegister?.id,
        source: 'pos',
        ...(selectedCustomerId ? { customerId: selectedCustomerId, customerName: selectedCustomer?.name } : {}),
        ...(isSplitPayment ? { splitAmount1: netSplit1, splitAmount2: netSplit2 } : {}),
      } as any;

      const cashFlowEntries = currentRegister && paymentMethod !== 'Pagar Depois'
        ? buildPaymentCashFlowEntries({
            paymentMethod: effectivePaymentMethod,
            total,
            cardFee,
            splitAmount1: isSplitPayment ? netSplit1 : null,
            splitAmount2: isSplitPayment ? netSplit2 : null,
            registerId: currentRegister.id,
            companySettings,
          })
        : [];

      const result = await submitCheckout(newSale, stockChangesArray, cashFlowEntries);
      if (!result.ok) {
        toast.error(result.error || 'Erro ao finalizar venda.');
        return;
      }

      setProducts(getProducts());
      setCompletedSale({ ...newSale, total: result.total ?? total });
      setIsCompleted(true);
      setIsPaymentOpen(false);
    } finally {
      setIsCheckoutProcessing(false);
    }
  };

  const resetTerminal = () => {
    setCart([]);
    setCodeInput('');
    setQtyInput('1');
    setErrorMsg('');
    setSelectedRowIndex(null);
    setLastAdded(null);
    setPaymentMethod('Dinheiro');
    setPaymentMethod2('Pix');
    setAmountReceived('');
    setIsSplitPayment(false);
    setSplitAmount1('');
    setSplitAmount2('');
    setUseCredit(false);
    setShowCustomerPicker(false);
    setCustomerSearch('');
    setSelectedCustomerId('');
    setIsCompleted(false);
    setCompletedSale(null);
  };

  // ─────────────────────────────────────────────
  // Tela de confirmação (venda concluída)
  // ─────────────────────────────────────────────
  if (isCompleted && completedSale) {
    return (
      <>
        <div className="flex flex-col items-center justify-center h-[80vh] space-y-6 animate-in zoom-in duration-300">
          <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center">
            <CheckCircle2 className="w-12 h-12 text-green-600" />
          </div>
          <h2 className="text-3xl font-bold text-gray-800">Venda Finalizada!</h2>
          <p className="text-2xl font-bold text-mr-red">{formatCurrency(completedSale.total)}</p>
          <div className="flex flex-col gap-3 w-full max-w-md">
            <Button onClick={() => printReceipt('printable-receipt')} variant="outline" className="h-14 text-base rounded-xl">
              <Printer className="w-5 h-5 mr-2" /> Imprimir
            </Button>
            <Button onClick={resetTerminal} className="h-14 text-lg rounded-xl bg-mr-red hover:bg-mr-red-dark text-white">
              Nova Venda
            </Button>
          </div>
        </div>

        <div id="printable-receipt" className="hidden print:block p-1 bg-white text-black font-sans text-[12px] w-full mx-auto leading-[1.3]">
          <div className="text-center mb-1 text-[10px] font-bold uppercase border-b border-black pb-1">
            <p>Documento Auxiliar de Venda (DAV)</p>
            <p>Nao e Documento Fiscal</p>
          </div>
          <div className="text-center mb-1">
            <h1 className="font-bold text-[16px] uppercase">{companySettings?.name || 'GELADAO SUL'}</h1>
            {companySettings?.address && <p className="uppercase text-[12px] font-bold">{companySettings.address}</p>}
          </div>
          <div className="border-t border-dashed border-black my-1 pt-1 text-[11px] font-bold">
            <p>No: {String(Date.now()).slice(-8).padStart(8, '0')}</p>
            <p>Data: {new Date(completedSale.date).toLocaleDateString('pt-BR')} {new Date(completedSale.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
            <p>Pag: {completedSale.paymentMethod}</p>
            {completedSale.customerName && <p className="truncate">Cli: {completedSale.customerName.toUpperCase()}</p>}
          </div>
          <div className="border-t border-black mt-1 pt-1">
            <div className="flex font-bold text-[11px] border-b border-black pb-1">
              <span className="w-[15%]">CÓD</span>
              <span className="w-[45%]">DESCRIÇÃO</span>
              <span className="w-[15%] text-center">QT</span>
              <span className="w-[25%] text-right">TOTAL</span>
            </div>
          </div>
          <div className="w-full py-1">
            {completedSale.items.map((item, idx) => (
              <div key={idx} className="flex items-start py-1 border-b border-dashed border-black text-[11px] font-bold">
                <span className="w-[15%] break-all pr-1">{item.code ?? '---'}</span>
                <span className="w-[45%] uppercase break-words pr-1">{item.name}</span>
                <span className="w-[15%] text-center">{item.isWeighted ? formatWeightLabel(item.weightGrams) : item.quantity}</span>
                <span className="w-[25%] text-right font-black">{(item.price * item.quantity).toFixed(2)}</span>
              </div>
            ))}
          </div>
          <div className="border-t border-black pt-1 mt-1">
            {(completedSale.cardFee || 0) > 0 && (
              <div className="flex justify-between text-[11px] font-bold">
                <span>TAXA {String(completedSale.paymentMethod).toUpperCase()}:</span>
                <span>+{formatCurrency(completedSale.cardFee!)}</span>
              </div>
            )}
            <div className="flex justify-between font-black text-[14px] mt-1">
              <span>TOTAL GERAL:</span>
              <span>{formatCurrency(completedSale.total)}</span>
            </div>
            {troco > 0 && (
              <div className="flex justify-between font-black text-[12px] mt-1">
                <span>TROCO:</span>
                <span>{formatCurrency(troco)}</span>
              </div>
            )}
          </div>
          <div className="flex justify-center mt-3">
            <div style={{ transform: 'rotate(-22deg)', border: '3px solid black', borderRadius: '4px', padding: '2px 10px', display: 'inline-block', opacity: 0.75 }}>
              <div style={{ fontSize: '26px', fontWeight: '900', letterSpacing: '6px', lineHeight: 1.1 }}>PAGO</div>
            </div>
          </div>
          <div className="text-center mt-3 pt-2 border-t border-dashed border-black text-[12px] font-black">
            <p>Obrigado pela preferência!</p>
          </div>
        </div>
      </>
    );
  }

  // ─────────────────────────────────────────────
  // Tela principal — terminal
  // ─────────────────────────────────────────────
  return (
    <div className="flex flex-col h-[calc(100vh-2rem)] -m-4 md:-m-6 bg-slate-100">
      {/* Header estilo terminal fiscal */}
      <div className="bg-gradient-to-r from-blue-900 to-blue-800 text-white px-4 py-2 flex items-center justify-between text-xs font-bold shrink-0">
        <span className="truncate">{companySettings?.name || 'GELADÃO SUL'} — Suporte: {companySettings?.phone || '-'}</span>
        <span>PDV 2</span>
      </div>
      <div className="bg-white px-4 py-1.5 flex items-center justify-between text-xs text-gray-500 font-semibold border-b shrink-0">
        <span>Atendido por: {(currentUser?.username || currentUser?.name || 'OPERADOR').toUpperCase()}</span>
        <span className={currentRegister ? 'text-green-600' : 'text-red-500'}>{currentRegister ? 'Caixa aberto' : 'Caixa fechado'}</span>
      </div>

      {/* Banner do último item */}
      <div className="bg-blue-700 text-white px-6 py-4 shrink-0">
        <p className="text-2xl md:text-3xl font-black uppercase truncate">
          {lastAdded ? `${lastAdded.qtyLabel} X ${lastAdded.label}` : 'Bipe ou digite o código do produto'}
        </p>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border-b border-red-200 text-red-600 text-sm font-bold px-6 py-2 shrink-0">{errorMsg}</div>
      )}

      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Painel esquerdo */}
        <div className="w-full md:w-80 bg-white border-r p-4 space-y-4 shrink-0 overflow-y-auto">
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Código</label>
            <Input
              ref={codeInputRef}
              autoFocus
              value={codeInput}
              onChange={e => setCodeInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCodeSubmit(); } }}
              placeholder="Bipe ou digite..."
              className="h-11 text-lg font-bold"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Quantidade</label>
            <Input
              value={qtyInput}
              onChange={e => setQtyInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCodeSubmit(); } }}
              inputMode="decimal"
              className="h-11 text-lg font-bold"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Preço Unit.</label>
              <div className="h-10 rounded-lg bg-gray-50 border flex items-center px-3 font-bold text-gray-700">
                {lastAdded ? formatCurrency(lastAdded.unitPrice) : '—'}
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Preço Total</label>
              <div className="h-10 rounded-lg bg-gray-50 border flex items-center px-3 font-bold text-gray-700">
                {lastAdded ? formatCurrency(lastAdded.totalPrice) : '—'}
              </div>
            </div>
          </div>

          {selectedRowIndex != null && cart[selectedRowIndex] && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <p className="text-xs font-bold text-amber-700 truncate">Selecionado: {cart[selectedRowIndex].name}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="flex-1" onClick={() => adjustSelectedQty(-1)}>-1</Button>
                <Button size="sm" variant="outline" className="flex-1" onClick={() => adjustSelectedQty(1)}>+1</Button>
                <Button size="sm" variant="outline" className="flex-1 text-red-600 border-red-200 hover:bg-red-50" onClick={removeSelectedRow}>
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Cupom fiscal */}
        <div className="flex-1 flex flex-col overflow-hidden bg-white">
          <div className="px-4 py-2 border-b bg-gray-50 flex items-center gap-2 shrink-0">
            <ScanBarcode className="w-4 h-4 text-gray-400" />
            <span className="text-xs font-black uppercase tracking-wide text-gray-500">Cupom Fiscal</span>
          </div>
          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-gray-100 text-gray-500 uppercase font-bold">
                <tr>
                  <th className="text-left px-3 py-2">Item</th>
                  <th className="text-left px-3 py-2">Código</th>
                  <th className="text-left px-3 py-2">Descrição</th>
                  <th className="text-center px-3 py-2">Qtd</th>
                  <th className="text-right px-3 py-2">Vl.Unit</th>
                  <th className="text-right px-3 py-2">Vl.Item</th>
                </tr>
              </thead>
              <tbody>
                {cart.length === 0 ? (
                  <tr><td colSpan={6} className="text-center text-gray-400 py-10">Nenhum item ainda</td></tr>
                ) : cart.map((item, idx) => (
                  <tr
                    key={item.id || idx}
                    onClick={() => setSelectedRowIndex(idx === selectedRowIndex ? null : idx)}
                    className={`border-b cursor-pointer ${idx === selectedRowIndex ? 'bg-amber-50' : 'hover:bg-gray-50'}`}
                  >
                    <td className="px-3 py-2 font-bold text-gray-400">{String(idx + 1).padStart(3, '0')}</td>
                    <td className="px-3 py-2 font-mono">{item.code ?? '---'}</td>
                    <td className="px-3 py-2 font-bold uppercase">{item.name}</td>
                    <td className="px-3 py-2 text-center">{item.isWeighted ? formatWeightLabel(item.weightGrams) : item.quantity}</td>
                    <td className="px-3 py-2 text-right">{item.price.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-black">{(item.price * item.quantity).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Rodapé */}
      <div className="bg-white border-t px-4 py-3 flex items-center justify-between gap-4 shrink-0">
        <Button
          className="h-14 px-8 text-lg font-black rounded-xl bg-blue-800 hover:bg-blue-900 text-white"
          disabled={cart.length === 0}
          onClick={() => setIsPaymentOpen(true)}
        >
          Venda <span className="ml-2 text-[10px] bg-white/20 px-1.5 py-0.5 rounded">F8</span>
        </Button>
        <div className="text-right">
          <p className="text-xs font-bold text-gray-400 uppercase">Subtotal</p>
          <p className="text-3xl font-black text-gray-900">{formatCurrency(baseTotal)}</p>
        </div>
      </div>

      {/* Prompt de peso */}
      {weightPromptProduct && (
        <div className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
            <h3 className="text-lg font-black text-gray-900">{weightPromptProduct.name}</h3>
            <p className="text-sm text-gray-500">Produto pesável — informe o peso em gramas.</p>
            <Input
              autoFocus
              value={weightGramsInput}
              onChange={e => setWeightGramsInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); confirmWeightedAdd(); } }}
              inputMode="numeric"
              placeholder="Gramas"
              className="h-12 text-lg font-bold"
            />
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1 h-11" onClick={() => { setWeightPromptProduct(null); setWeightGramsInput(''); }}>Cancelar</Button>
              <Button className="flex-1 h-11 bg-blue-800 hover:bg-blue-900 text-white" onClick={confirmWeightedAdd}>Confirmar</Button>
            </div>
          </div>
        </div>
      )}

      {/* Painel de pagamento */}
      {isPaymentOpen && (
        <div className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4" onClick={e => { if (e.target === e.currentTarget) setIsPaymentOpen(false); }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="text-center">
              <p className="text-3xl font-black text-gray-900">{formatCurrency(total)}</p>
              {usedCreditAmount > 0 && (
                <p className="text-xs text-green-600 font-bold mt-1">Crédito aplicado: -{formatCurrency(usedCreditAmount)}</p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['Pix', 'Dinheiro', 'Débito', 'Crédito', 'Crédito Parcelado', 'Pagar Depois'] as PaymentKey[]).map(m => (
                <button
                  key={m}
                  onClick={() => { setPaymentMethod(m); setShowCustomerPicker(m === 'Pagar Depois' || useCredit); }}
                  className={`h-11 rounded-xl text-xs font-bold border-2 transition-all ${paymentMethod === m ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-gray-200 text-gray-500 hover:border-gray-300'}`}
                >
                  {m === 'Pagar Depois' ? 'Fiado' : m}
                </button>
              ))}
            </div>

            {paymentMethod === 'Dinheiro' && !isSplitPayment && (
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Valor Recebido</label>
                <Input
                  autoFocus
                  value={amountReceived}
                  onChange={e => setAmountReceived(e.target.value)}
                  inputMode="numeric"
                  placeholder="0,00"
                  className="h-12 text-lg font-bold"
                />
                {troco > 0 && (
                  <div className="mt-2 flex items-center justify-between px-3 py-2 bg-green-50 border border-green-100 rounded-lg">
                    <span className="text-sm font-bold text-green-600">Troco</span>
                    <span className="text-lg font-black text-green-600">{formatCurrency(troco)}</span>
                  </div>
                )}
              </div>
            )}

            {!isSplitPayment && paymentMethod !== 'Pagar Depois' && (
              <button
                onClick={() => setIsSplitPayment(true)}
                className="text-xs font-bold text-blue-700 hover:underline"
              >
                + Dividir pagamento em 2 formas
              </button>
            )}

            {isSplitPayment && (
              <div className="space-y-3 border-t pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-500 uppercase">Pagamento dividido</span>
                  <button onClick={() => { setIsSplitPayment(false); setSplitAmount1(''); setSplitAmount2(''); }} className="text-xs text-red-500 font-bold">Remover</button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value as PaymentKey)} className="h-10 rounded-lg border border-gray-200 text-sm px-2">
                    {(['Pix', 'Dinheiro', 'Débito', 'Crédito', 'Crédito Parcelado'] as PaymentKey[]).map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <Input value={splitAmount1} onChange={e => setSplitAmount1(e.target.value)} inputMode="numeric" placeholder="0,00" className="h-10" />
                  <select value={paymentMethod2} onChange={e => setPaymentMethod2(e.target.value as PaymentKey)} className="h-10 rounded-lg border border-gray-200 text-sm px-2">
                    {(['Pix', 'Dinheiro', 'Débito', 'Crédito', 'Crédito Parcelado'] as PaymentKey[]).map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <Input value={splitAmount2} onChange={e => setSplitAmount2(e.target.value)} inputMode="numeric" placeholder="0,00" className="h-10" />
                </div>
              </div>
            )}

            {!isSplitPayment && paymentMethod !== 'Pagar Depois' && (
              <label className="flex items-center gap-2 text-xs font-bold text-gray-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useCredit}
                  onChange={e => { setUseCredit(e.target.checked); setShowCustomerPicker(e.target.checked); }}
                  className="h-4 w-4 rounded accent-mr-red"
                />
                Usar crédito do cliente
              </label>
            )}

            {(showCustomerPicker || paymentMethod === 'Pagar Depois' || useCredit) && (
              <div className="border-t pt-3 space-y-2">
                <label className="block text-xs font-bold text-gray-500 uppercase">Cliente</label>
                {selectedCustomer ? (
                  <div className="flex items-center justify-between bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
                    <div>
                      <p className="text-sm font-bold text-gray-900">{selectedCustomer.name}</p>
                      {useCredit && <p className="text-[11px] text-green-600 font-bold">Crédito disponível: {formatCurrency(selectedCustomer.credit || 0)}</p>}
                    </div>
                    <button onClick={() => { setSelectedCustomerId(''); setCustomerSearch(''); }} className="text-xs text-red-500 font-bold">Trocar</button>
                  </div>
                ) : (
                  <div className="relative">
                    <Input
                      value={customerSearch}
                      onChange={e => setCustomerSearch(e.target.value)}
                      placeholder="Nome ou telefone..."
                      className="h-10"
                    />
                    {filteredCustomers.length > 0 && (
                      <div className="absolute z-10 top-full left-0 right-0 bg-white border rounded-lg shadow-lg mt-1 max-h-40 overflow-y-auto">
                        {filteredCustomers.map(c => (
                          <button
                            key={c.id}
                            onClick={() => { setSelectedCustomerId(c.id); setCustomerSearch(''); }}
                            className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b last:border-b-0"
                          >
                            <span className="font-bold">{c.name}</span> <span className="text-gray-400">{c.phone}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {!currentRegister && paymentMethod !== 'Pagar Depois' && (
              <p className="text-center text-xs text-red-500 font-semibold">Abra o caixa antes de finalizar</p>
            )}

            <Button
              className="w-full h-13 rounded-xl font-black text-base text-white bg-blue-800 hover:bg-blue-900"
              disabled={isCheckoutProcessing || (!currentRegister && paymentMethod !== 'Pagar Depois')}
              onClick={handleFinalize}
            >
              {isCheckoutProcessing ? 'Processando…' : 'Confirmar Venda'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
