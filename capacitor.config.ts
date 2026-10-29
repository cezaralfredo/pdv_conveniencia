import type { CapacitorConfig } from '@capacitor/cli';

// O app Android carrega o site de produção direto (mesmo padrão do wrapper
// Electron em electron/main.cjs) em vez de empacotar o dist/ localmente:
// evita duplicar a lógica de resolução de API base (window.electronAPI.apiBase)
// e qualquer atualização do site já reflete no app sem precisar gerar um APK novo.
const config: CapacitorConfig = {
  appId: 'br.com.geladaosul.app',
  appName: 'Geladão Sul',
  webDir: 'dist',
  server: {
    url: 'https://geladaosul.com.br/painel',
    cleartext: false,
  },
  ios: {
    contentInset: 'always',
    preferredContentMode: 'mobile',
    scheme: 'GeladaoSul',
  },
};

export default config;
