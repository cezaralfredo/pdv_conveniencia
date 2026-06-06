# Debug Session: post-deploy-refresh-empty

- Status: OPEN
- Session ID: `post-deploy-refresh-empty`
- Started At: 2026-06-06

## Sintoma

- Depois do deploy, ao atualizar a pagina (F5 / refresh), o sistema fica sem carregar dados (cards zerados / listas vazias).

## Hipoteses (falsificaveis)

1. A sessao (X-Session-Id) nao esta sendo enviada apos refresh, entao as APIs respondem 401/redirect e o app zera os dados.
2. O `fast sync` (`/api/sync/fast`) esta falhando/timeout/erro apos refresh e `_dataReady` sobe antes dos dados serem aplicados.
3. Um evento de sync posterior (socket/polling) sobrescreve o estado com arrays vazios apos o load historico (regressao semelhante ao caso do historico de caixa).
4. Existe cache mismatch de build (JS antigo vs API nova), causando erro silencioso em parse/json e impedindo reidratacao.
5. A tela `Dashboard` esta montando com estado vazio e nao recebe os eventos `*Updated` esperados apos refresh.

## Evidencias

- A coletar via instrumentacao + reproducao controlada (refresh apos login).

## Plano imediato

- Instrumentar `src/store/data.ts` e `src/pages/Dashboard.tsx` para reportar: sessao, status de fetch, contagens do estado, e ordem de eventos.
- Reproduzir localmente (dev server) e coletar logs via Debug Server.

## Fix em andamento (defensivo)

- Se `/api/sync/fast` falhar (nao-ok / erro de parse), o sistema agora faz um fallback automatico buscando os mesmos dados leves por rotas individuais (`/api/products`, `/api/category`, `/api/unit`, `/api/customer`, `/api/cashRegister`, `/api/companySettings`, `/api/user`, `/api/role`).
- O `/api/sync/fast` agora usa `apiFetch` com timeout e tratamento de 401 (sessao expirada).
