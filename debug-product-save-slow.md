# Debug Session: product-save-slow

- Status: OPEN
- Session ID: `product-save-slow`
- Started At: 2026-06-06

## Sintoma

- O salvamento de produtos esta lento.

## Restricoes

- Nunca apagar nada.
- Nunca perder dados.
- Nunca mexer no banco diretamente.
- Primeiro validar em ambiente de teste.

## Hipoteses Iniciais

1. O frontend esta adicionando latencia perceptivel antes de enviar o `save`, por montagem excessiva do payload ou renders extras.
2. O endpoint `PUT /api/products/:id` esta lento por fazer etapas demais mesmo em alteracoes simples.
3. O `purchaseHistory` completo esta sendo reenviado e reprocessado sem necessidade, aumentando o tempo do save.
4. A resposta final do backend e o push/socket posterior estao adicionando custo relevante apos o `upsert`.
5. O tempo percebido vem de uma combinacao entre frontend, backend e sincronizacao em tempo real, nao de um unico gargalo.

## Evidencias

- A coletar via instrumentacao de tempo no frontend e backend.

## Objetivo

- Descobrir onde esta o gargalo real do save de produto antes de propor qualquer otimizacao.
