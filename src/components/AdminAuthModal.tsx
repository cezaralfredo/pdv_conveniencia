import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ManagerAuthValidationResult, requestOverrideAuthorization, runWithAuthorizedSession, validateManagerAuthorization, approveManagerOffline, isWorkingOffline } from '@/store/data';
import { isDesktopOffline, setOnlineState, requestConnectivityProbe } from '@/lib/desktopOffline';

export type AdminAuthSuccessResult = ManagerAuthValidationResult & { token?: string };

interface AdminAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (result: AdminAuthSuccessResult) => void | Promise<void>;
  title?: string;
  message?: string;
  actionLabel?: string;
  actionDetails?: string;
  actionLocation?: string;
  /**
   * Sprint 1 da auditoria do PDV — Correção 3. Quando definido, a senha é
   * verificada via POST /api/manager-auth/verify e o sucesso devolve um
   * token de uso único que o checkout exige — ver requestOverrideAuthorization.
   * Deixe undefined para preservar o comportamento existente (ex.: F9/Cancelar Venda).
   */
  authType?: 'discount' | 'manualPrice';
  /**
   * Operação que pode ser autorizada SEM INTERNET (app desktop): texto da
   * operação (ver offlineApprovalPayload em data.ts). Sem internet, a senha é
   * conferida no computador e o sucesso traz `offlineApproval`. Sem esta prop,
   * a autorização continua exigindo internet.
   */
  offlinePayload?: () => string;
}

export function AdminAuthModal({
  isOpen,
  onClose,
  onSuccess,
  title = "Acesso Restrito",
  message = "Esta ação exige autorização de um administrador ou gerente.",
  actionLabel = "Autorizacao Gerencial",
  actionDetails = "",
  actionLocation = "Sistema",
  authType,
  offlinePayload
}: AdminAuthModalProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const failWith = (msg: string) => {
    setError(msg);
    setPassword('');
    document.getElementById('admin-password-input')?.focus();
  };

  // Sem internet: confere a senha neste computador (leva ~1 s)
  const approveOffline = async () => {
    if (!offlinePayload) {
      failWith('Sem internet. Esta autorização precisa de internet.');
      return;
    }
    setChecking(true);
    try {
      const r = await approveManagerOffline(password, offlinePayload());
      if (r.ok === false) { failWith(r.error); return; }
      setError('');
      await onSuccess({ ok: true, authorizerName: r.authorizerName, method: 'offline', offlineApproval: r.approval });
    } finally {
      setChecking(false);
    }
  };

  // Reset state when opening
  useEffect(() => {
    if (isOpen) {
      setPassword('');
      setError('');
    }
  }, [isOpen]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    if (!password.trim()) {
      setError('Por favor, insira a senha');
      return;
    }
    if (checking) return;

    if (isWorkingOffline()) {
      await approveOffline();
      return;
    }

    if (authType) {
      // Sem campo de motivo: o servidor já registra quem pediu, quem autorizou,
      // o produto e o preço (ManagerAuthLog + AuditLog) — ver managerAuth.routes.js.
      const result = await requestOverrideAuthorization(password, authType, '', actionLabel, actionDetails || message);
      if (result.ok) {
        setError('');
        await onSuccess({ ok: true, authorizerName: result.authorizerName, method: 'unknown', token: result.token });
      } else {
        setError(result.error || 'Senha incorreta ou usuário não autorizado');
        setPassword('');
        document.getElementById('admin-password-input')?.focus();
      }
      return;
    }

    // ManagerAuthLog é gravado pelo próprio servidor (aprovado ou negado) —
    // ver POST /api/manager-auth/verify-basic em managerAuth.routes.js.
    const result = await validateManagerAuthorization(password, actionLabel, actionDetails || message, actionLocation);

    // A internet caiu agora: no app desktop, confere no computador
    if (!result.ok && result.networkError && offlinePayload && isDesktopOffline()) {
      setOnlineState(false);
      requestConnectivityProbe();
      await approveOffline();
      return;
    }

    if (result.ok) {
      setError('');
      await runWithAuthorizedSession(result.sessionId, async () => {
        await onSuccess(result);
      });
    } else {
      setError(result.error || 'Senha incorreta ou usuario nao autorizado');
      setPassword('');
      document.getElementById('admin-password-input')?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter é tratado só pelo onSubmit nativo do <form> — chamar handleSubmit()
    // aqui TAMBÉM disparava a submissão do form (Enter num input dentro de um
    // form sempre aciona o submit padrão), rodando a autorização duas vezes
    // em paralelo e duplicando a ação (ex.: lançamento de caixa duplicado).
    if (e.key === 'Escape') {
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div 
            initial={{ scale: 0.95, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 20 }}
            className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden text-gray-900"
          >
            <div className="bg-mr-bg border-b border-gray-100 p-4 flex items-center justify-between">
              <div className="flex items-center gap-2 text-mr-red font-bold">
                <ShieldAlert className="w-5 h-5" />
                {title}
              </div>
              <button 
                onClick={onClose}
                className="text-gray-400 hover:text-gray-600 bg-white p-1 rounded-full shadow-sm"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handleSubmit} className="p-6">
              <p className="text-gray-600 text-sm mb-6 text-center">
                {message}
              </p>
              
              <div className="space-y-4">
                <div>
                  <Input
                    id="admin-password-input"
                    type="password"
                    autoFocus
                    placeholder="Senha do Gerente/Admin"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={handleKeyDown}
                    className={`h-14 text-center text-xl tracking-widest ${
                      error ? 'border-red-500 ring-red-500' : 'focus:border-mr-red focus:ring-mr-red'
                    }`}
                  />
                  {error && (
                    <p className="text-red-500 text-xs font-semibold text-center mt-2 animate-in slide-in-from-top-1">
                      {error}
                    </p>
                  )}
                </div>

                <div className="flex gap-3 pt-2">
                  <Button 
                    type="button"
                    variant="outline"
                    onClick={onClose}
                    className="flex-1 h-12"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    disabled={checking}
                    className="flex-1 h-12 bg-mr-red hover:bg-mr-red-dark text-white font-bold shadow-lg shadow-mr-red/20"
                  >
                    {checking ? 'Conferindo…' : 'Confirmar'}
                  </Button>
                </div>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
