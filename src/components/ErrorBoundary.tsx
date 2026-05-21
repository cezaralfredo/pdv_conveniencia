import React from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

interface Props {
  children: React.ReactNode;
  /** Se true, mostra botão "Início" em vez de "Recarregar página" */
  pageLevel?: boolean;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleHome = () => {
    window.location.href = '/';
  };

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    const { pageLevel } = this.props;

    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-2xl border border-red-100 shadow-xl p-8 text-center space-y-5">
          <div className="w-16 h-16 bg-red-50 rounded-2xl flex items-center justify-center mx-auto">
            <AlertTriangle className="w-8 h-8 text-red-500" />
          </div>

          <div>
            <h2 className="text-xl font-black text-gray-900 mb-1">Algo deu errado</h2>
            <p className="text-sm text-gray-500">
              Ocorreu um erro inesperado nesta tela. Seus dados estão seguros.
            </p>
            {this.state.error?.message && (
              <p className="mt-2 text-xs font-mono bg-gray-50 text-gray-400 rounded-lg px-3 py-2 break-all">
                {this.state.error.message.slice(0, 200)}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <button
              onClick={this.handleRetry}
              className="w-full flex items-center justify-center gap-2 bg-red-600 hover:bg-red-700 text-white font-bold py-2.5 rounded-xl transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Tentar novamente
            </button>
            {pageLevel ? (
              <button
                onClick={this.handleHome}
                className="w-full flex items-center justify-center gap-2 border border-gray-200 text-gray-600 hover:bg-gray-50 font-bold py-2.5 rounded-xl transition-colors"
              >
                <Home className="w-4 h-4" />
                Ir para o início
              </button>
            ) : (
              <button
                onClick={this.handleReload}
                className="w-full flex items-center justify-center gap-2 border border-gray-200 text-gray-600 hover:bg-gray-50 font-bold py-2.5 rounded-xl transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                Recarregar página
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
