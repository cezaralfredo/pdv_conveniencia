import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));
  const buildTime = new Date().toISOString();
  const buildId = buildTime.replace(/[-:TZ.]/g, '').slice(0, 14);
  const isElectronBuild = env.VITE_ELECTRON_BUILD === 'true';
  return {
    base: isElectronBuild ? './' : '/',
    plugins: [
      react(),
      tailwindcss(),
      ...(isElectronBuild ? [] : [VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        workbox: {
          // Precache: apenas o shell da app (vendors comuns + catálogo + login).
          // As telas autenticadas e libs pesadas (PDF, gráficos) ficam de fora:
          // o precache completo baixava ~2,5 MB em background no celular de cada
          // cliente que abria só o /catalogo, competindo com o carregamento.
          // Essas telas carregam sob demanda com cache HTTP de 1 ano (hash no nome).
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff,woff2}'],
          globIgnores: [
            // index.html NUNCA entra no precache: servi-lo do cache foi o que
            // deixava clientes presos num HTML velho apontando para chunks que
            // já não existiam no servidor após o deploy seguinte (tela travada)
            '**/index.html',
            '**/vendor-pdf-*.js',
            '**/vendor-charts-*.js',
            '**/index.es-*.js',
            '**/POS-*.js', '**/Products-*.js', '**/ProductForm-*.js',
            '**/Settings-*.js', '**/Cashier-*.js', '**/Sales-*.js',
            '**/Reports-*.js', '**/Dashboard-*.js', '**/PromoFlyer-*.js',
            '**/GoodsReceipt-*.js', '**/InternalConsumption-*.js',
            '**/StockLedger-*.js', '**/Stock-*.js', '**/Customers-*.js',
            '**/Orders-*.js', '**/CardFees-*.js', '**/ManagerAuthLogs-*.js',
          ],
          // Navegação SEMPRE vai à rede buscar o index.html fresco (o servidor
          // envia no-store). Servir navegação do cache era a causa raiz do
          // "deploy não atualiza" e do sistema travado no carregamento.
          navigateFallback: null,
          skipWaiting: true,
          clientsClaim: true,
          // Cache máximo: 30 dias para assets versionados
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              // Google Fonts CSS — cache 1 ano
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-css',
                expiration: { maxAgeSeconds: 365 * 24 * 60 * 60 },
              },
            },
            {
              // Google Fonts arquivos — cache 1 ano
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-files',
                expiration: { maxAgeSeconds: 365 * 24 * 60 * 60 },
              },
            },
          ],
        },
        // Sem manifest — não queremos prompt de instalação PWA para este sistema interno
        manifest: false,
      })]),
    ],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY || ''),
      __APP_VERSION__: JSON.stringify(packageJson.version || '0.0.0'),
      __APP_BUILD_TIME__: JSON.stringify(buildTime),
      __APP_BUILD_ID__: JSON.stringify(buildId),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
    build: {
      // vendor-pdf/vendor-charts só carregam nas rotas que os usam (Reports,
      // PromoFlyer, CashFlowForecast — todas lazy via React.lazy em App.tsx),
      // nunca no carregamento inicial. O aviso padrão de 500 kB é falso alarme
      // aqui; o limite existe só para não afogar builds futuros em ruído.
      chunkSizeWarningLimit: 700,
      modulePreload: {
        resolveDependencies: (_filename, deps) =>
          deps.filter(d => !d.includes('vendor-pdf')),
      },
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: (assetInfo) => {
            const info = assetInfo.name.split('.');
            const ext = info[info.length - 1];
            if (/\.(png|jpe?g|gif|svg|webp|ico|avif)$/.test(assetInfo.name)) {
              return 'assets/images/[name]-[hash][extname]';
            }
            if (/\.css$/.test(assetInfo.name)) {
              return 'assets/css/[name]-[hash][extname]';
            }
            return 'assets/[name]-[hash][extname]';
          },
          // Fase 2: separa bibliotecas pesadas do bundle principal para melhorar cache
          // Cada vendor chunk só é baixado uma vez e permanece no cache do browser entre deploys
          manualChunks(id) {
            // Módulos virtuais do Rollup/Vite (helpers de interop CommonJS, preload):
            // fixados no chunk base sempre carregado. Sem isso o Rollup os coloca
            // dentro de vendor-pdf e TODAS as páginas passam a importar os 580 KB
            // de jspdf/html2canvas só para pegar o helper.
            if (id.startsWith('\0') || id.includes('commonjsHelpers')) return 'vendor-react';
            if (!id.includes('node_modules')) return undefined;
            // React core — deve ser instância única em toda a app
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/react-router') ||
              id.includes('node_modules/scheduler/')
            ) return 'vendor-react';
            // Gráficos — recharts + victory-vendor + 11 pacotes d3-*
            if (
              id.includes('node_modules/recharts/') ||
              id.includes('node_modules/victory-vendor/') ||
              /node_modules\/d3-[a-z]/.test(id)
            ) return 'vendor-charts';
            // PDF/Canvas — carregado apenas na tela de Relatórios
            if (
              id.includes('node_modules/jspdf/') ||
              id.includes('node_modules/html2canvas/')
            ) return 'vendor-pdf';
            // Animações
            if (
              id.includes('node_modules/motion/') ||
              id.includes('node_modules/framer-motion/')
            ) return 'vendor-motion';
            // UI primitivos + utilitários compartilhados entre todas as rotas
            if (
              id.includes('node_modules/@radix-ui/') ||
              id.includes('node_modules/lucide-react/') ||
              id.includes('node_modules/sonner/') ||
              id.includes('node_modules/clsx/') ||
              id.includes('node_modules/tailwind-merge/') ||
              id.includes('node_modules/class-variance-authority/') ||
              id.includes('node_modules/@tanstack/')
            ) return 'vendor-ui';
          },
        },
      },
    },
  };
});
