import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createManagerAuthLog, ManagerAuthValidationResult, requestOverrideAuthorization, runWithAuthorizedSession, validateManagerAuthorization } from '@/store/data';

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
   * verificada NO SERVIDOR (POST /api/manager-auth/verify) em vez do fluxo
   * legado client-only, o modal pede um motivo, e o sucesso devolve um
   * token de uso único que o checkout exige — ver requestOverrideAuthorization.
   * Deixe undefined para preservar o comportamento existente (ex.: F9/Cancelar Venda).
   */
  authType?: 'discount' | 'manualPrice';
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
  authType
}: AdminAuthModalProps) {
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  // Reset state when opening
  useEffect(() => {
    if (isOpen) {
      setPassword('');
      setReason('');
      setError('');
    }
  }, [isOpen]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    if (!password.trim()) {
      setError('Por favor, insira a senha');
      return;
    }

    if (authType) {
      if (!reason.trim()) {
        setError('Informe o motivo desta autorização.');
        return;
      }
      // ManagerAuthLog é gravado pelo próprio servidor nesse fluxo (aprovado
      // ou negado) — não duplicar aqui, ver managerAuth.routes.js.
      const result = await requestOverrideAuthorization(password, authType, reason.trim(), actionLabel, actionDetails || message);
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

    const result = await validateManagerAuthorization(password);
    createManagerAuthLog({
      action: actionLabel,
      details: actionDetails || message,
      location: actionLocation,
      status: result.ok ? 'approved' : 'denied',
      authorizerId: result.authorizerId,
      authorizerName: result.authorizerName,
      method: result.method
    });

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

                {authType && (
                  <div>
                    <Input
                      id="admin-auth-reason-input"
                      type="text"
                      placeholder="Motivo (obrigatório)"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      onKeyDown={handleKeyDown}
                      className="h-11 text-sm"
                    />
                  </div>
                )}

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
                    className="flex-1 h-12 bg-mr-red hover:bg-mr-red-dark text-white font-bold shadow-lg shadow-mr-red/20"
                  >
                    Confirmar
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
