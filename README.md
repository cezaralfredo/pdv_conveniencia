# Gelad-o-Sul-Remix

Aplicação de gestão para PDV, produtos, clientes, pedidos, caixa e relatórios.

## Visão geral

- Frontend: React 19 + Vite
- Backend: Express + Prisma + Postgres
- Sincronização: API REST personalizada em `server.js`
- Estado global leve: `src/store/data.ts`
- Autenticação mínima baseada em `localStorage`

## Estrutura principal

- `src/` - aplicação React e páginas
- `server.js` - servidor Express com endpoints Prisma
- `prisma/` - schema do banco de dados
- `public/` - assets estáticos

## Rodar localmente

### 1. Instalar dependências

```bash
npm install
```

### 2. Configurar variáveis de ambiente

Crie um arquivo `.env` ou defina `DATABASE_URL` com sua conexão Postgres.

Exemplo:

```env
DATABASE_URL="postgresql://user:password@localhost:5432/gelado"
```

### 3. Inicializar o banco

```bash
npx prisma generate
npx prisma db push --accept-data-loss
```

### 4. Executar a aplicação

```bash
npm run dev
```

A aplicação será acessível em `http://localhost:3000`.

## Build e produção

```bash
npm run build
npm run preview
```

## Observações

- O `npm start` atual executa `prisma generate`, `prisma db push` e `node server.js`.
- O fluxo principal usa API Express/Prisma e a aplicação deve ser servida em VPS.
- Verifique `server.js` se quiser adicionar autenticação real ou proteger endpoints.
