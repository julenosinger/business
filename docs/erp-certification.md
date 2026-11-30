# ERP-CERTIFICATION 1.0 — Certificação integral do aplicativo

**HEAD inicial:** `5f77722` · **HEAD final:** `(commit desta fase)`

Resultado: **802 testes aprovados** (799 + 3 novos de integração) · typecheck app/servidor limpo · lint limpo ·
build de produção OK · **zero regressão**.

---

## Checklist de certificação

| # | Fluxo | Status | Evidência (testes) |
|---|---|---|---|
| 1 | Cadastro de produto (preços, custo, atacado) | ✅ Aprovado | `product-validation.test.ts`, `product-integrity.test.ts` |
| 2 | Compra sem aguardar → estoque + custo + conta a pagar + razão | ✅ Aprovado | `store-inventory.test.ts`, `fin-automation.test.ts`, `erp-certification.test.ts` |
| 3 | Compra com aguardar → remessa → recebimento total/parcial/excedente → estoque + custo + razão | ✅ Aprovado | `purchase-logistics.test.ts`, `fulfillment.test.ts`, `erp-certification.test.ts` |
| 4 | Venda (PDV) → baixa de estoque + CMV + receita + razão | ✅ Aprovado | `fin-04.1b-sales.test.ts`, `fin-scenario.test.ts`, `erp-certification.test.ts` |
| 5 | Liquidação de conta (tesouraria/registro) → baixa + razão | ✅ Aprovado | `settlement.test.ts`, `fin-04.1b.1-settlement.test.ts`, `erp-certification.test.ts` |
| 6 | Cancelamento de venda → restauração de estoque + estorno | ✅ Aprovado | `fin-04.1b.1-settlement.test.ts`, `erp-certification.test.ts` |
| 7 | Cobrança legado (transferência ERC-20) | ✅ Aprovado | `fin-04.1b.2.2b.test.ts`, `gateway-beneficiary.test.ts` |
| 8 | Cobrança Gateway direto (sem backend) + verificações | ✅ Aprovado | `gateway-direct.test.ts` |
| 9 | Cobrança comercial (`/api/payment-intents`) | ✅ Aprovado | `backend-checkout.test.ts`, `fin-04.1b.2.2b.3.test.ts`, `backend-checkout-http.test.ts` |
| 10 | Tesouraria: depósito e gasto | ✅ Aprovado | `treasury-selectors.test.ts`, `fin-04.1b.2.2a.2.test.ts`, `backend-automation.test.ts` |
| 11 | Contabilidade automática (compras, vendas, obrigações, liquidações) | ✅ Aprovado | `fin-automation.test.ts`, `accounting-ledger.test.ts`, `accounting-engine.test.ts` |
| 12 | Conciliação/recuperação (dry-run + aplicação idempotente) | ✅ Aprovado | `reconciliation.test.ts`, `purchase-reconcile.test.ts` |
| 13 | Documentos (nota/PDF com total autoritativo) | ✅ Aprovado | `note.test.ts`, `documents.test.ts` |
| 14 | Integridade (estoque, custo médio, partida dobrada, idempotência) | ✅ Aprovado | `costing.test.ts`, `financial-integrity.test.ts`, `duplicates.test.ts`, `erp-certification.test.ts` |
| 15 | Persistência/localStorage `gbos:v1` compatível | ✅ Aprovado | `accounting-cashbook.test.ts` (backup), `store-undo.test.ts` |
| 16 | Mainnet exclusiva (sem Testnet operacional) | ✅ Aprovado | `environment-isolation.test.ts`, `network-theme.test.ts` |

## Testes de integração adicionados

`tests/erp-certification.test.ts` (novo) — 3 testes de ponta a ponta usando o **Store real**:

1. **Compra (aguardar) → recebimento parcial → recebimento total → venda → liquidação → razão balanceado.**
2. **Compra sem aguardar → estoque + custo + razão balanceado.**
3. **Venda → cancelamento → restauração de estoque + razão balanceado.**

Cada um valida, além do fluxo, a **partida dobrada** (`trialBalance(...).balanced === true`) e a coerência do
estoque/custo.

## Relatório de certificação

- **Contagem final de testes:** 802 (aumento de 3).
- **typecheck (app + server):** limpo.
- **lint:** limpo.
- **build de produção:** OK.
- **Fluxos certificados:** 16 (tabela acima).
- **Issues encontradas:** nenhuma regressão.

### Nota (comportamento documentado, não é bug)

No fluxo de **compra com recebimento parcial**, o lançamento `purchase.recorded` reconhece a **obrigação da
compra pelo valor total** na primeira baixa (quando `stockPosted` passa a `true`), enquanto o estoque físico
entra gradualmente (a cada recebimento parcial). O razão permanece **balanceado** em todas as etapas e, após o
recebimento total, o estoque contábil e o físico coincidem. Trata-se de uma simplificação já existente do
motor contábil — preservada conforme a regra de não alterar comportamentos.

## Zero regressão

- Suíte completa verde (todos os testes anteriores + 3 novos).
- Nenhum fluxo alterado: a certificação apenas verificou e acrescentou testes.
- Dados locais (`gbos:v1`) permanecem compatíveis.

## Rollback

`git revert` dos commits desta fase (apenas adição de testes e documentação; nenhuma mudança de comportamento).
