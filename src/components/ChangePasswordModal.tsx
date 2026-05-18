import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Lock, X, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getUsers, saveUsers, getCurrentUser, User } from '@/store/data';

interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({ isOpen, onClose }: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setError('');
      setSuccess(false);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('Por favor, preencha todos os campos.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('A nova senha e a confirmação não coincidem.');
      return;
    }

    if (newPassword.length < 4) {
      setError('A nova senha deve ter pelo menos 4 caracteres.');
      return;
    }

    setLoading(true);

    try {
      const currentUser = getCurrentUser();
      if (!currentUser) {
        setError('Usuário não encontrado. Por favor, faça login novamente.');
        return;
      }

      const allUsers = getUsers();
      const userIndex = allUsers.findIndex(u => u.id === currentUser.id);
      
      if (userIndex === -1) {
        setError('Usuário não encontrado na base de dados.');
        return;
      }

      const user = allUsers[userIndex];

      // Verificação da senha atual
      if (user.password !== currentPassword) {
        setError('A senha atual está incorreta.');
        setLoading(false);
        return;
      }

      // Atualização
      const updatedUser: User = {
        ...user,
        password: newPassword
      };

      const updatedUsers = [...allUsers];
      updatedUsers[userIndex] = updatedUser;

      // Salva no global state e prisma (já atualiza o usuário no banco)
      await saveUsers(updatedUsers);

      setSuccess(true);
      setTimeout(() => {
        onClose();
      }, 2000);
    } catch (err) {
      setError('Ocorreu um erro ao alterar a senha. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !loading && !success) onClose();
          }}
        >
          <motion.div 
            initial={{ scale: 0.95, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 20 }}
            className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden"
          >
            <div className="bg-gray-50 border-b border-gray-100 p-6 flex items-center justify-between">
              <div className="flex items-center gap-2 text-gray-800 font-bold">
                <div className="w-10 h-10 bg-mr-red/10 rounded-xl flex items-center justify-center">
                  <Lock className="w-5 h-5 text-mr-red" />
                </div>
                <div>
                  <h2 className="text-lg">Alterar Senha</h2>
                  <p className="text-[10px] text-gray-500 font-normal uppercase tracking-wider">Segurança da Conta</p>
                </div>
              </div>
              <button 
                onClick={onClose}
                disabled={loading || success}
                className="text-gray-400 hover:text-gray-600 bg-white p-2 rounded-full shadow-sm hover:shadow transition-all disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-8">
              {success ? (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex flex-col items-center justify-center py-8 text-center"
                >
                  <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mb-6">
                    <ShieldCheck className="w-10 h-10 text-green-600" />
                  </div>
                  <h3 className="text-xl font-bold text-gray-900 mb-2">Senha Alterada!</h3>
                  <p className="text-gray-500">Sua senha foi atualizada com sucesso. Redirecionando...</p>
                </motion.div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-gray-500 uppercase ml-1">Senha Atual</label>
                    <div className="relative">
                      <Input
                        type={showPasswords ? "text" : "password"}
                        placeholder="••••••••"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red transition-all pr-12"
                      />
                      <button 
                        type="button"
                        onClick={() => setShowPasswords(!showPasswords)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        {showPasswords ? <EyeOff size={20} /> : <Eye size={20} />}
                      </button>
                    </div>
                  </div>

                  <div className="border-t border-gray-100 my-2 pt-2">
                    <div className="space-y-1.5 mb-4">
                      <label className="text-xs font-bold text-gray-500 uppercase ml-1">Nova Senha</label>
                      <Input
                        type={showPasswords ? "text" : "password"}
                        placeholder="No mínimo 4 caracteres"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red transition-all"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-gray-500 uppercase ml-1">Confirmar Nova Senha</label>
                      <Input
                        type={showPasswords ? "text" : "password"}
                        placeholder="Repita a nova senha"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red transition-all"
                      />
                    </div>
                  </div>
                  
                  {error && (
                    <p className="text-red-500 text-xs font-semibold text-center bg-red-50 py-3 rounded-xl border border-red-100">
                      {error}
                    </p>
                  )}
                  
                  <div className="flex gap-3 pt-4">
                    <Button 
                      type="button"
                      variant="outline"
                      onClick={onClose}
                      disabled={loading}
                      className="flex-1 h-12 rounded-xl font-bold border-gray-200"
                    >
                      Cancelar
                    </Button>
                    <Button 
                      type="submit"
                      disabled={loading}
                      className="flex-1 h-12 bg-mr-red hover:bg-mr-red-dark text-white font-bold rounded-xl shadow-lg shadow-mr-red/25 disabled:opacity-50"
                    >
                      {loading ? 'Salvando...' : 'Alterar Senha'}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
