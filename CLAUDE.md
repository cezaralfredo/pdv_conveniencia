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
- Sessões com TTL de 24 h persistidas no banco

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
- AppState em memória (única fonte de verdade — nunca localStorage, exceto `sessionId` + usuário atual)
- `apiFetch()` — wrapper que injeta `X-Session-Id` automaticamente em todas as requisições
- Getters (`getProducts()`, `getSales()`, …) e mutators (`saveProduct()`, `addSale()`, …)
- `initializeDataPolling()` / `stopDataPolling()` — chamados uma vez em `App.tsx`

Componentes se inscrevem a eventos via **`useDataSync(events[], callback)`**. O store dispara esses eventos após cada sync com o servidor. Nenhum componente chama a API diretamente.

```
React component
  └─ useDataSync(['productsUpdated'], callback)
       └─ store/data.ts  (in-memory AppState)
            ├─ Socket.io push   → server emite 'data:changed' → refresh pontual do modelo
            └─ HTTP polling     → GET /api/sync/all a cada 30 s (fallback de reconexão)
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

### Servidor (`server.js`)

Arquivo único. Padrão de rotas para todos os recursos:

| Método | Rota | Ação |
|--------|------|------|
| `GET` | `/api/{model}` | Listar todos |
| `POST` | `/api/{model}/sync` | Upsert em lote |
| `PUT` | `/api/{model}/:id` | Atualizar um |
| `DELETE` | `/api/{model}/:id` | Deletar um |

Após cada mutação, o servidor emite `socket.emit('data:changed', modelName)` para todos os clientes conectados.

`GET /api/sync/all` retorna todos os modelos em um único payload — usado no carregamento inicial.

### Autenticação

- `POST /api/auth/login` → `{ sessionId, user }`
- Middleware `requireAuth` valida o header `X-Session-Id` (memória → DB `Session`)
- TTL: 24 h; sessões persistidas na tabela `Session` para sobreviver restart
- Rate limiting: 5 tentativas falhas → bloqueio de 5 min
- Override de gerente: hash SHA-256 client-side comparado com `CompanySettings.managerPassword`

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
| `Session` | Sessões persistidas (TTL 24 h) |
| `AuditLog` | Log imutável de ações sensíveis |
| `PurchaseRecord` | Histórico de compras por produto |
| `ProductReturn` | Devoluções e trocas |
| `Category`, `Unit` | Tabelas de referência |

---

## Variáveis de ambiente

```env
DATABASE_URL=    # String de conexão PostgreSQL (obrigatória)
GEMINI_API_KEY=  # Google Gemini AI (funcionalidades opcionais)
```

Firebase (`VITE_FIREBASE_*`) só é necessário para o script de importação `importar_dados.js`.
