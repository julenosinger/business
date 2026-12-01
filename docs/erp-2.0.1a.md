# ERP 2.0.1A · Integridade do razão

**PARTIALLY APPROVED.** A suíte, o build e o ensaio com um backup existente validam o código da branch. A confirmação independente de crédito no depositor institucional e a validação operacional com comprovantes Mainnet continuam pendentes. A recuperação financeira nos dados do usuário requer autorização por lançamento.

## Identificação e rollback

- Branch `work/erp-2.0.1a-ledger-integrity`. Base limpa de `main` em `68acc39581f2fa8f21055072d61e3ec8acb7bf8b`.
- Commit de implementação testado em `6ce5baa633f0b284f5b30588c542619dffe50ed6`. O commit subsequente acrescenta este relatório e o teste de navegador reproduzível.
- O baseline tem um Git bundle verificado. A validação leu uma cópia separada do backup exportado em 30 de novembro de 2026. SHA-256 `6337c6113e30784e5f457b5d539df6813b3ec707c6285fce0d3d5b52ac390e2a`. Essa cópia corresponde à data da exportação. O armazenamento do navegador de produção não foi acessado.
- Para rollback do código, retornar à revisão base ou reverter o commit de implementação na branch. Antes de ativar uma versão ou aplicar uma correção histórica, exportar o estado **atual** pelo ERP. Preservar o histórico gerado após a exportação. Reverter o código não desfaz lançamentos financeiros. Correções contábeis posteriores devem passar por estorno vinculado em período permitido.
- Sem merge, deploy ou transação financeira real nesta execução.

## Evidências por gate

| Gate | Causa, mudança e evidência |
| --- | --- |
| A · Baseline | 801 aprovados e 1 falha em 802 testes. Build, lint e ambos os typechecks passaram. O teste de Contabilidade filtrava o mês atual e usava duas entradas fixas de novembro. O teste agora usa o mês em execução para ambas e conserva as asserções de inclusão Mainnet e exclusão dos dados históricos de outra rede. |
| B · Vendas | O Store já gerava o recebível USDC, mas o adaptador usava o método para debitar a carteira. O recebimento imediato agora depende de uma entrada de caixa vinculada. A venda pendente debita 1100, credita 4000 e reconhece o CMV. A baixa Gateway lança 1020 contra 1100. |
| C · Obrigações | O predicado anterior aceitava um evento postado com o identificador da conta. Store, motor e servidor agora consultam partidas efetivas, natureza, organização, moeda, ambiente e estornos. O motor limita baixas ao saldo e confronta identidades repetidas. O Store revalida o saldo na atualização autoritativa. Há cobertura de duas baixas na mesma atualização e de uma parcela de 0,000001 USDC. |
| D · Abertura | O cadastro criava apenas a movimentação física. O formulário permite classificar a quantidade e o custo como saldo de abertura comprovado. Só a criação gera o ajuste 1200 contra 3900, com vínculo ao produto e ao movimento. O Centro sinaliza diferenças para revisão. A conciliação do estoque total depende da identificação da moeda dos custos históricos. |
| E · Compras | A primeira transição de stockPosted apropriava o pedido inteiro. Agora cada recebimento conserva o valor da quantidade aceita, alocado pela fila de custos existente. O saldo de um pedido aguardando entrega limita o adiantamento sem gerar passivo fictício. No ensaio, um adiantamento de 7 seguido de recebimentos de 4 e 6 deixou estoque 10, adiantamento zero e fornecedor a pagar 3. A última baixa zerou o fornecedor. |
| F · Conciliação | O centro compara a origem, os débitos/créditos e a evidência com o registro operacional. Mostra divergência de natureza, falta de evidência, lançamento rejeitado e correção por estorno vinculado. Uma referência de transação sozinha não confirma a baixa. A via direta conserva a confirmação contábil humana quando a evidência institucional disponível é insuficiente. |
| G · Histórico | Para o padrão comprovado de venda USDC lançada na carteira, o painel mostra lançamento, venda, recebível, valor, contas e efeito sobre receita e CMV. A autorização produz estorno e substituição vinculada de forma atômica. Os testes cobrem período fechado, falha na segunda partida, autorização e repetição. No ensaio com a cópia do backup, 4 propostas geraram 8 partidas adicionais em memória. Replanejar gerou zero propostas. Dos itens conciliados, 7 divergências passaram a 3. Permaneceram 13 itens em revisão e 5 pendentes. Casos ambíguos e históricos sem custo comprovado seguem para revisão. |
| H · Cenário Arc | Exercitado no StoreProvider, com registro da venda e compras, evidência de teste e confirmação humana, com e sem saldo de abertura. A tabela abaixo contém os valores verificados. |
| I · Cobertura | A suíte inclui Store e componentes React, SQLite real em memória, aprovação, evidência insuficiente, pagamentos parciais, estorno, moeda divergente, período fechado, importação e remontagem. Os testes de regras passaram a constituir uma obrigação válida antes da baixa. O teste de recuperação de compra passou a verificar também a recusa de uma saída vinculada a outra origem. |
| J · Comparação | 807 aprovados, zero falhas em 79 arquivos, 3.025 asserções. Todas as 802 verificações anteriores integram a suíte. Lint, typecheck do frontend e do servidor e build de produção concluídos. Chromium percorreu seis módulos no bundle de produção, incluindo Tesouraria, PDV, compras, estoque, logística e contabilidade. Validou conciliação, atualização da página, PT/EN e troca de tema em 1366 e 390 px. O botão de carteira ganhou apresentação compacta em telas pequenas após o teste detectar rolagem horizontal. |
| K · Publicação | A branch de trabalho contém o código, os testes e o relatório. O histórico do Git fornece o diff completo e os identificadores dos commits. |

