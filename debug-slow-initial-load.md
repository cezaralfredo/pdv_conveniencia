# Debug Session: slow-initial-load

Status: OPEN

## Symptom
- Sistema lento ao abrir
- Em alguns casos nao carrega corretamente

## Scope
- Bootstrap inicial
- Tela de produtos
- Sincronizacao de dados leves e historicos

## Hypotheses
- H1: O bootstrap ainda dispara fetches pesados ou repetidos apos o sync rapido.
- H2: A tela de produtos esta gastando CPU em renderizacao e reconciliacao, mesmo quando a rede ja respondeu.
- H3: Algum evento de sincronizacao em foco/socket esta recarregando dados cedo demais e bloqueando a interface.
- H4: Existem queries sob demanda que estao sendo disparadas no mount de telas erradas, acumulando carregamento inicial.
- H5: Timeouts/AbortError estao causando tentativas repetidas ou estado inconsistente, prolongando o carregamento percebido.

## Evidence Plan
- Instrumentar bootstrap de sync leve
- Instrumentar eventos de refresh e foco
- Instrumentar mount da tela de produtos
- Medir tempo entre inicio do app, sync leve e primeira renderizacao utilizavel

## Notes
- Nenhuma regra de operador, caixa, estoque ou permissao deve ser removida.

## Evidence Collected
- Reproducao do usuario: "Travou ao abrir".
- Logs do navegador instrumentado: nao chegaram ao coletor, indicando que a instancia reproduzida nao estava executando o bundle local instrumentado.
- Build de producao:
  - `vendor-react`: 232.59 kB min / 74.34 kB gzip
  - `vendor-ui`: 118.78 kB min / 32.11 kB gzip
  - `vendor-motion`: 127.89 kB min / 42.02 kB gzip
  - `vendor-charts`: 399.28 kB min / 116.77 kB gzip
  - rota inicial autenticada carrega `Dashboard`, que importa `recharts`
- Observacao estrutural:
  - `Layout.tsx` importa `motion/react` no shell inicial autenticado
  - `App.tsx` usa `Dashboard` como rota `index`

## Interim Analysis
- H1 parcialmente sustentada: o bootstrap nao parece mais chamar `sync/all` automaticamente, mas continua sensivel ao custo do primeiro carregamento autenticado.
- H2 sustentada: existe peso relevante no cliente antes mesmo de abrir telas secundarias.
- H3 nao confirmada por runtime logs locais.
- H4 plausivel, mas a maior evidencia atual esta no bundle inicial e na rota padrao.
- H5 nao confirmada nesta sessao porque os logs do browser nao chegaram ao coletor.

## New Evidence
- Logs do ambiente publicado mostraram `POST http://127.0.0.1:7777/event net::ERR_FAILED`.
- O navegador bloqueou essas chamadas por Private Network Access/CORS ao sair de `https://geladaosul.rsetbrasil.com.br` para `127.0.0.1`.
- Isso confirma que a ausencia de logs no coletor nao era falta de execucao do codigo, mas bloqueio do browser no ambiente remoto.
- Correcao aplicada na instrumentacao: relatorio de debug agora so tenta enviar eventos em `localhost` ou `127.0.0.1`.
- O `Dashboard` deixou de importar `recharts`; a verificacao do bundle compilado nao encontrou referencia a `vendor-charts` no chunk [Dashboard](file:///c:/Users/Rafael/Desktop/Gelad-o-Sul-Remix/dist/assets/Dashboard-DiLYqKLf.js).
- O chunk `vendor-charts` continua existindo porque [Reports.tsx](file:///c:/Users/Rafael/Desktop/Gelad-o-Sul-Remix/src/pages/Reports.tsx) ainda usa graficos, o que e esperado fora da rota inicial.
