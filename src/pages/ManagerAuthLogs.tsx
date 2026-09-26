import React, { useEffect, useMemo, useState } from 'react';
import { getManagerAuthLogs, ManagerAuthLog, loadHistoricalData, isLogsDataLoaded } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ShieldCheck, Search, Clock, CheckCircle2, XCircle } from 'lucide-react';

export default function ManagerAuthLogsPage() {
  const [logs, setLogs] = useState<ManagerAuthLog[]>([]);
  const [search, setSearch] = useState('');
  const [dataLoading, setDataLoading] = useState(() => !isLogsDataLoaded());

  useEffect(() => {
    void loadHistoricalData(['logs']).then(() => setDataLoading(false));
    setLogs(getManagerAuthLogs());
  }, []);

  useDataSync(['managerAuthLogsUpdated'], () => {
    setLogs(getManagerAuthLogs());
  });

  const dateMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const log of logs) m.set(log.id, new Date(log.createdAt).toLocaleString('pt-BR'));
    return m;
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return logs;
    return logs.filter(log =>
      log.action.toLowerCase().includes(term) ||
      (log.details || '').toLowerCase().includes(term) ||
      (log.location || '').toLowerCase().includes(term) ||
      log.requesterName.toLowerCase().includes(term) ||
      log.authorizerName.toLowerCase().includes(term) ||
      (dateMap.get(log.id) ?? '').toLowerCase().includes(term)
    );
  }, [logs, search, dateMap]);

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900 flex items-center gap-3">
          Autorizações Gerenciais
        </h2>
        <p className="text-sm font-semibold text-stone-600 mt-1.5">
          Histórico de solicitações de senha com data, hora, motivo e resultado.
        </p>
      </div>

      <Card className="rounded-[20px] border border-[#e7e5df] overflow-hidden bg-white">
        <CardHeader className="border-b border-gray-100 bg-gray-50/50">
          <CardTitle className="text-lg text-gray-800">Consulta</CardTitle>
          <div className="relative max-w-md mt-3">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar por ação, local, solicitante ou data..."
              className="pl-12 h-12 rounded-xl border-gray-200 bg-white"
            />
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {dataLoading ? (
            <div className="p-10 text-center text-gray-400">
              Carregando autorizações...
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="p-10 text-center text-gray-400">
              Nenhuma solicitação encontrada.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {filteredLogs.map(log => (
                <div key={log.id} className="p-4 sm:p-5 hover:bg-gray-50/70 transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-gray-900">{log.action}</span>
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${
                          log.status === 'approved'
                            ? 'bg-green-100 text-green-700'
                            : 'bg-red-100 text-red-700'
                        }`}>
                          {log.status === 'approved' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                          {log.status === 'approved' ? 'Aprovado' : 'Negado'}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-600">
                          {log.location || 'Sistema'}
                        </span>
                      </div>
                      <p className="text-sm text-gray-600">{log.details || 'Sem detalhes informados.'}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                        <span>Solicitante: {log.requesterName}</span>
                        <span>Autorizador: {log.authorizerName}</span>
                        <span>Metodo: {log.method === 'manager_password' ? 'Senha Gerencial' : log.method === 'user_password' ? 'Senha de Usuario' : 'Nao autorizado'}</span>
                      </div>
                    </div>
                    <div className="text-xs font-semibold text-gray-500 flex items-center gap-1 shrink-0">
                      <Clock className="w-4 h-4" />
                      {dateMap.get(log.id) ?? new Date(log.createdAt).toLocaleString('pt-BR')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
