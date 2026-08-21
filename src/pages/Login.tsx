import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Beer, Eye, EyeOff } from 'lucide-react';
import { getCompanySettings, CompanySettings, setSession, apiFetch } from '@/store/data';
import { companyLogoUrl } from '@/lib/utils';
import { useDataSync } from '@/hooks/useDataSync';
import { toast } from 'sonner';

export default function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [companySettings, setCompanySettings] = useState<CompanySettings>({ name: '', cnpj: '', phone: '', address: '' });
  const navigate = useNavigate();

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

    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });

      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || 'Usuário ou senha incorretos.');
        return;
      }

      // Salva sessão em memória (sem localStorage)
      setSession(data.sessionId, data.user);
      navigate('/painel');
    } catch (error) {
      toast.error('Erro ao fazer login. Tente novamente.');
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 overflow-hidden">
      {/* Background with Pattern */}
      <div
        className="absolute inset-0 z-0"
        style={{
          backgroundColor: '#f0f0f0',
          backgroundImage: 'repeating-linear-gradient(45deg, transparent, transparent 10px, rgba(0,0,0,0.03) 10px, rgba(0,0,0,0.03) 11px)',
        }}
      />
      
      {/* Dark Overlay - Adjusted to be more subtle if needed, or removed if you want it white */}
      <div className="absolute inset-0 z-1 bg-black/5" />

      <Card className="w-full max-w-md shadow-2xl border-0 bg-white relative z-10">
        <CardHeader className="space-y-1 flex flex-col items-center text-center pb-8">
          <div className="w-24 h-24 rounded-full flex items-center justify-center mb-4 overflow-hidden shadow-xl border-0">
            {companySettings?.logoUrl ? (
              <img src={companySettings.logoUrl} alt="Logo" className="w-full h-full object-cover scale-110" />
            ) : (
              <div className="w-full h-full bg-mr-yellow flex items-center justify-center">
                <Beer className="w-12 h-12 text-mr-red" />
              </div>
            )}
          </div>
          {companySettings?.name && (
            <CardTitle className="text-3xl font-black text-gray-900 tracking-tight">{companySettings.name}</CardTitle>
          )}
          <CardDescription className="text-gray-500 text-lg">
            {companySettings?.subtitle || 'Sistema de Gestão e PDV'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700">Usuário</label>
              <Input 
                type="text" 
                placeholder="Seu usuário" 
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700">Senha</label>
              <div className="relative">
                <Input 
                  type={showPassword ? "text" : "password"} 
                  placeholder="••••••••" 
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red pr-12"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors p-1"
                >
                  {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </div>
            <Button type="submit" className="w-full h-12 text-lg bg-mr-red hover:bg-mr-red-dark text-white font-bold rounded-xl shadow-lg mt-6 transition-all active:scale-95">
              Entrar no Sistema
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
