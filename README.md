# Geladão Sul — Sistema ERP/PDV

Sistema de gestão completo para distribuidoras de bebidas. Controla vendas no balcão, pedidos de entrega, estoque, caixa, clientes e relatórios financeiros.

**Versão:** 1.0.3  
**Stack:** React 19 + TypeScript + Node.js + PostgreSQL

---

## Índice de Páginas

| Rota | Página | Descrição |
|---|---|---|
| `/` | Dashboard | Painel principal com métricas do dia |
| `/pdv` | PDV | Ponto de Venda — frente de caixa |
| `/pedidos` | Pedidos | Gestão de pedidos e entregas |
| `/vendas` | Vendas | Histórico de vendas realizadas |
| `/clientes` | Clientes | Cadastro e histórico de clientes |
| `/produtos` | Produtos | Catálogo e gestão de produtos |
| `/produtos/novo` | Formulário de Produto | Cadastro/edição completa de produto |
| `/recebimento` | Recebimento | Entrada de mercadoria no estoque |
| `/estoque` | Estoque | Consulta de nível de estoque |
| `/extrato-estoque` | Extrato de Estoque | Histórico de movimentações por produto |
| `/caixa` | Caixa | Abertura, fechamento e movimentações de caixa |
| `/relatorios` | Relatórios | Análises financeiras e exportação PDF |
| `/consumo` | Consumo Interno | Registro de consumo interno e perdas |
| `/taxas-cartao` | Taxas de Cartão | Configuração e resumo de taxas |
| `/configuracoes` | Configurações | Dados da empresa, categorias, integrações |
| `/autorizacoes` | Autorizações | Log imutável de ações autorizadas por gerente |
| `/catalogo` | Catálogo Público | Vitrine de produtos para clientes (sem login) |
| `/atacado` | Catálogo Atacado | Tabela de preços atacado com pedido via WhatsApp |
| `/promo-flyer` | Flyer Promocional | Gerador de imagem de oferta para WhatsApp |

---

## Páginas em Detalhe

### Dashboard (`/`)

Painel de controle com resumo do dia atual vinculado ao caixa aberto.

**Métricas exibidas:**
- Vendas do caixa (faturamento do dia)
- Total de pedidos do caixa
- Lucro estimado do caixa
- Ticket médio por venda
- Saldo atual do caixa (entradas − saídas)
- Melhor produto do dia
- Total de produtos cadastrados
- Alertas de estoque baixo

**Gráficos:**
- Vendas por hora (barras) — mostra o pico de movimento ao longo do dia
- Mais vendidos do caixa (ranking com barras de progresso)
- Lista de estoque baixo com link direto para a página do produto

**Comportamento por perfil:**
- Operador de estoque vê painel simplificado focado em produtos e estoque
- Administrador/gerente vê todas as métricas financeiras
- Quando o caixa está fechado, exibe banner de alerta com botão "Abrir Caixa"

---

### PDV — Ponto de Venda (`/pdv`)

Tela principal de atendimento no balcão. Otimizada para uso rápido com teclado e touch.

**Busca de produtos:**
- Pesquisa por nome, código interno ou código de barras
- Navegação por categorias (abas horizontais)
- Grade virtualizada de produtos com imagem, preço e estoque
- Atalho de teclado: `F2` foca no campo de busca

**Adição ao carrinho:**
- Clique simples no produto → adiciona ao carrinho
- Produto pesável → abre modal para digitar peso em kg ou gramas
- Produto em kit → expande itens do kit automaticamente
- Camadas de preço: Varejo / Atacado / Atacarejo / Caixa/Fardo (selecionável)

**Edição rápida de produto (sem sair do PDV):**
- Clique com botão direito em qualquer produto → menu de contexto
- Opção "Editar produto" → modal com campos: nome, preços, custo, estoque, promoção
- Simulador de margem em tempo real: mostra margem % e lucro unitário por faixa de preço

**Carrinho:**
- Ajuste de quantidade com `+` / `−`
- Remoção de item individual
- Desconto global (valor fixo ou %)
- Taxa de entrega (manual ou calculada por distância do cliente)
- Associação de cliente com busca por nome/telefone

**Finalização de venda:**
- Atalho: `F8` → abre tela de pagamento
- Formas: Dinheiro, Pix, Débito, Crédito, Crédito Parcelado, Fiado (crédito do cliente)
- Pagamento dividido em múltiplas formas
- Cálculo automático de troco para pagamentos em dinheiro
- Taxa de cartão aplicada automaticamente conforme configuração