## Cenário financeiro reproduzido

Compras de 0,50 e 0,20 USDC com entrada de estoque, venda de 1,00 com CMV de 0,50 e ausência de taxas. Valores em USDC.

| Indicador | Após reconhecimento comercial | Após liquidação |
| --- | ---: | ---: |
| Receita | 1,00 | 1,00 |
| CMV | 0,50 | 0,50 |
| Lucro bruto e líquido | 0,50 | 0,50 |
| Recebível | 1,00 | 0,00 |
| Fornecedor a pagar | 0,70 | 0,00 |
| Variação Gateway | 0,00 | +0,30 |
| Variação carteira | 0,00 | 0,00 |
| Variação estoque | +0,20 | +0,20 |
| Estoque com abertura de 100 | 100,20 | 100,20 |

Fluxo final conferido pelos seletores que alimentam a DRE e o painel financeiro. Entradas de 1,00 e saídas de 0,70 produziram fluxo líquido de 0,30.

## Reprodução e limites

```sh
bun install --frozen-lockfile
bun run test
bun run typecheck
bun run typecheck:server
bun run lint
bun run build
python scripts/erp-ledger-browser.py
```

O último comando usa Python Playwright e Chromium instalado, com caminho opcional em `CHROMIUM_PATH`. O teste serve o build em loopback e bloqueia requisições externas.

O Store persiste em localStorage. A serialização no mesmo Store e a transação SQLite no backend foram exercitadas. Escritas simultâneas em abas distintas não têm garantia transacional. A representação de uma baixa Gateway em moeda diferente de USDC requer reconciliação de câmbio. O razão mantém essa baixa pendente quando não consegue representar ambas as moedas. O backup contém diferenças remanescentes e a prévia automática cobre somente classificações com origem demonstrável. O build mantém o aviso existente sobre tamanho de chunks.

Na validação Mainnet, comparar um comprovante de recebimento com valor, token, rede, depositor institucional e variação efetiva da Treasury. Confrontar pagamentos com os destinatários, recibos, contas liquidadas e saldos finais. Confirmar o GatewayWallet configurado `0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE`. Conferir à parte taxas, marca de identificação e valores em moedas diferentes. O verificador independente completo de crédito institucional pertence à fase seguinte.

## Arquivos da implementação

- `server/settle.ts`
- `src/components/Layout.tsx`
- `src/components/accounting/RecoveryPanel.tsx`
- `src/components/accounting/messages.ts`
- `src/lib/account-balances.ts`
- `src/lib/accounting/adapters.ts`
- `src/lib/accounting/autopost.ts`
- `src/lib/accounting/chart-ops.ts`
- `src/lib/accounting/chart.ts`
- `src/lib/accounting/engine.ts`
- `src/lib/accounting/obligations.ts`
- `src/lib/accounting/purchase-reconcile.ts`
- `src/lib/accounting/reconcile-center.ts`
- `src/lib/accounting/reconcile-missing.ts`
- `src/lib/accounting/reviews.ts`
- `src/lib/accounting/rules.ts`
- `src/lib/accounting/sale-repair.ts`
- `src/lib/accounting/types.ts`
- `src/lib/receiving.ts`
- `src/lib/selectors.ts`
- `src/lib/store.tsx`
- `src/lib/types.ts`
- `src/pages/Stock.tsx`
- `tests/accounting-engine.test.ts`
- `tests/accounting-environment.test.ts`
- `tests/accounting-ledger.test.ts`
- `tests/erp-certification.test.ts`
