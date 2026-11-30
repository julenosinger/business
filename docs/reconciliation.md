# RECONCILIATION 1.0 — Conciliação automática e recuperação segura

**Objetivo:** detectar operações sem lançamento no razão (compras, vendas e liquidações) e permitir a
recuperação dos lançamentos faltantes de forma segura e idempotente, sem reprocessar o que já está lançado
e sem alterar o comportamento das operações novas (que já lançam automaticamente).

## Como funciona

### Detecção (dry-run)

`planReconciliation(data)` (em `src/lib/accounting/reconcile-missing.ts`) é **somente leitura** e lista, para
cada operação, um item com status:

- `ready` — lançamento faltante, seguro para aplicar (rascunho pronto).
- `posted` — já lançado (ignorado).
- `requires_review` — não pode ser aplicado automaticamente (aguarda recebimento, sem evidência, obrigação
  ausente ou evento rejeitado/pendente).

Cobertura:

| Tipo | Evento faltante | Observação |
|---|---|---|
| Compra | `purchase.recorded` | Reusa `planPurchaseReconciliation` (com evidência de pagamento + baixa da obrigação já paga). |
| Venda | `sale.recorded` | Receita + CMV; vínculo com entrada de caixa / conta a receber. |
| Liquidação | `payable.settled` / `receivable.settled` | Só quando a **obrigação** correspondente já está no razão. |

### Aplicação segura

`applyReconciliation(ledger, items, ctx)` só lança itens `ready`, usando as chaves de idempotência do razão
(`sale:<id>:recorded`, `purchase:<id>:recorded`, `account:<id>:settle:<seq>`). Aplicar duas vezes o mesmo item
não gera segundo lançamento (`postEvent` devolve `duplicate`).

### UI mínima

O painel **“Recuperar lançamentos faltantes”** (componente `RecoveryPanel`) aparece na aba **Conciliação** da
Contabilidade. Mostra os itens por tipo (Compra/Venda/Liquidação) com status, e o botão **“Aplicar todos os
seguros”** (aplica apenas `ready`). Ações da store: `reconcileMissing(keys)`.

## Regras de segurança

- Nada é gravado no dry-run.
- Aplicação idempotente; operações já `posted` são ignoradas.
- Operações novas não passam por aqui (já lançam automaticamente via `autoPost`).
- A recuperação altera **apenas o razão contábil** — nunca estoque, custo, status de compra/venda, saldos,
  Gateway, notas/PDF ou dashboard.
- Liquidação sem obrigação no razão fica `requires_review` (nunca gera lançamento desbalanceado).

## Arquivos

- `src/lib/accounting/reconcile-missing.ts` (novo) — detecção + aplicação (compras + vendas + liquidações).
- `src/lib/accounting/adapters.ts` — `saleEvent`/`settlementEvent` ganham `forceEnabled`/`imported` (histórico).
- `src/lib/store.tsx` — novo método `reconcileMissing`.
- `src/components/accounting/RecoveryPanel.tsx` (novo) + `ReconciliationTab.tsx` — painel na Contabilidade.
- `tests/reconciliation.test.ts` (novo) — 8 testes de detecção, aplicação e idempotência.

> Nota: o arquivo `src/lib/accounting/reconcile.ts` (conciliação do Livro-Caixa + importação histórica)
> permanece intacto; o novo módulo vive em `reconcile-missing.ts` para não conflitar.

## Zero regressão

- Suíte completa (`bun test tests --isolate`): **792 pass, 0 fail** (784 + 8 novos).
- typecheck app/servidor, lint e build de produção verdes.
- Compras, vendas, estoque, tesouraria, Gateway, recebimento parcial e automação contábil intactos.

## Rollback

`git revert` dos commits desta fase.