**Pedidos:**
- `F7` → salvar como pedido/pré-venda em vez de fechar a venda imediatamente
- Pedido recebe nome, endereço e forma de pagamento prevista

**Impressão:**
- Comprovante térmico via browser, Bluetooth ou USB Serial
- Auto-impressão configurável nas configurações do sistema

**Segurança:**
- Cancelamento de venda requer autorização de gerente (modal com senha)

---

### Pedidos (`/pedidos`)

Gestão da fila de pedidos de entrega e pré-vendas.

**Funcionalidades:**
- Lista de pedidos com status: `Pendente → Confirmando → Preparando → Despachado → Concluído`
- Filtros por status, data e fonte (Local / iFood / Zé Delivery)
- Fixar pedido no topo da fila com pin
- Cancelar pedido (com confirmação)
- Registrar pagamento de pedido (forma e valor)
- Imprimir comprovante de pedido (HTML térmico)
- Atualizar status com um clique
- Pedidos externos (iFood, Zé Delivery) marcados com badge de origem

---

### Vendas (`/vendas`)

Histórico completo de todas as vendas realizadas.

**Funcionalidades:**
- Listagem com filtros: período, cliente, forma de pagamento, operador
- Busca por produto dentro das vendas
- Ver detalhes completos de cada venda (itens, preços, forma de pagamento)
- Processar devolução/troca:
  - Selecionar itens a devolver
  - Escolher forma de estorno (dinheiro, crédito para o cliente, troca por outro produto)
  - Estoque reintegrado automaticamente
- Excluir venda (requer autorização de gerente)
- Imprimir comprovante de venda ou devolução

---

### Clientes (`/clientes`)

Cadastro de clientes com histórico de compras e sistema de crédito.

**Funcionalidades:**
- Cadastrar novo cliente: nome, telefone, CPF/CNPJ, endereço, limite de crédito
- Editar dados cadastrais
- Excluir cliente
- Busca por nome ou telefone
- Ver histórico de compras do cliente com total gasto
- Saldo de crédito disponível (usado para pagamento "Fiado" no PDV)
- Abrir WhatsApp direto pelo telefone cadastrado

---

### Produtos (`/produtos`)

Catálogo de produtos com gestão completa de preços, embalagens e estoque.

**Listagem e filtros:**
- Busca por nome ou código
- Filtro por categoria, unidade, status (ativo/inativo/promoção)
- Ordenação por nome, preço, estoque

**Cadastro/edição de produto:**
- Nome, código, código de barras, categoria, unidade
- Múltiplas camadas de preço: Varejo, Atacado (com quantidade mínima), Atacarejo, Caixa/Fardo
- Preço de custo e cálculo de margem de lucro
- Preço promocional com ativação/desativação independente
- Configuração de embalagem: tipo (Unidade/Fardo/Caixa/Maço), quantidade por embalagem
- Produto pesável: ativa venda por kg, define preço por kg e peso da embalagem em gramas
- Kit/bundle: associar produtos filhos com quantidade
- Foto do produto (upload de arquivo ou URL externa)
- Status ativo/inativo (produto inativo não aparece no PDV)

**Gestão de estoque:**
- Histórico de entradas de mercadoria (compras) por produto com custo e data
- Excluir registro de compra do histórico
- Zerar estoque de todos os produtos de uma vez (com confirmação)

**Impressão:**
- Gerar folha A4 com foto, nome e preço do produto para vitrine ou encarte

---

### Formulário de Produto (`/produtos/novo` e `/produtos/:id`)

Tela dedicada de cadastro e edição avançada de produto.

**Funcionalidades:**
- Todos os campos do produto organizados em seções colapsáveis
- Configuração avançada de embalagens (`packagesConfig`): múltiplos tipos de embalagem por produto
- Adicionar entrada de estoque durante o cadastro (com custo e data de recebimento)
- Upload de imagem com preview em tempo real
- Alteração de unidade base com recálculo automático dos campos relacionados
- Salvar e continuar editando, ou salvar e voltar à lista

---

### Recebimento (`/recebimento`)

Entrada rápida de mercadoria no estoque com atualização de custo.

**Funcionalidades:**
- Busca de produto por nome ou leitura de código de barras
- Adicionar múltiplos produtos em uma lista de recebimento
- Para cada produto: quantidade recebida, custo unitário por pacote, data de entrada
- Confirmar recebimento em lote:
  - Estoque de cada produto incrementado automaticamente
  - Custo de compra registrado no histórico (`PurchaseRecord`)
  - Preço de custo do produto atualizado se configurado

---

### Estoque (`/estoque`)

