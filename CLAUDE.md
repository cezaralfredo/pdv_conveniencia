# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Sobre o Sistema

**Geladão Sul** é um sistema ERP/PDV completo para distribuidoras de bebidas, desenvolvido em TypeScript full-stack. Permite gerenciar vendas no balcão, pedidos de entrega, estoque, caixa, clientes e relatórios financeiros.

---

## Funcionalidades

### PDV — Ponto de Venda (`/pdv`)
- Busca de produtos por nome, código ou código de barras
- Múltiplas camadas de preço por produto: Varejo, Atacado, Atacarejo, Caixa/Fardo
- Produtos pesáveis vendidos por kg/grama com modal de entrada de peso
- Controle de quantidade mínima para preço atacado (`wholesaleMinQty`)
- Clientes com crédito ("Pagar Depois") e entrega com taxa por distância
- Seleção de forma de pagamento com cálculo automático de taxa de cartão
- Impressão de comprovante (térmica, Bluetooth, USB ou browser)
- Integração iFood e Zé Delivery (recebe pedidos externos)

### Produtos (`/produtos`)
- CRUD completo com categorias e unidades
- Embalagens configuráveis: Unidade, Fardo, Caixa, Maço (qty + tipo)
- Produto pesável: `isWeighted`, `pricePerKg`, `packageWeightGrams`
- Kits (bundles): `isKit`, `kitItems[]`
- Histórico de compras e rastreamento de custo
- Preço promocional com ativação/desativação (`promoPrice`, `promoActive`)
- Importação em lote (Firebase ou JSON)

### Estoque (`/estoque`) e Recebimento (`/recebimento`)
- Níveis de estoque em tempo real (unidades ou kg para pesáveis)
- Entrada de mercadoria com custo por pacote e atualização de preço de custo
- Alertas de estoque baixo

### Pedidos (`/pedidos`)
- Pré-venda e pedidos de entrega criados no PDV ou recebidos de integrações
- Status: `pending → confirming → preparing → dispatched → completed`
- Rastreamento de pagamento por pedido
- Comprovante de pedido para impressão/WhatsApp

### Caixa (`/caixa`)
- Abertura/fechamento com saldo inicial e contagem final
- Acompanhamento em tempo real por forma de pagamento (Pix, Dinheiro, Cartão, Débito, Crédito)
- Movimentações de entrada/saída com motivo
- Rastro imutável: `CashFlow` nunca é deletado, apenas estornado (`voided + reversalOf`)
- Lucro separado por tipo de venda: Varejo / Atacado / Fardo

### Vendas (`/vendas`)
- Histórico com filtros por data, cliente, forma de pagamento
- Edição de venda e processamento de devoluções/trocas
- Geração de PDF do comprovante

### Relatórios (`/relatorios`)
- Resumo diário de vendas e lucro
- Análise por categoria, forma de pagamento e cliente
- Movimentação de estoque

### Clientes (`/clientes`)
- Cadastro com histórico de compras e crédito disponível
- Integração com endereço para cálculo de frete

### Configurações (`/configuracoes`)
- Dados da empresa: nome, CNPJ, endereço, telefone, logo
- Labels das seções de preço (personalizáveis)
- Taxas de cartão por modalidade (débito, crédito, parcelado) em % ou valor fixo
- Configuração de entrega: habilitado, faixas de distância, coordenadas da loja
- Impressão: modo (browser/bluetooth/usb), auto-impressão
- Embalagens globais: configuração padrão de pacotes para todos os produtos

### Catálogos públicos (sem autenticação)
- `/catalogo` — catálogo varejo com imagens e preços
- `/atacado` — tabela de preços atacado com carrinho e envio de pedido via WhatsApp

### Segurança e Auditoria
- RBAC: roles com permissões granulares por tela
- Override de gerente para operações sensíveis (requer senha do gerente)
- Log imutável de autorizações (`/autorizacoes`)
- Sessões de 30 dias (janela deslizante) persistidas no banco, em cookie HttpOnly

---

## Frontend

**Stack**: React 19, React Router 7, Vite 6, Tailwind CSS 4, Radix UI, Lucide React, Sonner (toasts), Recharts (gráficos), Motion (animações), TanStack Virtual (listas longas).

### Estrutura de páginas

Todas as rotas privadas são lazy-loaded (`React.lazy`) dentro de `<PrivateRoute>` em [src/App.tsx](src/App.tsx). Rotas públicas (`/catalogo`, `/atacado`) ficam fora do guard.

