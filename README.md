# Geladão Sul — Sistema de Gestão para Distribuidoras

Sistema ERP/PDV completo desenvolvido para distribuidoras de bebidas. Gerencia vendas no balcão, pedidos de entrega, estoque, caixa, clientes, relatórios financeiros e catálogos públicos de produtos.

---

## Índice

1. [Tecnologias](#tecnologias)
2. [Instalação e Execução](#instalação-e-execução)
3. [Estrutura do Projeto](#estrutura-do-projeto)
4. [Módulos do Sistema](#módulos-do-sistema)
   - [PDV — Ponto de Venda](#pdv--ponto-de-venda)
   - [Produtos](#produtos)
   - [Estoque e Recebimento](#estoque-e-recebimento)
   - [Pedidos](#pedidos)
   - [Caixa](#caixa)
   - [Vendas](#vendas)
   - [Clientes](#clientes)
   - [Relatórios](#relatórios)
   - [Consumo Interno](#consumo-interno)
   - [Catálogos Públicos](#catálogos-públicos)
   - [Configurações](#configurações)
   - [Taxas de Cartão](#taxas-de-cartão)
   - [Autorizações de Gerente](#autorizações-de-gerente)
5. [Usuários e Permissões](#usuários-e-permissões)
6. [Arquitetura Técnica](#arquitetura-técnica)
7. [Banco de Dados](#banco-de-dados)
8. [Variáveis de Ambiente](#variáveis-de-ambiente)
9. [Deploy](#deploy)

---

## Tecnologias

| Camada | Tecnologia |
|--------|-----------|
| Frontend | React 19, React Router 7, TypeScript |
| Build | Vite 6 |
| Estilo | Tailwind CSS 4, Radix UI |
| Backend | Node.js, Express 4 |
| Tempo real | Socket.io 4 |
| Banco de dados | PostgreSQL |
| ORM | Prisma 5 |
| Desktop | Electron 42 (Windows) |

---

## Instalação e Execução

### Pré-requisitos

- Node.js 18+
- PostgreSQL

### Desenvolvimento

```bash
# 1. Instalar dependências
npm install

# 2. Criar arquivo .env
DATABASE_URL="postgresql://usuario:senha@localhost:5432/geladaosul"

# 3. Criar tabelas no banco
npx prisma generate
npx prisma db push

# 4. Iniciar frontend e backend (terminais separados)
npm run dev        # Frontend → http://localhost:3000
node server.js     # Backend  → http://localhost:3001
```

### Produção (servidor)

```bash
npm start
# Executa: prisma generate + db push + vite build + node server.js
```

### App Desktop (Windows)

```bash
npm run electron:build    # Gera instalador NSIS em dist-electron/
npm run electron:release  # Publica no GitHub Releases
```

---

## Estrutura do Projeto

```
├── src/
│   ├── App.tsx                    # Roteamento, guards de autenticação
│   ├── pages/
│   │   ├── Dashboard.tsx          # Painel inicial com resumo do dia
│   │   ├── POS.tsx                # PDV — Ponto de Venda
│   │   ├── Products.tsx           # Listagem de produtos
│   │   ├── ProductForm.tsx        # Criar / editar produto
│   │   ├── Stock.tsx              # Controle de estoque
│   │   ├── GoodsReceipt.tsx       # Entrada de mercadoria
│   │   ├── Orders.tsx             # Pedidos e pré-vendas
│   │   ├── Cashier.tsx            # Abertura/fechamento de caixa
│   │   ├── Sales.tsx              # Histórico de vendas
│   │   ├── Customers.tsx          # Cadastro de clientes
│   │   ├── Reports.tsx            # Relatórios financeiros
│   │   ├── InternalConsumption.tsx# Consumo interno / perdas
│   │   ├── Catalog.tsx            # Catálogo público varejo
│   │   ├── CatalogAtacado.tsx     # Catálogo público atacado
│   │   ├── Settings.tsx           # Configurações da empresa
│   │   ├── CardFees.tsx           # Taxas de cartão
│   │   ├── ManagerAuthLogs.tsx    # Log de autorizações
│   │   └── Login.tsx              # Tela de login
│   ├── components/
│   │   ├── Layout.tsx             # Sidebar + topbar para rotas autenticadas
│   │   ├── ErrorBoundary.tsx      # Tratamento de erros por página
│   │   ├── AdminAuthModal.tsx     # Modal de autorização de gerente
│   │   ├── ChangePasswordModal.tsx# Modal para troca de senha
│   │   └── ui/                    # Componentes base (Button, Card, Input)
│   ├── hooks/
│   │   └── useDataSync.ts         # Reatividade via eventos de window
│   ├── store/
│   │   └── data.ts                # Estado global, tipos, camada de API
│   └── lib/
│       ├── utils.ts               # Formatação BRL, helpers de display
│       ├── print.ts               # Geração de comprovante para impressora
│       └── weight.ts              # Cálculos de peso/kg
├── server.js                      # Backend Express + Socket.io + Prisma
├── prisma/
│   └── schema.prisma              # Schema do banco (14 modelos)
├── electron/
│   └── main.cjs                   # Processo principal do Electron
└── package.json
```

---

## Módulos do Sistema

### PDV — Ponto de Venda

Rota: `/pdv` · Arquivo: `src/pages/POS.tsx`

Tela principal de vendas no balcão. Permite adicionar produtos ao carrinho por nome, código ou leitura de código de barras.

**Funcionalidades:**
- Busca instantânea de produtos com filtro por categoria
- Múltiplas camadas de preço por produto:
  - **Varejo** — preço unitário padrão
  - **Atacado** — preço reduzido com quantidade mínima configurável
  - **Atacarejo** — faixa intermediária
  - **Caixa / Fardo** — preço por embalagem fechada (varejo e atacado)
- Produtos **pesáveis**: venda por kg ou grama, com modal de entrada de peso e incremento configurável
- Produtos em **kit** (bundles): preço agrupado com baixa automática dos itens do kit
- Formas de pagamento: Pix, Dinheiro, Cartão de Débito, Crédito, Crédito Parcelado, Pagar Depois (fiado)
- **Taxa de cartão** calculada automaticamente por modalidade
- **Desconto** em valor fixo ou percentual
- **Entrega**: taxa calculada por faixa de distância com base nas coordenadas da loja
- **Cliente vinculado**: acesso ao crédito disponível ("Pagar Depois")
- Impressão de comprovante (browser, Bluetooth, USB)
- Integração com **iFood** e **Zé Delivery** — recebe e processa pedidos externos

---

### Produtos

Rota: `/produtos` · Arquivos: `src/pages/Products.tsx`, `src/pages/ProductForm.tsx`

Cadastro completo de produtos com todas as configurações de preço, estoque e embalagem.

**Campos principais:**
- Código, nome, categoria, unidade, código de barras, imagem
- **Preços**: Custo, Varejo, Atacado, Atacarejo, Promoção, iFood, Caixa/Fardo (varejo e atacado)
- **Embalagens**: configuração de múltiplos tipos (Unidade, Fardo, Caixa, Maço) com quantidade por embalagem; vinculado à configuração global de embalagens da empresa
- **Produto pesável** (`isWeighted`): ativa venda por kg, define preço por kg e peso por pacote em gramas
- **Kit**: agrupa outros produtos, com preço de kit próprio e baixa individual dos componentes
- **Preço promocional**: valor alternativo com ativação/desativação independente
- **Estoque atual**: editável diretamente ou via entrada de mercadoria
- **Histórico de compras**: registro de todas as entradas com custo, fornecedor e data
- Seção de **Lucro / Margem** com preview calculado para cada camada de preço
- Importação em lote via Firebase ou arquivo JSON

---

### Estoque e Recebimento

Rotas: `/estoque` · `/recebimento` · Arquivos: `src/pages/Stock.tsx`, `src/pages/GoodsReceipt.tsx`

**Estoque:**
- Visualização em tempo real do nível de estoque de todos os produtos
- Exibição em unidades ou kg (para pesáveis)
- Alerta visual de estoque baixo

**Recebimento (Entrada de Mercadoria):**
- Registro de compras por produto: quantidade, custo unitário, fornecedor, data
- Para produtos pesáveis: entrada por pacote (Nº pacotes × gramas/pacote × custo/pacote)
- Atualização automática do custo de compra no produto
- Histórico de todas as entradas

---

### Pedidos

Rota: `/pedidos` · Arquivo: `src/pages/Orders.tsx`

Gerenciamento de pré-vendas e pedidos de entrega.

**Status do pedido:** `pendente → confirmando → preparando → saiu para entrega → concluído`

**Funcionalidades:**
- Pedidos criados no PDV ou recebidos automaticamente de integrações externas (iFood, Zé Delivery)
- Identificação da origem: `local`, `ifood`, `ze`
- Rastreamento de pagamento por pedido
- Notas e histórico de alterações de status
- Comprovante de pedido para impressão ou envio via WhatsApp
- Coluna QT exibe: `2 FARDO`, `3 UNIDADE`, `1 CAIXA` conforme tipo de embalagem

---

### Caixa

Rota: `/caixa` · Arquivo: `src/pages/Cashier.tsx`

Controle de abertura, fechamento e movimentações financeiras do caixa.

**Funcionalidades:**
- Abertura com saldo inicial informado pelo operador
- Acompanhamento em tempo real das vendas por forma de pagamento (Pix, Dinheiro, Débito, Crédito, Parcelado)
- Movimentações avulsas de entrada e saída com motivo e forma de pagamento
- Fechamento com conferência: sistema vs. contagem física
- Lucro separado por tipo: **Varejo**, **Atacado**, **Fardo**
- **Rastro imutável**: movimentações nunca são deletadas — apenas estornadas com lançamento de reversão e motivo registrado
- Histórico de caixas anteriores com totais consolidados

---

### Vendas

Rota: `/vendas` · Arquivo: `src/pages/Sales.tsx`

Histórico completo de todas as vendas realizadas.

**Funcionalidades:**
- Filtros por período, cliente, forma de pagamento e status
- Detalhamento de cada venda com itens, preços e descontos
- Edição de venda (com autorização de gerente)
- Processamento de **devoluções e trocas**: registro de itens devolvidos, itens trocados e saldo resultante
- Geração de comprovante em PDF

---

### Clientes

Rota: `/clientes` · Arquivo: `src/pages/Customers.tsx`

Cadastro de clientes com histórico de compras e crédito.

**Campos:** nome, telefone, endereço, CPF/CNPJ, avatar

**Funcionalidades:**
- Histórico de todas as compras do cliente
- Saldo de crédito disponível ("Pagar Depois")
- Contador de visitas e valor total gasto
- Endereço usado para calcular taxa de entrega no PDV

---

### Relatórios

Rota: `/relatorios` · Arquivo: `src/pages/Reports.tsx`

Relatórios financeiros e operacionais com gráficos interativos.

**Relatórios disponíveis:**
- Resumo diário de vendas e lucro
- Breakdown por forma de pagamento
- Análise de lucro por tipo de venda (varejo, atacado, fardo)
- Ranking de produtos mais vendidos
- Análise de clientes (frequência e ticket médio)
- Movimentação de estoque no período

---

### Consumo Interno

Rota: `/consumo` · Arquivo: `src/pages/InternalConsumption.tsx`

Registro de saídas de estoque que não geram receita: amostras, uso da equipe, perdas, vencimentos.

**Campos:** produto, quantidade, motivo, data, custo total.
Cada registro baixa o produto do estoque automaticamente.

---

### Catálogos Públicos

Rotas públicas — **não exigem login**.

**Varejo** — `/catalogo` · `src/pages/Catalog.tsx`
- Vitrine de produtos com imagens, preços e categorias
- Busca e filtro por categoria
- Design responsivo para celular

**Atacado** — `/atacado` · `src/pages/CatalogAtacado.tsx`
- Tabela de preços atacado com destaque para preço unitário e mínimo de compra
- Exibe preço de fardo/caixa quando configurado
- Carrinho de pedido com checkout via WhatsApp
- Badge de desconto em relação ao preço varejo
- Design diferenciado em amber/dourado

---

### Configurações

Rota: `/configuracoes` · Arquivo: `src/pages/Settings.tsx`

Painel central de configuração da empresa e do sistema.

**Seções:**
- **Dados da empresa**: nome, subtítulo, CNPJ, telefone, endereço, logo
- **Labels de preço**: personalização dos nomes das seções (ex: "Preço Balcão", "Atacado Revenda")
- **Campos de preço visíveis**: quais campos aparecem no formulário de produto
- **Embalagens globais**: configuração padrão de pacotes (Fardo, Caixa, Maço e quantidades) compartilhada entre todos os produtos
- **Entrega**: habilitar/desabilitar, faixas de km com taxa, coordenadas da loja
- **Impressão**: modo (browser / Bluetooth / USB), auto-impressão após venda
- **Integrações**: iFood e Zé Delivery (clientId, clientSecret, merchantId)
- **Senha de gerente**: senha para autorização de operações sensíveis

---

### Taxas de Cartão

Rota: `/taxas-cartao` · Arquivo: `src/pages/CardFees.tsx`

Configuração das taxas cobradas por modalidade de pagamento, aplicadas automaticamente no PDV.

| Modalidade | Tipo configurável | Exemplo |
|------------|------------------|---------|
| Débito | Percentual ou fixo | 1,5% |
| Crédito à vista | Percentual ou fixo | 2,5% |
| Crédito parcelado | Percentual ou fixo | 3,5% |

---

### Autorizações de Gerente

Rota: `/autorizacoes` · Arquivo: `src/pages/ManagerAuthLogs.tsx`

Log imutável de todas as operações que exigiram autorização de gerente ou administrador.

**Registra:** quem solicitou, quem autorizou, qual ação, método de autorização (senha de gerente ou senha própria), status (aprovado/negado), data e hora.

---

## Usuários e Permissões

O sistema usa RBAC (controle de acesso baseado em papéis). Cada usuário possui um papel (`Role`) com um conjunto de permissões.

**Permissões disponíveis:**

| Permissão | Módulo liberado |
|-----------|----------------|
| `dashboard` | Painel inicial |
| `pdv` | Ponto de Venda |
| `produtos` | Produtos, Estoque, Recebimento |
| `clientes` | Clientes |
| `pedidos` | Pedidos |
| `caixa` | Caixa |
| `relatorios` | Relatórios |
| `consumo` | Consumo Interno |
| `vendas` | Histórico de Vendas |
| `configuracoes` | Configurações + Autorizações |
| `taxas_cartao` | Taxas de Cartão |
| `editar_produto` | Edição de produto no PDV |

**Papéis padrão:** Administrador, Gerente, Vendedor, Caixa Vendedor, Estoquista.

---

## Arquitetura Técnica

### Fluxo de dados

```
Componente React
  └─ lê do store (getProducts(), getSales(), …)
  └─ useDataSync(['productsUpdated'], callback)   ← reatividade via eventos de window
       └─ src/store/data.ts   (AppState em memória — única fonte de verdade)
            ├─ Socket.io     ← server emite 'data:changed' após cada mutação
            └─ Polling HTTP  ← GET /api/sync/all a cada 30 s (fallback de reconexão)
                  └─ Express /api/*
                       └─ Prisma → PostgreSQL
```

### Estado global (`src/store/data.ts`)

Arquivo central do frontend. Contém todos os tipos TypeScript, o estado em memória, a camada de API (`apiFetch` injeta `X-Session-Id` automaticamente) e os helpers de sessão/permissão. Nenhum componente chama a API diretamente — tudo passa pelo store.

### Backend (`server.js`)

Arquivo único Express. Padrão de rotas para todos os recursos:

| Método | Rota | Ação |
|--------|------|------|
| `GET` | `/api/{model}` | Listar todos |
| `POST` | `/api/{model}/sync` | Upsert em lote |
| `PUT` | `/api/{model}/:id` | Atualizar um |
| `DELETE` | `/api/{model}/:id` | Deletar um |

Após cada mutação, o servidor emite `socket.emit('data:changed', modelName)` para todos os clientes conectados. `GET /api/sync/all` retorna todos os modelos em um único payload — usado no carregamento inicial.

### Autenticação

- Login via `POST /api/auth/login` → retorna `{ sessionId, user }`
- Sessões armazenadas no banco (`Session`) e em memória; TTL de 24 h
- Rate limiting: 5 tentativas falhas bloqueiam por 5 minutos
- Operações sensíveis requerem senha de gerente (hash SHA-256 client-side)

---

## Banco de Dados

Schema em `prisma/schema.prisma`. Modelos principais:

| Modelo | Descrição |
|--------|-----------|
| `Product` | Produtos com preços, estoque, embalagens, peso, iFood |
| `Sale` + `SaleItem` | Vendas finalizadas |
| `Presale` + `PresaleItem` | Pedidos / pré-vendas |
| `CashRegister` | Caixas abertos/fechados com totais por modalidade |
| `CashFlow` | Movimentações financeiras (imutável — apenas estorno com `reversalOf`) |
| `Customer` | Clientes com crédito e endereço |
| `InternalConsumption` | Consumo interno e perdas |
| `PurchaseRecord` | Histórico de compras por produto |
| `ProductReturn` | Devoluções e trocas |
| `User` + `Role` | Usuários com RBAC |
| `CompanySettings` | Configurações da empresa (singleton `id='company'`) |
| `Session` | Sessões persistidas (TTL 24 h) |
| `AuditLog` | Log imutável de ações sensíveis |
| `Category`, `Unit` | Tabelas de referência |

---

## Variáveis de Ambiente

```env
# Obrigatório
DATABASE_URL="postgresql://usuario:senha@host:5432/banco"

# Opcional — funcionalidades de IA
GEMINI_API_KEY="sua-chave-gemini"
```

Variáveis `VITE_FIREBASE_*` são necessárias apenas para o script de importação de dados `importar_dados.js`.

---

## Deploy

O sistema roda em um único processo Node.js que serve tanto o backend (API + Socket.io) quanto os arquivos estáticos do frontend compilados.

```bash
# Servidor (VPS/cloud)
npm start
# Acesse em: http://seu-dominio.com:3001

# Inspecionar banco de dados
npx prisma studio
```