Consulta do nível atual de estoque de todos os produtos.

**Funcionalidades:**
- Lista todos os produtos com quantidade em estoque
- Exibe em unidades ou kg (para produtos pesáveis)
- Indicador visual de nível: verde (normal), amarelo (baixo), vermelho (crítico/zerado)
- Filtro por categoria e nível de alerta
- Ordenação por estoque ascendente (mostra os críticos primeiro)

---

### Extrato de Estoque (`/extrato-estoque`)

Histórico paginado de todas as movimentações de estoque de um produto.

**Funcionalidades:**
- Selecionar produto por busca de nome
- Ver todas as entradas (recebimentos) e saídas (vendas, consumo interno) com data e quantidade
- Navegação paginada pelo histórico
- Saldo acumulado calculado ao longo do tempo

---

### Caixa (`/caixa`)

Controle completo do caixa diário com rastreabilidade imutável.

**Abertura de caixa:**
- Informar saldo inicial (troco disponível em caixa)
- Registra operador responsável pela abertura

**Movimentações durante o dia:**
- Entrada manual (sangria reversa, recebimento avulso)
- Saída manual (sangria, despesa operacional, retirada)
- Cada movimentação exige motivo descritivo

**Fechamento de caixa:**
- Informar contagem física do dinheiro em caixa
- Sistema calcula diferença entre esperado e contado (sobra/falta)
- Resumo por forma de pagamento: Pix, Dinheiro, Débito, Crédito
- Lucro separado por tipo de venda: Varejo / Atacado / Fardo
- Movimentações nunca são deletadas — cancelamentos geram estorno (`reversalOf`)

**Histórico de caixas:**
- Lista de fechamentos anteriores com data, operador, total de vendas e resultado
- Imprimir relatório de fechamento: resumo financeiro, lista de vendas, ou ambos
- Limpar histórico da visualização local (dados preservados no banco)

---

### Relatórios (`/relatorios`)

Análises financeiras com filtros por período e exportação PDF.

**Aba Resumo Financeiro:**
- Total de vendas, lucro bruto, ticket médio no período selecionado
- Gráfico de barras: vendas por dia
- Breakdown por forma de pagamento com percentuais

**Aba Vendas por Produto:**
- Ranking dos produtos mais vendidos (quantidade e valor faturado)
- Filtro adicional por categoria

**Aba Fluxo de Caixa:**
- Todas as entradas e saídas de caixa no período
- Saldo final calculado

**Aba Consumo Interno:**
- Produtos retirados para uso interno com custo estimado de perda

**Aba Histórico de Compras:**
- Entradas de mercadoria com custo total investido no período

**Filtros globais:**
- Período: data de início e data de fim
- Forma de pagamento
- Operador responsável

**Exportação:**
- Gerar PDF completo do relatório com todos os dados filtrados (usando jsPDF)

---

### Consumo Interno (`/consumo`)

Registro de produtos retirados do estoque para uso interno, sem gerar venda.

**Funcionalidades:**
- Busca e seleção de múltiplos produtos
- Definir quantidade e motivo (uso interno, degustação, perda, avaria)
- Registrar consumo: débita do estoque e gera registro de `InternalConsumption`
- Histórico de consumos anteriores com data, itens e operador
- Editar registro existente (reajusta estoque)
- Excluir registro (estoque reintegrado)
- Converter consumo em venda no PDV (para cobranças retroativas de uso)

---

### Taxas de Cartão (`/taxas-cartao`)

Configuração das taxas cobradas pelas maquininhas e resumo do caixa atual.

**Configuração:**
- Taxa de débito: percentual ou valor fixo por transação
- Taxa de crédito à vista: percentual ou valor fixo
- Taxa de crédito parcelado: por número de parcelas (2x, 3x, ..., 12x)
- Salvar e aplicar a todas as vendas futuras

**Resumo do caixa aberto:**
- Total pago em taxas por modalidade (Débito, Crédito, Parcelado)
- Quantidade de transações e valor bruto por modalidade
- Valor líquido após dedução das taxas

---

### Configurações (`/configuracoes`)

Central de configuração de todas as preferências do sistema.

**Dados da empresa:**
- Nome comercial, CNPJ, endereço, telefone
- Logo da empresa (upload, exibido no comprovante e catálogo)
- Senha do gerente para autorizações sensíveis

**Catálogo online:**
- Ativar/desativar catálogo público (`/catalogo`)
- Labels personalizáveis por camada de preço (ex.: "Varejo", "Distribuidor", "Revenda")