```
src/
├── App.tsx               # Router, PrivateRoute, lazy imports
├── pages/                # Uma página por rota
├── components/
│   ├── Layout.tsx        # Sidebar + topbar para rotas autenticadas
│   └── ErrorBoundary.tsx # Captura erros por página
├── hooks/
│   └── useDataSync.ts    # Assina eventos de window para reatividade
├── store/
│   └── data.ts           # Estado global, tipos, API layer
└── lib/
    ├── utils.ts          # Formatação BRL, helpers de display
    ├── print.ts          # Geração de comprovante HTML para impressão
    └── weight.ts         # Cálculos de peso/kg
```

### Estado global e reatividade

**`src/store/data.ts`** é a peça central do frontend. Contém:
- Todos os tipos TypeScript (`Product`, `Sale`, `Order`, `CashRegister`, `CashFlow`, `User`, `Role`, …)
- AppState em memória (única fonte de verdade — sem localStorage; a sessão vive no cookie HttpOnly `geladao_sid` e é restaurada por `/api/auth/me`)
- `apiFetch()` — wrapper de todas as requisições (manda o cookie e, quando houver, o header `X-Session-Id` — usado pelo app desktop/Android)
- Getters (`getProducts()`, `getSales()`, …) e mutators (`saveProduct()`, `addSale()`, …)
- `initializeDataPolling()` / `stopDataPolling()` — chamados uma vez em `App.tsx`

Componentes se inscrevem a eventos via **`useDataSync(events[], callback)`**. O store dispara esses eventos após cada sync com o servidor. Nenhum componente chama a API diretamente.

```
React component
  └─ useDataSync(['productsUpdated'], callback)
       └─ store/data.ts  (in-memory AppState)
            ├─ Socket.io push   → 'data:push' (registro completo, só para sessões logadas)
            │                     ou 'data:changed' (só o nome do modelo, conexões públicas)
            └─ HTTP polling     → GET /api/sync/fast a cada 30 s (fallback; após o 1º sync usa ?light=1)
```

### Tipos-chave

| Tipo | Campos importantes |
|------|--------------------|
| `Product` | `sellPrice`, `wholesalePrice`, `atacarejoPrice`, `boxPrice`, `wholesaleBoxPrice`, `boxQuantity`, `boxType`, `isWeighted`, `pricePerKg`, `packageWeightGrams`, `packagesConfig` (JSON) |
| `SaleItem` | `quantity`, `price`, `isBox`, `boxQuantity`, `isWeighted`, `weightGrams` |
| `Order` | `status`, `source` ('local'/'ifood'/'ze'), `externalId` |
| `CashFlow` | `voided`, `voidedAt`, `reversalOf` — imutável |
| `Permission` | `'dashboard'\|'pdv'\|'produtos'\|'clientes'\|'pedidos'\|'caixa'\|'relatorios'\|'consumo'\|'vendas'\|'configuracoes'\|'taxas_cartao'` |

### Camadas de preço de produto

Varejo (`sellPrice`) → Atacado (`wholesalePrice`, mín: `wholesaleMinQty`) → Atacarejo (`atacarejoPrice`) → Caixa/Fardo (`boxPrice` / `wholesaleBoxPrice`, qty: `boxQuantity`, tipo: `boxType`). Produtos pesáveis (`isWeighted=true`) vendem por kg via `pricePerKg`; estoque armazenado como float em kg.

### Helpers de display (`src/lib/utils.ts`)

- `getDisplayQuantity(qty, boxQuantity, isBox, boxType)` → `"3 UNIDADE"` ou `"2 FARDO"`
- `getDisplayPrice(unitPrice, qty, boxQuantity, isBox)` → preço por caixa vs. por unidade
- `formatStockDisplay(stock, boxQuantity, isWeighted, boxType)` → label de estoque
- `parseCurrency()` / `formatCurrency()` — formatação BRL (vírgula como separador decimal)

---

## Backend

**Stack**: Node.js, Express 4, Socket.io 4, Prisma 5, PostgreSQL.

### Servidor

`server.js` é só o ponto de entrada (Express, Socket.io, arquivos estáticos, boot). O resto fica em `server/`:

```
server/
├── routes/      # *.routes.js por área; index.js registra TODAS na ordem certa
│                #   (usado também pelos testes — a ordem importa, ver comentário lá)
├── services/    # regras de negócio (estoque, kits, trocas, autorizações, nº de pedido…)
├── middleware/  # auth/RBAC (requireAuth, requirePermission), sessão, rate limit, cache
├── utils/       # constantes, crypto (scrypt), IP do cliente, formatação, Cloudflare
└── db/          # client Prisma, migrations.js (SQL extra no boot), seed
shared/          # lógica usada no front E no back (preços, taxa de cartão, totais do caixa)
```

