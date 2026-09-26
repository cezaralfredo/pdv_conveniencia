import React, { useState, useEffect, useMemo, useRef } from 'react';
import { CreditCard, Save, CheckCircle2, Loader2, TrendingDown } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getCompanySettings, saveCompanySettings, CompanySettings, getSales, getRegisters, Sale, CashRegister, loadHistoricalData } from '@/store/data';
import { toast } from 'sonner';
import { formatCurrencyInput, parseCurrency } from '@/lib/utils';

export default function CardFees() {
  const [settings, setSettings] = useState<CompanySettings>(getCompanySettings());
  const [registers, setRegisters] = useState<CashRegister[]>(getRegisters());
  const [sales, setSales] = useState<Sale[]>(getSales());
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const isDirtyRef = useRef(false);

  const markDirty = <T,>(setter: (v: T) => void) => (v: T) => {
    isDirtyRef.current = true;
    setter(v);
  };

  useEffect(() => {
    void loadHistoricalData(['sales']);
    // Only reload settings from external sync if user hasn't made local changes
    const reloadSettings = () => { if (!isDirtyRef.current) setSettings(getCompanySettings()); };
    const reloadRegisters = () => setRegisters(getRegisters());
    const reloadSales = () => setSales(getSales());

    window.addEventListener('companySettingsUpdated', reloadSettings);
    window.addEventListener('settingsUpdated', reloadSettings);
    window.addEventListener('registersUpdated', reloadRegisters);
    window.addEventListener('salesUpdated', reloadSales);
    return () => {
      window.removeEventListener('companySettingsUpdated', reloadSettings);
      window.removeEventListener('settingsUpdated', reloadSettings);
      window.removeEventListener('registersUpdated', reloadRegisters);
      window.removeEventListener('salesUpdated', reloadSales);
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const ok = await saveCompanySettings(settings);
      if (!ok) throw new Error();
      isDirtyRef.current = false;
      window.dispatchEvent(new Event('companySettingsUpdated'));
      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 3000);
    } catch {
      toast.error('Erro ao salvar as configurações.');
    } finally {
      setIsSaving(false);
    }
  };

  const openRegister = registers.find(r => r.status === 'open');
  const registerSales = useMemo(() =>
    openRegister
      ? sales.filter((s: any) => s.registerId === openRegister.id && s.status !== 'cancelled')
      : [],
    [openRegister, sales]
  );
  const { totalDebito, totalCredito, totalParcelado, totalCardFees, qtDebito, qtCredito, qtParcelado } = useMemo(() => {
    let totalDebito = 0, totalCredito = 0, totalParcelado = 0, totalCardFees = 0;
    let qtDebito = 0, qtCredito = 0, qtParcelado = 0;
    for (const s of registerSales as any[]) {
      const pm = s.paymentMethod;
      totalCardFees += s.cardFee || 0;
      if (pm === 'Débito')                 { totalDebito    += s.total; qtDebito++; }
      else if (pm === 'Crédito')           { totalCredito   += s.total; qtCredito++; }
      else if (pm === 'Crédito Parcelado') { totalParcelado += s.total; qtParcelado++; }
    }
    return { totalDebito, totalCredito, totalParcelado, totalCardFees, qtDebito, qtCredito, qtParcelado };
  }, [registerSales]);

  const fmtBRL = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-safe">
      <div>
        <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900 flex items-center gap-3">
          Taxas de Cartão
        </h2>
        <p className="text-sm font-semibold text-stone-600 mt-1.5">Configure as taxas cobradas pelo operador de cartão.</p>
      </div>

      {/* Stats do caixa aberto */}
      {openRegister && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {([
            ['Débito', 'bg-blue-600', totalDebito, qtDebito],
            ['Crédito', 'bg-green-600', totalCredito, qtCredito],
            ['Parcelado', 'bg-violet-600', totalParcelado, qtParcelado],
          ] as const).map(([label, dot, total, qt]) => (
            <Card key={label} className="rounded-[20px]">
              <CardContent className="p-4">
                <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-stone-600 mb-1.5">
                  <span className={`h-[7px] w-[7px] rounded-full ${dot}`} />{label}
                </p>
                <p className="font-display text-[22px] leading-none font-extrabold tabular-nums text-zinc-900">{fmtBRL(total)}</p>
                <p className="text-xs font-semibold text-zinc-500 mt-1">{qt} venda{qt !== 1 ? 's' : ''}</p>
              </CardContent>
            </Card>
          ))}
          <Card className="rounded-[20px] border-0 bg-zinc-900 text-stone-50">
            <CardContent className="p-4">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-400 mb-1.5 flex items-center gap-1">
                <TrendingDown size={12} />
                Taxa total
              </p>
              <p className="font-display text-[22px] leading-none font-extrabold tabular-nums text-amber-400">{fmtBRL(totalCardFees)}</p>
              <p className="text-xs font-semibold text-zinc-400 mt-1">caixa aberto</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Formulário */}
      <form onSubmit={handleSave}>
        <Card className="rounded-[22px]">
          <CardHeader className="pb-2">
            <CardTitle className="text-[19px]">
              Configurar taxas
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 sm:gap-6">
              {/* Débito */}
              <FeeField
                label="Cartão Débito"
                dotColor="bg-blue-500"
                feeType={(settings.debitoFeeType ?? 'percent') as 'percent' | 'fixed'}
                feeValue={settings.debitoFeeValue ?? 0}
                onTypeChange={markDirty((t: 'percent' | 'fixed') => setSettings(s => ({ ...s, debitoFeeType: t })))}
                onValueChange={markDirty((v: number) => setSettings(s => ({ ...s, debitoFeeValue: v })))}
              />
              {/* Crédito */}
              <FeeField
                label="Cartão Crédito"
                dotColor="bg-green-500"
                feeType={(settings.creditoFeeType ?? 'percent') as 'percent' | 'fixed'}
                feeValue={settings.creditoFeeValue ?? 0}
                onTypeChange={markDirty((t: 'percent' | 'fixed') => setSettings(s => ({ ...s, creditoFeeType: t })))}
                onValueChange={markDirty((v: number) => setSettings(s => ({ ...s, creditoFeeValue: v })))}
              />
              {/* Crédito Parcelado */}
              <FeeField
                label="Crédito Parcelado"
                dotColor="bg-violet-500"
                feeType={(settings.parceladoFeeType ?? 'percent') as 'percent' | 'fixed'}
                feeValue={settings.parceladoFeeValue ?? 0}
                onTypeChange={markDirty((t: 'percent' | 'fixed') => setSettings(s => ({ ...s, parceladoFeeType: t })))}
                onValueChange={markDirty((v: number) => setSettings(s => ({ ...s, parceladoFeeValue: v })))}
              />
            </div>

            <div className="flex justify-end pt-2 border-t border-gray-100">
              <Button
                type="submit"
                disabled={isSaving}
                className="h-12 px-8 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold shadow-md disabled:opacity-50 gap-2"
              >
                {isSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isSaved ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                {isSaved ? 'Salvo!' : 'Salvar'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}

function FeeField({
  label, dotColor, feeType, feeValue, onTypeChange, onValueChange,
}: {
  label: string;
  dotColor: string;
  feeType: 'percent' | 'fixed';
  feeValue: number;
  onTypeChange: (t: 'percent' | 'fixed') => void;
  onValueChange: (v: number) => void;
}) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-extrabold text-zinc-900 flex items-center gap-2">
        <span className={`w-2 h-2 rounded-full ${dotColor} inline-block`} />
        {label}
      </h4>
      <div role="group" aria-label={`Tipo de taxa — ${label}`} className="flex gap-1 rounded-xl bg-[#f4f3ef] p-1">
        {(['percent', 'fixed'] as const).map(t => (
          <button
            key={t}
            type="button"
            aria-pressed={feeType === t}
            onClick={() => onTypeChange(t)}
            className={`flex-1 h-9 rounded-[9px] text-[13px] font-extrabold transition-colors ${feeType === t ? 'bg-zinc-900 text-stone-50' : 'text-zinc-700 hover:bg-white'}`}
          >
            {t === 'percent' ? '% Porcentagem' : 'R$ Valor Fixo'}
          </button>
        ))}
      </div>
      <div className="relative">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-medium">
          {feeType === 'percent' ? '%' : 'R$'}
        </span>
        {feeType === 'fixed' ? (
          <Input
            type="text"
            inputMode="numeric"
            value={feeValue > 0 ? feeValue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}
            onChange={e => { const f = formatCurrencyInput(e.target.value); onValueChange(parseCurrency(f)); }}
            className="h-12 pl-9 text-base font-bold tabular-nums"
            placeholder="0,00"
          />
        ) : (
          <Input
            type="number"
            min="0"
            step="0.01"
            value={feeValue || ''}
            onChange={e => onValueChange(parseFloat(e.target.value) || 0)}
            className="h-12 pl-9 text-base font-bold tabular-nums"
            placeholder="0"
          />
        )}
      </div>
      {feeValue > 0 && (
        <p className="text-xs text-stone-600 font-semibold">
          Ex: venda R$100 → taxa{' '}
          {feeType === 'percent'
            ? `${feeValue.toFixed(2).replace('.', ',')}% = R$ ${feeValue.toFixed(2).replace('.', ',')}`
            : `R$ ${feeValue.toFixed(2).replace('.', ',')}`}
          {' '}→ total R${(100 + feeValue).toFixed(2).replace('.', ',')}
        </p>
      )}
    </div>
  );
}