**Entrega:**
- Habilitar/desabilitar módulo de entrega no PDV
- Coordenadas GPS da loja (latitude/longitude para cálculo de distância)
- Faixas de distância com valor de frete por faixa (ex.: 0–3 km → R$ 5,00)
- Horários de funcionamento por dia da semana

**Formas de pagamento:**
- Ativar/desativar cada forma aceita no PDV (Pix, Dinheiro, Débito, Crédito, etc.)

**Impressão:**
- Modo: Browser (impressão via sistema) / Bluetooth / USB Serial
- Auto-impressão ao finalizar venda

**Categorias de produtos:**
- Adicionar, renomear e excluir categorias

**Unidades de medida:**
- Adicionar, renomear e excluir unidades (ex.: UN, CX, FD, KG)

**Zona de perigo:**
- Apagar todos os produtos do catálogo (requer confirmação em duas etapas)

---

### Autorizações (`/autorizacoes`)

Log imutável de todas as operações que exigiram senha de gerente.

**Funcionalidades:**
- Listagem completa com: data/hora, operador solicitante, gerente autorizador, tipo de ação, tela de origem
- Busca por qualquer campo (operador, ação, data, local)
- Registros de somente leitura — nenhum pode ser deletado
- Exemplos de ações registradas: cancelamento de venda, exclusão de produto, fechamento forçado de caixa

---

### Catálogo Público (`/catalogo`)

Vitrine de produtos para clientes finais — **não exige login**.

**Funcionalidades:**
- Grid de produtos com foto, nome e preço de varejo
- Filtro por categoria e busca por nome
- Clique no produto → modal com foto ampliada e detalhes
- Carrinho de compras com ajuste de quantidade
- Enviar pedido via WhatsApp (gera mensagem formatada com itens, quantidades e total)
- Exibe somente produtos com estoque disponível e catálogo ativo

---

### Catálogo Atacado (`/atacado`)

Tabela de preços para compradores no atacado — **não exige login**.

**Funcionalidades:**
- Tabela de produtos com preço atacado e preço de caixa/fardo lado a lado
- Filtro por categoria e busca por nome
- Adicionar ao carrinho com seleção de embalagem (unidade ou fardo)
- Ajustar quantidade por item
- Enviar pedido completo via WhatsApp (mensagem formatada com lista e total)

---

### Flyer Promocional (`/promo-flyer`)

Gerador de imagem de oferta para divulgação nas redes sociais e WhatsApp.

**Funcionalidades:**
- Selecionar um ou múltiplos produtos da lista do catálogo
- Preview em tempo real do flyer com foto e preço de cada produto selecionado
- Gerar imagem PNG do flyer
- Download da imagem gerada
- Compartilhar diretamente no WhatsApp com mensagem

---

## Arquitetura Técnica

### Frontend

- **React 19** + **React Router 7** + **Vite 6**
- **Tailwind CSS 4** + **Radix UI** (componentes acessíveis e sem estilo imposto)
- **TanStack Virtual** — virtualização da grade de produtos no PDV (suporta 1 000+ itens sem travamento)
- **Recharts** — gráficos no Dashboard e Relatórios
- **Motion (Framer)** — animações de transição entre estados
- **Service Worker (Workbox)** — precache de todos os assets estáticos; após a 1ª abertura, carregamento quase instantâneo mesmo em conexão lenta

### Backend

- **Node.js + Express 4** + **Socket.io 4**
- **Prisma 5 ORM** + **PostgreSQL**
- Push em tempo real via `data:push` (Socket.io) — atualiza dados sem polling para modelos simples (produto, cliente, categoria, usuário, configurações)
- Cache de sync/fast aquecido no startup — primeira resposta já servida do cache

### Segurança

- RBAC: perfis (`Role`) com permissões granulares por tela
- Sessões com TTL de 24 h persistidas na tabela `Session`
- Override de gerente: hash SHA-256 comparado com senha salva
- Log imutável de autorizações (`AuditLog`)
- Rate limiting no login: 5 tentativas falhas → bloqueio de 5 minutos

---

## Variáveis de Ambiente

```env
DATABASE_URL=postgresql://usuario:senha@host:5432/banco
GEMINI_API_KEY=          # opcional — funcionalidades de IA
```

---

## Scripts

```bash
# Desenvolvimento
npm run dev          # Inicia Vite com HMR (frontend em :5173)
node server.js       # Inicia servidor Express + Socket.io (porta 3001)

# Produção
npm run build        # Gera dist/ otimizado com Service Worker
node server.js       # Serve frontend estático + API na mesma porta
```