CRUD genérico (`server/routes/crud.routes.js`, modelos em `utils/constants.js`):

| Método | Rota | Ação |
|--------|------|------|
| `GET` | `/api/{model}` | Listar todos |
| `POST` | `/api/{model}/sync` | Upsert em lote |
| `PUT` | `/api/{model}/:id` | Atualizar um |
| `DELETE` | `/api/{model}/:id` | Deletar um |

Após cada mutação o servidor faz push via `emitPush` (`server/socket.js`): sessões logadas recebem o registro (`data:push`), conexões públicas só o aviso (`data:changed`).

`GET /api/sync/fast` retorna produtos, clientes, configurações e caixa num único payload (com cache em memória) — usado no carregamento inicial.

Rotas dedicadas (checkout, caixa, estoque, devoluções, Pix, funcionários…) ficam antes do CRUD genérico. Venda finalizada passa por `POST /api/checkout` (`checkout.routes.js`) (preço recalculado no servidor, transação Serializable).

### Autenticação

- `POST /api/auth/login` → `{ sessionId, user }` + cookie HttpOnly `geladao_sid`
- Middleware `requireAuth` aceita o cookie ou o header `X-Session-Id` (memória → DB `Session`); `requirePermission('<tela>')` aplica o RBAC na API
- TTL: 30 dias com janela deslizante; sessões na tabela `Session` para sobreviver restart
- Senhas: scrypt com sal (`server/utils/crypto.js`); formatos antigos (SHA-256/texto) são aceitos e regravados no próximo login
- Rate limiting de login (`server/middleware/rateLimit.js`): 5 erros do mesmo usuário+IP → 5 min só para aquele IP; 30 erros do usuário somando IPs em 15 min → 15 min
- Override de gerente: senha validada no servidor (`POST /api/manager-auth/verify`), que devolve um token de uso único (tabela `OverrideToken`) exigido pelo checkout
- IP do cliente: `req.ip` é corrigido por `server/utils/clientIp.js` (usa `CF-Connecting-IP` só quando o salto anterior é do Cloudflare). Use sempre `req.ip`, nunca leia `X-Forwarded-For` direto
- Número de pedido: sempre por `nextOrderNumber()` (`server/services/orderNumber.js`), nunca `max + 1` na rota

### Schema do banco (Prisma)

Modelos principais em `prisma/schema.prisma`:

| Modelo | Descrição |
|--------|-----------|
| `Product` | Produtos com todos os preços, estoque, embalagens, integração iFood |
| `Sale` + `SaleItem` | Vendas finalizadas no PDV |
| `Presale` + `PresaleItem` | Pedidos/pré-vendas (PDV, iFood, Zé) |
| `CashRegister` | Abertura/fechamento de caixa |
| `CashFlow` | Movimentações financeiras (imutável — apenas estorno) |
| `Customer` | Clientes com crédito e endereço |
| `InternalConsumption` | Consumo interno / perdas |
| `User` + `Role` | Usuários com RBAC |
| `CompanySettings` | Singleton `id='company'` com todas as configurações |
| `Session` | Sessões persistidas (30 dias, janela deslizante) |
| `AuditLog` | Log imutável de ações sensíveis |
| `PurchaseRecord` | Histórico de compras por produto |
| `ProductReturn` | Devoluções e trocas |
| `Category`, `Unit` | Tabelas de referência |

---

## Variáveis de ambiente

```env
DATABASE_URL=          # String de conexão PostgreSQL (obrigatória)
APP_URL=               # URL pública (purge do Cloudflare)
CLOUDFLARE_ZONE_ID=    # opcional — purge automático do catálogo
CLOUDFLARE_API_TOKEN=  # opcional — token "Cache Purge"
BACKUP_SECRET=         # opcional — GET /api/backup com header X-Backup-Secret
SYNC_CACHE_TTL_MS=     # opcional — padrão 300000
```

Firebase (`VITE_FIREBASE_*`) só é necessário para o script de importação `importar_dados.js` (o pacote `firebase` fica em devDependencies).

## Testes e validação

- `npm run lint` — type-check (`tsc --noEmit`)
- `npm test` — testes unitários + integração. As suítes de integração em `server/routes/*.test.*` usam um Postgres **de teste** em `DATABASE_URL` (criam e apagam dados — nunca apontar para produção)
- Arquivos com CRLF (Windows) e LF convivem no repo: preservar a quebra de linha existente ao editar
