# FIN-AUTOMATION 1.0 — Integração automática Treasury + Compras + Vendas + Contabilidade

**Objetivo:** fazer as operações principais lançarem **automaticamente no razão** quando ocorrem, de forma
segura e idempotente, sem exigir que o usuário ligue adaptadores manualmente.

## O que mudou

### 1. Adaptadores seguros ligados por padrão

Os adaptadores **`sales`**, **`purchases`** e **`payables`** agora nascem ligados (`emptyLedger`). Como o
`autoPost` só trata registros **novos ou alterados** (compara estado anterior × seguinte, keyed por ID), isso
**não** reprocessa dados históricos — nada antigo é relançado.

- `payroll`, `logistics` e `treasury` permanecem desligados (fluxos mais complexos: apropriação de salário,
  frete e depósitos pendentes que exigem confirmação).
- `cashBook` segue ligado.

### 2. Migração idempotente para dados existentes

`normalizeLedger` liga os adaptadores seguros em ledgers antigos, **exceto** quando o usuário já os alternou
explicitamente (trilha de auditoria `flag.changed`). Assim usuários atuais ganham a automação sem ter suas
escolhas anuladas e sem lançamentos em massa.

### 3. Moeda correta nas obrigações/baixas

`postObligation` e `postSettlement` passam a usar a **moeda da conta** (`a.currency ?? moeda do app`) em vez
de assumir a moeda do app. Isso corrige a inferência de moeda da migração `migrateAccountCurrencies` (uma
conta BRL não vira USDC após recarregar).

## Comportamentos garantidos

| Operação | Lançamento no razão |
|---|---|
| Compra sem “Aguardar recebimento” | `purchase.recorded` na criação |
| Compra com “Aguardar recebimento” | `purchase.recorded` ao “Marcar como recebido” |
| Venda concluída | `sale.recorded` (receita + CMV) |
| Cancelamento de venda | estorno vinculado (se já lançado) |
| Obrigação (a prazo / manual) | `payable.created` / `receivable.created` |
| Liquidação (tesouraria ou registro) | `payable.settled` / `receivable.settled` |

Idempotência: cada evento usa uma chave estável (`purchase:<id>:recorded`, `sale:<id>:recorded`,
`account:<id>:settle:<seq>`); reenvios nunca duplicam lançamento.

## Arquivos

- `src/lib/accounting/engine.ts` — `emptyLedger` (defaults) + `migrateSafeAdapters` em `normalizeLedger`.
- `src/lib/accounting/autopost.ts` — `postObligation`/`postSettlement` usam a moeda da conta.
- `src/lib/accounting/types.ts` — comentário do `LedgerFlags`.
- `tests/fin-automation.test.ts` — 9 testes novos.
- `tests/accounting-engine.test.ts`, `tests/accounting-ledger.test.ts`, `tests/profiles.test.ts` — ajustados ao novo padrão.

## Zero regressão

- Suíte completa (`bun test tests --isolate`): **780 pass, 0 fail**.
- typecheck app/servidor, lint e build de produção verdes.
- Estoque, custo médio, compras com/sem recebimento, vendas, Gateway (legado/comercial/direto), notas/PDF e
  dashboard intactos.
- Dados históricos não são reprocessados; `gbos:v1` permanece compatível.

## Rollback

`git revert` dos commits desta fase. Os adaptadores voltam a nascer desligados, sem perda de dados.
