import React, { useState, useEffect, useMemo } from 'react';
import {
  getCompanySettings,
  saveCompanySettings,
  CompanySettings,
  getSales,
  getCurrentRegister,
  Sale,
  CashRegister,
  parseCardFeesConfig,
  DEFAULT_TON_CARD_FEES_CONFIG,
  CardBrandId,
  getSaleCardFeeInfo,
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CreditCard, Save, CheckCircle2, RefreshCcw, Wallet } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { toast } from 'sonner';

export default function CardFees() {
  const [settings, setSettings] = useState<CompanySettings>(getCompanySettings());
  const [sales, setSales] = useState<Sale[]>(getSales());
  const [currentRegister, setCurrentRegister] = useState<CashRegister | null>(getCurrentRegister());
  const [isDirty, setIsDirty] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [selectedBrandTab, setSelectedBrandTab] = useState<CardBrandId>('visa_master');

  useEffect(() => {
    setSettings(getCompanySettings());
    setSales(getSales());
    setCurrentRegister(getCurrentRegister());
  }, []);

  const syncEvents = useMemo(() => ['settingsUpdated', 'salesUpdated', 'registersUpdated'], []);
  useDataSync(syncEvents, () => {
    if (!isDirty) setSettings(getCompanySettings());
    setSales(getSales());
    setCurrentRegister(getCurrentRegister());
  });

  const cardFeesCfg = useMemo(() => parseCardFeesConfig(settings), [settings]);

  const updateTonBrandRate = (brand: CardBrandId, field: 'debito' | 'creditoVista' | string, value: number) => {
    setIsDirty(true);
    setSettings(prev => {
      const currentCfg = parseCardFeesConfig(prev);
      const targetBrand = { ...currentCfg.brands[brand], parcelado: { ...currentCfg.brands[brand].parcelado } };
      if (field === 'debito') targetBrand.debito = value;
      else if (field === 'creditoVista') targetBrand.creditoVista = value;
      else targetBrand.parcelado[field] = value;

      const nextCfg = {
        ...currentCfg,
        brands: {
          ...currentCfg.brands,
          [brand]: targetBrand,
        },
      };
      const nextSettings: CompanySettings = {
        ...prev,
        cardFeesConfig: JSON.stringify(nextCfg),
      };
      if (brand === 'visa_master') {
        if (field === 'debito') {
          nextSettings.debitoFeeType = 'percent';
          nextSettings.debitoFeeValue = value;
        } else if (field === 'creditoVista') {
          nextSettings.creditoFeeType = 'percent';
          nextSettings.creditoFeeValue = value;
        } else if (field === '2') {
          nextSettings.parceladoFeeType = 'percent';
          nextSettings.parceladoFeeValue = value;
        }
      }
      return nextSettings;
    });
  };

  const restoreOfficialTonRates = () => {
    setIsDirty(true);
    setSettings(prev => ({
      ...prev,
      debitoFeeType: 'percent',
      debitoFeeValue: DEFAULT_TON_CARD_FEES_CONFIG.brands.visa_master.debito,
      creditoFeeType: 'percent',
      creditoFeeValue: DEFAULT_TON_CARD_FEES_CONFIG.brands.visa_master.creditoVista,
      parceladoFeeType: 'percent',
      parceladoFeeValue: DEFAULT_TON_CARD_FEES_CONFIG.brands.visa_master.parcelado['2'],
      cardFeesConfig: JSON.stringify({
        ...DEFAULT_TON_CARD_FEES_CONFIG,
        passCardFeeToCustomer: Boolean(prev.passCardFeeToCustomer),
      }),
    }));
    toast.success('Tabela Ton (R$ 6 mil a R$ 10 mil - Recebe na hora) aplicada! Clique em Salvar para confirmar.');
  };

  // Resumo de vendas em cartão do caixa aberto atual (inclui cálculo interno quando não repassa ao cliente)
  const registerFeeSummary = useMemo(() => {
    if (!currentRegister) {
      return {
        totalMachineFees: 0,
        totalGrossCard: 0,
        totalNetFromMachine: 0,
        debitoFees: 0,
        debitoNet: 0,
        creditoFees: 0,
        creditoNet: 0,
        parceladoFees: 0,
        parceladoNet: 0,
        cardSalesCount: 0,
      };
    }
    const regSales = sales.filter(s => {
      if ((s as any).status === 'cancelled') return false;
      if ((s as any).registerId) return (s as any).registerId === currentRegister.id;
      return new Date(s.date).getTime() >= new Date(currentRegister.openedAt).getTime();
    });

    let totalMachineFees = 0;
    let totalGrossCard = 0;
    let totalNetFromMachine = 0;
    let debitoFees = 0;
    let debitoNet = 0;
    let creditoFees = 0;
    let creditoNet = 0;
    let parceladoFees = 0;
    let parceladoNet = 0;
    let cardSalesCount = 0;

    regSales.forEach(s => {
      const info = getSaleCardFeeInfo(s, settings);
      if (!info.hasCard) return;
      cardSalesCount++;
      totalMachineFees += info.machineFee;
      totalGrossCard += info.cardGrossAmount;
      totalNetFromMachine += info.netFromMachine;

      const primary = info.cardMethods[0];
      if (primary === 'Débito') {
        debitoFees += info.machineFee;
        debitoNet += info.netFromMachine;
      } else if (primary === 'Crédito' || primary === 'Cartão') {
        creditoFees += info.machineFee;
        creditoNet += info.netFromMachine;
      } else if (primary === 'Crédito Parcelado') {
        parceladoFees += info.machineFee;
        parceladoNet += info.netFromMachine;
      }
    });

    const round = (v: number) => Math.round(v * 100) / 100;
    return {
      totalMachineFees: round(totalMachineFees),
      totalGrossCard: round(totalGrossCard),
      totalNetFromMachine: round(totalNetFromMachine),
      debitoFees: round(debitoFees),
      debitoNet: round(debitoNet),
      creditoFees: round(creditoFees),
      creditoNet: round(creditoNet),
      parceladoFees: round(parceladoFees),
      parceladoNet: round(parceladoNet),
      cardSalesCount,
    };
  }, [sales, currentRegister, settings]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveCompanySettings(settings);
    setIsDirty(false);
    setIsSaved(true);
    toast.success('Configurações de taxas da Ton salvas com sucesso!');
    setTimeout(() => setIsSaved(false), 3000);
  };

  const activeBrand = cardFeesCfg.brands[selectedBrandTab];

  return (
    <div className="space-y-6 animate-in fade-in duration-500 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-2xl sm:text-3xl font-black text-gray-900 tracking-tight">Taxas de Cartão — Ton</h2>
            <span className="px-2.5 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
              Plano 6.000 a 10.000 · Recebe na hora
            </span>
          </div>
          <p className="text-gray-500 mt-1 text-sm">
            Configure se deseja repassar a taxa ao cliente e acompanhe o valor líquido real que você recebe da maquininha.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={restoreOfficialTonRates}
          className="rounded-xl border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-bold text-xs shrink-0"
        >
          <RefreshCcw className="w-4 h-4 mr-1.5" />
          Restaurar Tabela Oficial Ton (6k–10k)
        </Button>
      </div>

      {/* Resumo de recebimento da máquina no caixa aberto */}
      {currentRegister && (
        <Card className="border border-emerald-200 shadow-sm rounded-3xl overflow-hidden bg-gradient-to-r from-emerald-950 via-zinc-900 to-zinc-900 text-white">
          <CardContent className="p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center">
                  <Wallet className="w-4 h-4 text-emerald-400" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-emerald-400">
                    Resumo da Maquininha no Caixa Aberto
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    {registerFeeSummary.cardSalesCount} venda{registerFeeSummary.cardSalesCount !== 1 ? 's' : ''} no cartão neste turno
                  </p>
                </div>
              </div>
              <span className={`px-2.5 py-1 rounded-full text-[11px] font-black uppercase ${
                settings.passCardFeeToCustomer
                  ? 'bg-amber-400/20 text-amber-300 border border-amber-400/30'
                  : 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/30'
              }`}>
                {settings.passCardFeeToCustomer ? 'Repassando taxa ao cliente' : 'Taxa absorvida (Cálculo interno ativo)'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Passado na Máquina (Bruto)</p>
                <p className="text-xl sm:text-2xl font-black text-white mt-1 tabular-nums">
                  {formatCurrency(registerFeeSummary.totalGrossCard)}
                </p>
              </div>
              <div className="bg-red-500/10 border border-red-400/20 rounded-2xl p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-red-300">Taxa Descontada (Ton)</p>
                <p className="text-xl sm:text-2xl font-black text-red-400 mt-1 tabular-nums">
                  − {formatCurrency(registerFeeSummary.totalMachineFees)}
                </p>
              </div>
              <div className="bg-emerald-500/15 border-2 border-emerald-400/40 rounded-2xl p-4">
                <p className="text-[10px] font-black uppercase tracking-wider text-emerald-300">Você Recebe da Máquina (Líquido)</p>
                <p className="text-xl sm:text-2xl font-black text-emerald-400 mt-1 tabular-nums">
                  {formatCurrency(registerFeeSummary.totalNetFromMachine)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/10 text-xs">
              <div>
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Débito (Líquido)</span>
                <b className="text-white tabular-nums">{formatCurrency(registerFeeSummary.debitoNet)}</b>
                {registerFeeSummary.debitoFees > 0 && (
                  <span className="text-red-400 text-[10px] block">taxa −{formatCurrency(registerFeeSummary.debitoFees)}</span>
                )}
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Crédito 1x (Líquido)</span>
                <b className="text-white tabular-nums">{formatCurrency(registerFeeSummary.creditoNet)}</b>
                {registerFeeSummary.creditoFees > 0 && (
                  <span className="text-red-400 text-[10px] block">taxa −{formatCurrency(registerFeeSummary.creditoFees)}</span>
                )}
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Parcelado (Líquido)</span>
                <b className="text-white tabular-nums">{formatCurrency(registerFeeSummary.parceladoNet)}</b>
                {registerFeeSummary.parceladoFees > 0 && (
                  <span className="text-red-400 text-[10px] block">taxa −{formatCurrency(registerFeeSummary.parceladoFees)}</span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Opção de Repassar ou Não a Taxa para o Cliente */}
        <Card className="border-gray-100 shadow-sm rounded-3xl overflow-hidden">
          <CardHeader className="border-b border-gray-50 bg-gray-50/50 pb-4">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <CreditCard className="w-5 h-5 text-emerald-600" />
              Modo de Cobrança da Taxa no PDV
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <h4 className="text-base font-black text-gray-900">
                  Passar a taxa da maquininha para o cliente?
                </h4>
                <p className="text-xs sm:text-sm text-gray-600 leading-relaxed max-w-2xl">
                  {settings.passCardFeeToCustomer
                    ? 'ATIVADO: O sistema soma automaticamente a taxa ao valor cobrado do cliente no PDV.'
                    : 'DESATIVADO: O cliente paga o valor normal sem acréscimo. O sistema calcula e mostra internamente em toda venda o valor exato que você vai receber da máquina Ton.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setIsDirty(true);
                    setSettings(s => ({ ...s, passCardFeeToCustomer: false }));
                  }}
                  className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black transition-all border-2 ${
                    !settings.passCardFeeToCustomer
                      ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                  }`}
                >
                  Não repassar (Só interno)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsDirty(true);
                    setSettings(s => ({ ...s, passCardFeeToCustomer: true }));
                  }}
                  className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black transition-all border-2 ${
                    settings.passCardFeeToCustomer
                      ? 'border-amber-500 bg-amber-500 text-zinc-950 shadow-sm'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                  }`}
                >
                  Sim, repassar pro cliente
                </button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Tabela de Taxas Ton por Bandeira */}
        <Card className="border-gray-100 shadow-sm rounded-3xl overflow-hidden">
          <CardHeader className="border-b border-gray-50 bg-gray-50/50 pb-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  Tabela de Taxas Ton (Recebimento Na Hora)
                </CardTitle>
                <p className="text-xs text-gray-500 mt-0.5">
                  Selecione a bandeira para visualizar ou ajustar as taxas de Débito, Crédito à vista e Parcelado (2x a 21x).
                </p>
              </div>
              <div className="inline-flex p-1 rounded-xl bg-gray-200/70 border border-gray-200">
                {(['visa_master', 'elo_amex'] as const).map(brandKey => {
                  const active = selectedBrandTab === brandKey;
                  const bCfg = cardFeesCfg.brands[brandKey];
                  return (
                    <button
                      key={brandKey}
                      type="button"
                      onClick={() => setSelectedBrandTab(brandKey)}
                      className={`px-4 py-2 rounded-lg text-xs font-black transition-all ${
                        active
                          ? 'bg-white text-emerald-900 shadow-sm border border-emerald-200'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      {bCfg.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 space-y-6">
            {/* Débito e Crédito à Vista */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-blue-200 bg-blue-50/30 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="w-3 h-3 rounded-full bg-blue-500 inline-block" />
                    <h3 className="text-sm font-black text-gray-900">Débito — {activeBrand.label}</h3>
                  </div>
                  <span className="text-xs font-black text-blue-700 bg-blue-100 px-2.5 py-0.5 rounded-full">
                    {activeBrand.debito.toFixed(2).replace('.', ',')}%
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm font-bold">%</span>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={activeBrand.debito}
                    onChange={e => updateTonBrandRate(selectedBrandTab, 'debito', parseFloat(e.target.value) || 0)}
                    className="h-12 pl-9 rounded-xl bg-white font-bold text-base"
                  />
                </div>
                <div className="bg-white rounded-xl p-3 border border-blue-100 text-xs flex justify-between items-center">
                  <span className="text-gray-500">Em venda de <b>R$ 100,00</b>:</span>
                  <span>
                    Taxa <b className="text-red-600">-R$ {activeBrand.debito.toFixed(2).replace('.', ',')}</b> · Recebe <b className="text-emerald-700">R$ {(100 - activeBrand.debito).toFixed(2).replace('.', ',')}</b>
                  </span>
                </div>
              </div>

              <div className="border border-emerald-200 bg-emerald-50/30 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="w-3 h-3 rounded-full bg-emerald-500 inline-block" />
                    <h3 className="text-sm font-black text-gray-900">Crédito à Vista (1x) — {activeBrand.label}</h3>
                  </div>
                  <span className="text-xs font-black text-emerald-700 bg-emerald-100 px-2.5 py-0.5 rounded-full">
                    {activeBrand.creditoVista.toFixed(2).replace('.', ',')}%
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm font-bold">%</span>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={activeBrand.creditoVista}
                    onChange={e => updateTonBrandRate(selectedBrandTab, 'creditoVista', parseFloat(e.target.value) || 0)}
                    className="h-12 pl-9 rounded-xl bg-white font-bold text-base"
                  />
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100 text-xs flex justify-between items-center">
                  <span className="text-gray-500">Em venda de <b>R$ 100,00</b>:</span>
                  <span>
                    Taxa <b className="text-red-600">-R$ {activeBrand.creditoVista.toFixed(2).replace('.', ',')}</b> · Recebe <b className="text-emerald-700">R$ {(100 - activeBrand.creditoVista).toFixed(2).replace('.', ',')}</b>
                  </span>
                </div>
              </div>
            </div>

            {/* Crédito Parcelado 2x a 21x */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-gray-900">
                  Crédito Parcelado (2x a 21x) — {activeBrand.label}
                </h4>
                <span className="text-xs text-gray-500 font-medium">
                  Simulação ao lado considera uma venda de R$ 100,00
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                {Array.from({ length: 20 }, (_, i) => String(i + 2)).map(inst => {
                  const pct = Number(activeBrand.parcelado[inst] ?? 0);
                  const net100 = Math.max(0, 100 - pct);
                  return (
                    <div key={inst} className="rounded-2xl border border-gray-200 bg-gray-50/60 p-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-gray-900">Crédito {inst}x</span>
                        <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                          R$ {net100.toFixed(2).replace('.', ',')}
                        </span>
                      </div>
                      <div className="relative">
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={pct}
                          onChange={e => updateTonBrandRate(selectedBrandTab, inst, parseFloat(e.target.value) || 0)}
                          className="h-9 pr-7 text-xs font-bold bg-white rounded-xl"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs font-bold">%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-4 pt-4 border-t border-gray-100">
              {isSaved && (
                <span className="text-green-600 flex items-center gap-1.5 text-sm font-medium animate-in fade-in">
                  <CheckCircle2 className="w-4 h-4" /> Taxas salvas com sucesso!
                </span>
              )}
              <Button
                type="submit"
                className="h-12 px-8 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md shadow-emerald-600/20"
              >
                <Save className="w-4 h-4 mr-2" /> Salvar Taxas Ton
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}
