import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Beer, Eye, EyeOff, User, Lock, ArrowRight, AlertCircle } from 'lucide-react';
import { getCompanySettings, CompanySettings, setSession, apiFetch } from '@/store/data';
import { companyLogoUrl } from '@/lib/utils';
import { useDataSync } from '@/hooks/useDataSync';

declare const __APP_VERSION__: string;

// Visual "balcão" (mesmo do PDV, painel e catálogo): lado escuro com a marca,
// lado claro com o formulário. No celular a marca vira uma faixa no topo.
const AREAS = ['PDV', 'Caixa', 'Estoque', 'Pedidos', 'Catálogo'];

export default function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [companySettings, setCompanySettings] = useState<CompanySettings>({ name: '', cnpj: '', phone: '', address: '' });
  const navigate = useNavigate();

  useEffect(() => {
    if (document.getElementById('pos-fonts')) return;
    const link = document.createElement('link');
    link.id = 'pos-fonts';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Manrope:wght@500;600;700;800&display=swap';
    document.head.appendChild(link);
  }, []);

  useEffect(() => {
    // Endpoint público — não requer autenticação; única fonte confiável no contexto de login.
    // A logo vem separada de /api/company/logo (comprimida + cache HTTP de 1h): a tela
    // renderiza de imediato em vez de esperar ~2 MB de base64.
    apiFetch('/api/public/company')
      .then(r => r.json())
      .then(data => { if (data?.name) setCompanySettings(prev => ({ ...prev, ...data })); })
      .catch(() => {});
    apiFetch(companyLogoUrl())
      .then(r => r.json())
      .then(data => { if (data?.logoUrl) setCompanySettings(prev => ({ ...prev, logoUrl: data.logoUrl })); })
      .catch(() => {});
  }, []);

  useDataSync(['settingsUpdated'], () => {
    // Antes do login o store só tem os defaults ('MR Bebidas') — nunca
    // sobrescrever o nome/subtítulo vindos do endpoint público. Do evento
    // aproveita-se apenas a logo, caso a busca própria ainda não tenha chegado.
    const s = getCompanySettings();
    if (s?.logoUrl) {
      setCompanySettings(prev => ({ ...prev, logoUrl: prev.logoUrl || s.logoUrl }));
    }
  });

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!username.trim() || !password) {
      setError('Informe o usuário e a senha.');
      return;
    }
    setError('');
    setSubmitting(true);

    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        // Mensagem fica na tela (antes era um aviso que sumia sozinho)
        setError(data.error || 'Usuário ou senha incorretos. Confira e tente de novo.');
        setPassword('');
        document.getElementById('login-password')?.focus();
        return;
      }

      // Salva sessão em memória (sem localStorage)
      setSession(data.sessionId, data.user);
      navigate('/painel');
    } catch {
      setError('Não foi possível conectar. Verifique a internet e tente de novo.');
    } finally {
      setSubmitting(false);
    }
  };

  const storeName = companySettings?.name || 'Geladão Sul';
  const tagline = companySettings?.subtitle || 'Pediu, chegou gelada!';
  // "Pediu, chegou gelada!" → "Pediu, chegou" + destaque na última palavra
  const taglineWords = tagline.replace(/[!.]+$/, '').split(' ');
  const taglineLast = taglineWords.pop() || '';
  const display = { fontFamily: "'Bricolage Grotesque', Manrope, system-ui, sans-serif" } as const;

  const logo = (size: string) => (
    <span className={`${size} shrink-0 overflow-hidden rounded-2xl bg-zinc-800`}>
      {companySettings?.logoUrl ? (
        <img src={companySettings.logoUrl} alt={`Logo ${storeName}`} className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center bg-amber-500"><Beer className="h-1/2 w-1/2 text-zinc-900" /></span>
      )}
    </span>
  );

  const fieldCls = (hasError: boolean) =>
    `flex h-[54px] items-center gap-2.5 rounded-[14px] bg-white pl-4 pr-2 transition-colors ${hasError ? 'border-2 border-red-600' : 'border border-[#d6d3cc] focus-within:border-2 focus-within:border-zinc-900'}`;

  return (
    <div className="grid min-h-screen bg-[#f4f3ef] text-zinc-900 lg:grid-cols-2" style={{ fontFamily: 'Manrope, system-ui, -apple-system, sans-serif' }}>
      {/* Marca */}
      <section aria-label={storeName} className="relative flex flex-col gap-5 overflow-hidden rounded-b-[30px] bg-zinc-900 px-6 pb-7 pt-8 text-stone-50 lg:justify-between lg:rounded-none lg:px-16 lg:py-14">
        <div aria-hidden="true" className="pointer-events-none absolute -right-[70px] -top-[70px] h-[220px] w-[220px] rounded-full border-[34px] border-zinc-800 lg:-bottom-[140px] lg:-right-[140px] lg:top-auto lg:h-[520px] lg:w-[520px] lg:border-[64px]" />
        <div aria-hidden="true" className="pointer-events-none absolute right-24 top-28 hidden h-24 w-24 rotate-12 rounded-[28px] bg-amber-500 lg:block" />

        <div className="relative flex items-center gap-3">
          {logo('h-14 w-14 lg:h-16 lg:w-16')}
          <div className="flex flex-col gap-0.5">
            <span className="text-xl font-extrabold lg:text-[22px]" style={display}>{storeName}</span>
            <span className="text-xs font-semibold text-zinc-400 lg:text-[13px]">Painel da loja</span>
          </div>
        </div>

        <div className="relative flex max-w-[520px] flex-col gap-5">
          <h1 className="m-0 text-[42px] font-extrabold leading-[0.95] tracking-[-0.02em] lg:text-[72px]" style={display}>
            {taglineWords.join(' ')}{' '}<span className="text-amber-400">{taglineLast}.</span>
          </h1>
          <p className="m-0 hidden text-lg font-semibold leading-relaxed text-zinc-300 lg:block">Vendas, caixa, estoque e pedidos da loja num lugar só.</p>
        </div>

        <div className="relative hidden flex-wrap gap-2 lg:flex">
          {AREAS.map(a => (
            <span key={a} className="rounded-full bg-zinc-800 px-3.5 py-2 text-[13px] font-bold text-zinc-200">{a}</span>
          ))}
        </div>
      </section>

      {/* Formulário */}
      <section aria-label="Entrar" className="flex flex-col items-center px-6 py-7 lg:justify-center lg:px-14">
        <form onSubmit={handleLogin} className="flex w-full max-w-[400px] flex-col gap-4 lg:gap-[18px]" noValidate>
          <div className="mb-1 flex flex-col gap-1.5 lg:mb-2">
            <span className="hidden text-xs font-extrabold tracking-[0.08em] text-amber-700 lg:block">ACESSO AO PAINEL</span>
            <h2 className="m-0 text-[30px] font-extrabold leading-none lg:text-[40px]" style={display}>Entrar</h2>
            <p className="m-0 text-sm font-semibold text-stone-600 lg:text-[15px]">Use seu usuário e senha da loja.</p>
          </div>

          {error && (
            <div role="alert" className="flex items-start gap-2.5 rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-3 text-red-800">
              <AlertCircle className="mt-px h-[18px] w-[18px] shrink-0" />
              <span className="text-sm font-bold leading-snug">{error}</span>
            </div>
          )}

          <label className="flex flex-col gap-2">
            <span className="text-[13px] font-extrabold text-zinc-700">Usuário</span>
            <span className={fieldCls(false)}>
              <User className="h-[18px] w-[18px] shrink-0 text-stone-500" />
              <input
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Seu usuário"
                value={username}
                onChange={(e) => { setUsername(e.target.value); if (error) setError(''); }}
                required
                className="h-full min-w-0 flex-1 border-0 bg-transparent text-base font-bold text-zinc-900 outline-none placeholder:font-semibold placeholder:text-stone-400"
              />
            </span>
          </label>

          <label className="flex flex-col gap-2">
            <span className="text-[13px] font-extrabold text-zinc-700">Senha</span>
            <span className={fieldCls(!!error)}>
              <Lock className="h-[18px] w-[18px] shrink-0 text-stone-500" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Sua senha"
                value={password}
                onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }}
                required
                className="h-full min-w-0 flex-1 border-0 bg-transparent text-base font-bold text-zinc-900 outline-none placeholder:font-semibold placeholder:text-stone-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Esconder senha' : 'Mostrar senha'}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#f4f3ef] text-zinc-700 hover:bg-[#e7e5df]"
              >
                {showPassword ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
              </button>
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="mt-1.5 flex h-14 items-center justify-center gap-2.5 rounded-2xl bg-amber-500 text-[17px] font-extrabold text-zinc-900 transition-colors hover:bg-amber-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 lg:h-[58px]"
          >
            {submitting ? 'Entrando…' : <>Entrar no painel <ArrowRight className="h-[18px] w-[18px]" strokeWidth={2.4} /></>}
          </button>

          <Link to="/catalogo" className="self-center text-sm font-bold text-zinc-900 underline underline-offset-4 hover:text-amber-700">
            Ver o catálogo da loja
          </Link>
        </form>
        <span className="mt-10 text-xs font-semibold text-stone-400 lg:mt-12">{storeName} · v{__APP_VERSION__}</span>
      </section>
    </div>
  );
}
