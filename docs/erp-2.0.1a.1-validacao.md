# ERP 2.0.1A.1 — relatório de validação

**Aprovação parcial.** O RPC oficial confirmou o depósito histórico de 0,400274 USDC. A leitura do recibo e o reprocessamento em cópia descartável preservaram o caixa comercial e os quatro lançamentos originais. A cobertura de ponta a ponta dos serviços Bun no Preview e a avaliação no dispositivo do proprietário permanecem pendentes.

## Versão e reprodução

- Branch de trabalho `work/erp-2.0.1a.1-integrity`, criada da árvore limpa de `work/erp-2.0.1a-ledger-integrity`.
- HEAD inicial `62315e3cc98f03556d8c9cfa056a7d399f6d9e01`. HEAD final do código e dos testes `572c7b879931c18324d870e6c1ae639499eeb88f`. Árvore Git verificada `5a7e2023e1f974fe380200d7d44cd7ebbeb69e95`. Os commits seguintes documentam os resultados e acrescentam a reprodução opcional da leitura pública do recibo. Para obter o HEAD publicado da entrega, execute `git ls-remote origin refs/heads/work/erp-2.0.1a.1-integrity`.
- A PR de validação usa a branch anterior como base. O Preview público da Cloudflare acompanha a branch. [Abrir o ERP para validação](https://work-erp-2-0-1a-1-integrity.global-business-os-746.pages.dev). Os comentários dos provedores identificam o build e o commit. [PR #2](https://github.com/julenosinger/business/pull/2)
- Backup de referência identificado pelo SHA-256 `43990700eec5987d739d3844f9d6f29536253ca7bd0aecde8b3988cecaf11ad8`. Os ensaios usam cópias descartáveis. O JSON empresarial não integra este repositório.

| Verificação | Baseline | Entrega |
|---|---:|---:|
| Suíte Bun, arquivos | 79 | 81 |
| Testes aprovados | 807 | 828 |
| Falhas | 0 | 0 |
| Asserções executadas | 3025 | 3169 |
| Typechecks da aplicação e do servidor | passaram | passaram |
| Lint e build Vite de produção | passaram | passaram |
| Chromium, 1366 e 390 px | referência da fase anterior | seis módulos, navegação, refresh, PT/EN e temas aprovados |
| Chromium com cópia do backup | — | recuperação de abertura e sincronização de entrega aprovadas |

O Vite manteve o aviso sobre chunks maiores que 500 kB. Os testes React também emitem avisos de configuração de `act` presentes no baseline. A contagem acima corresponde ao comando de testes do repositório. As verificações no navegador e no arquivo real foram executadas separadamente.

```sh
bun install --frozen-lockfile
bun run test
bun run lint
bun run typecheck
bun run typecheck:server
bun run build
bun scripts/check-erp-a1-backup.ts "$ERP_A1_BACKUP"
# Consulta pública opcional, somente leitura, sem carteira
bun scripts/check-erp-a1-backup.ts "$ERP_A1_BACKUP" --arc-rpc
CHROMIUM_PATH="$CHROMIUM_PATH" ERP_A1_BACKUP="$ERP_A1_BACKUP" python scripts/erp-ledger-browser.py
```

O último comando requer Playwright para Python, Chromium e o caminho local do backup. No modo offline, o navegador de teste intercepta todas as chamadas externas. O modo opcional de RPC consulta a rede, verifica o recibo e simula o lançamento da diferença em memória. A suíte do watcher usa recibos sintéticos em um cliente de leitura.

## Auditoria e evidência por gate

| Gate | Causa, alteração e comprovação |
|---|---|
| A · Baseline | A implementação parte dos dois commits da 2.0.1A. A suíte completa, os dois compiladores, o lint e o build passaram antes das edições. |
| B · Estoque inicial | O formulário desmarcava a classificação de abertura por padrão. Agora o cadastro de saldo inicial usa a classificação de abertura, que o operador pode desmarcar para outra origem. O movimento elegível guarda quantidade, moeda e custo original. O evento debita 1200 e credita 3900. Para o legado, a conciliação apresenta o movimento e solicita documento, custo histórico, moeda e autorização. O motor verifica período, vínculos, possível abertura prévia e idempotência. Alterar o custo atual do produto não comprova o custo de abertura. |
| C · Recebimento | O watcher antigo detectava uma transferência para o contrato e a baixa chegava ao adaptador sem marca de verificação. No backup, o evento ficou pendente às 01:20:01 UTC, foi lançado após revisão às 01:22:44 UTC e a flag Treasury mudou às 01:22:56 UTC. A liquidação vinculada usa o adaptador de contas. A suíte reproduz o crédito com Treasury desativado. O watcher lê o bloco finalizado, o recibo bem-sucedido e o bloco canônico, valida o evento Deposited do GatewayWallet e o Transfer correspondente do token. Confere rede, beneficiário, remetente, valor, bloco inicial e cobrança. O Store faz a baixa, vincula caixa e razão e retoma falhas contábeis pelo mesmo recibo. A revisão manual da interface não substitui a leitura da rede. |
| D · Venda | Antes do crédito, 1100 recebe o débito de 0,40. O crédito vai para 4000. O CMV debita 5000 em 0,20 e credita 1200. A baixa comprovada transfere 0,40 de 1100 para 1020. O teste compara os saldos antes e depois. |
| E · Adiantamentos | A saída comprovada de 1,00 debita 1300 e credita 1020. O recebimento apropria de 1300 para 1200 o valor da quantidade aceita. A operação também passou pelos testes anteriores de pagamento parcial e de compra recebida antes do pagamento. |
| F · Recebimento parcial | O primeiro GR de quatro unidades deixa 0,60 em 1300. O segundo GR de seis unidades zera o adiantamento. O formulário identifica a tentativa e a versão da remessa em que foi aberto. O Store rejeita reaplicação e aplica quantidades aceitas por item. Testes cobrem conferência com dois produtos, avaria e excedente. |
| G · Logística | O GR anterior atualizava somente a referência de recebimento. A transição da remessa de entrada usa a conferência acumulada por item e registra um evento de entrega. Quantidade insuficiente ou avaria impede a conclusão automática. A SHP-0001 histórica pode ser sincronizada pela conciliação sem repetir o GR. O teste no navegador compara os movimentos e lançamentos anteriores ao refresh. |
| H · Datas | O adaptador extraía o dia dos dez primeiros caracteres do timestamp UTC. O Store passa a data civil da empresa ao GR, à entrada física e ao razão. A configuração aceita fuso IANA e inicia com o fuso do navegador. O UTC permanece disponível para auditoria. O diagnóstico compara os movimentos antigos ao lançamento de competência. Há testes de virada de mês, ano, horário de verão e fusos distintos. A competência histórica registrada segue sujeita a correção autorizada. |
| I · Valores | O código da cobrança adiciona entre 100 e 999 unidades atômicas como identificador. A diferença solicitada é 274 unidades neste backup. O recibo finalizado do bloco 34015278 confirmou 400274 unidades para o depositante vinculado. Ao reproduzir o crédito, o razão atribui 400000 para liquidar a obrigação e 274 em partida vinculada, débito 1020 e crédito 2300, Recebimentos a classificar. O resultado comercial e o CMV não incorporam essa diferença. A conta transitória é acrescentada aos planos legados compatíveis. Conflito com código personalizado exige revisão. |
| J · Conciliação | São visíveis a falta de abertura, o crédito aguardando evidência, a liquidação ausente, a diferença a classificar, a competência divergente, o adiantamento residual e o recebimento logístico inconsistente. Divergências materiais dispensadas continuam visíveis. Os testes simulam falha no razão, retomada, reprocessamento e restauração. |
| K · Mainnet | Os testes conferem Arc 5042, token e GatewayWallet `0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE`, em conjunto com o depositante institucional. A configuração de redes, os contratos, o SDK de assinatura e os fluxos de envio mantêm as versões da fase anterior. |
| L · Cenário integrado | O Store reproduziu a venda, a prova do crédito, o pagamento ao fornecedor e os GRs com entrega integral e com 4 + 6 unidades. Os saldos constam abaixo. O componente PaymentWatcher retomou a leitura após falha simulada de conexão e remount. |
| M · Regressão | 828 testes passaram, incluindo os 807 casos existentes e 21 adicionais. As asserções positivas dos testes anteriores de recebimento agora usam prova independente, com novas asserções negativas para hash/revisão sem prova. A cópia do backup foi testada em Chromium com persistência após refresh. |
| N · Entrega | Branch publicada no GitHub e PR em rascunho para Preview. A decisão de merge e publicação em produção permanece com o proprietário. |

## Comparação financeira

| Indicador | Backup observado | Ensaio integrado após a correção |
|---|---:|---:|
| Estoque físico | 108 un. | 108 un. |
| Estoque operacional | 10,80 USDC | 10,80 USDC |
| Razão 1200 | 0,80 USDC | 10,80 USDC com abertura documentada |
| Receita / CMV | 0,40 / 0,20 | 0,40 / 0,20 USDC |
| Lucro bruto / líquido antes de taxas | 0,20 / 0,20 | 0,20 / 0,20 USDC |
| Fluxo comercial | −0,60 USDC | −0,60 USDC |
| Contas a receber / pagar / adiantamentos | 0 / 0 / 0 após a revisão histórica | 0 / 0 / 0 |
| Variação 1020 | −0,60 USDC no razão | −0,599726 USDC no ensaio com crédito comprovado de 0,400274 |
| Diferença identificadora | 0,000274 USDC solicitados, crédito comprovado posteriormente pelo RPC | 0,000274 USDC em 2300 até classificação |
| Remessa | pronta, com GR integral | entregue, com um único evento de entrega |

A variação da conta 1020 corresponde exclusivamente às operações do cenário. O saldo absoluto depende dos fundos anteriores e de outras movimentações da Treasury. No ensaio com o backup original, quatro lançamentos históricos foram preservados e um único lançamento de abertura foi acrescentado em memória, usando 0,10 como premissa documental do teste. O arquivo histórico não registra esse custo no movimento inicial.

## Limites e avaliação operacional

1. Abra o Preview da Cloudflare indicado acima. O Preview alternativo da Vercel requer autenticação no projeto. Use uma cópia do backup na origem do Preview. Os dados do ERP ficam no navegador, por origem. Exporte primeiro qualquer conjunto de dados que já esteja usando nessa origem.
2. Em Configurações, confirme o fuso contábil e a identidade depositante da empresa. Para reproduzir o dia 30/11 às 22:27 UTC−3 do cenário, use o fuso da empresa correspondente. Em Conciliação, confira GR-0001, SHP-0001, a divergência de competência e o movimento de 100 unidades.
3. Confira o documento original antes de autorizar a abertura histórica. No ensaio documentado de 0,10 por unidade, a prévia deve indicar débito 1200 e crédito 3900 por 10,00 USDC. Use a sincronização da entrega uma vez e confira o histórico do GR após refresh.
4. Com o aplicativo aberto e o RPC acessível, a cobrança histórica paga é reconsultada pelo hash salvo. Compare os eventos do token e do contrato, o depositante institucional, o valor e o bloco finalizado. Registre Bloqueio/Pendente se o RPC, o recibo ou a prova de crédito estiverem indisponíveis. A primeira consulta retornou HTTP 403. A repetição no RPC oficial confirmou o crédito, com `eth_chainId`, `eth_getTransactionReceipt` e leitura dos blocos canônico e finalizado. O evento Deposited tem índice 2, timestamp 01:19:47 UTC de 01/12 e bloco de hash `0xe0787aafecc5757dafd1fb2638e49d1ae121c56c33ce8571a7dce2b6814e8d8e`. A empresa ainda precisa definir a classificação definitiva dos 274 micros. [Transação na Arc](https://explorer.arc.io/tx/0x4fc10a334cc1ea51072c4d0e023c033a095ea06083c3cf8e52024c2604ccc8ba)
5. No roteiro de uma nova operação manual, confira a venda e o CMV antes da liquidação, a obrigação em 1100, o lançamento automático após o crédito e a diferença em 2300. Para a compra, confira 1300 antes da entrega e repita a conferência de 4 + 6. A automação de leitura requer o ERP aberto ou reaberto. Assinatura real, disponibilidade dos serviços externos e acesso pelo dispositivo do proprietário aguardam sua validação.
6. A consistência foi exercitada em uma instância do Store, inclusive com chamadas repetidas na mesma atualização. Edição simultânea do mesmo localStorage em abas independentes não foi certificada. A baixa contábil automática de valores em moeda diferente de USDC continua sujeita à evidência de câmbio, sem presumir equivalência monetária.

No Preview público, o HTML e o JavaScript principal responderam HTTP 200. O arquivo principal teve o mesmo SHA-256 do build local. Chromium renderizou o controle de conexão da carteira, Contabilidade, Logística e Treasury sem erro de página. A consulta GET a `/api/chat/status` devolveu a página HTML do frontend. O servidor Bun iniciado localmente com banco em memória devolveu HTTP 200 e JSON no mesmo caminho. Funcionalidades que exigem a API Bun precisam de um backend de Preview configurado para validação integral. O recebimento Gateway direto usa o RPC no navegador.

## Rollback

Para voltar ao aplicativo anterior, abra o Preview da branch 2.0.1A ou gere um Preview a partir de `62315e3cc98f03556d8c9cfa056a7d399f6d9e01`. Para incorporar o rollback ao histórico, crie outra branch e faça um commit de reversão. No Preview que recebeu dados de teste, exporte o estado antes de restaurar a cópia de referência. Uma reversão de código não desfaz pagamentos blockchain. Para lançamentos autorizados que precisem de correção, preserve o original, aplique a regra de período e use estorno ou reclassificação vinculada.

## Arquivos do commit de implementação

- `scripts/check-erp-a1-backup.ts`
- `scripts/erp-ledger-browser.py`
- `src/components/ChargeModal.tsx`
- `src/components/PaymentWatcher.tsx`
- `src/components/accounting/GeneralLedgerTab.tsx`
- `src/components/accounting/OpeningRecovery.tsx`
- `src/components/accounting/ReconciliationTab.tsx`
- `src/components/accounting/RecoveryPanel.tsx`
- `src/components/accounting/messages.ts`
- `src/components/logistics/FreightReport.tsx`
- `src/components/logistics/ReceivingPanel.tsx`
- `src/components/logistics/ShipmentDrawer.tsx`
- `src/lib/accounting/autopost.ts`
- `src/lib/accounting/chart-ops.ts`
- `src/lib/accounting/chart.ts`
- `src/lib/accounting/direct-receipt.ts`
- `src/lib/accounting/engine.ts`
- `src/lib/accounting/money.ts`
- `src/lib/accounting/opening-stock.ts`
- `src/lib/accounting/reconcile-center.ts`
- `src/lib/accounting/types.ts`
- `src/lib/analytics.ts`
- `src/lib/business-date.ts`
- `src/lib/costing.ts`
- `src/lib/format.ts`
- `src/lib/freight.ts`
- `src/lib/gateway-deposit-proof.ts`
- `src/lib/gateway-direct.ts`
- `src/lib/logistics.ts`
- `src/lib/note.ts`
- `src/lib/receiving.ts`
- `src/lib/selectors.ts`
- `src/lib/store.tsx`
- `src/lib/types.ts`
- `src/pages/Accounting.tsx`
- `src/pages/Logistics.tsx`
- `src/pages/SettingsPage.tsx`
- `src/pages/Stock.tsx`
- `tests/erp-accounting-integrity-a1.test.ts`
- `tests/erp-certification.test.ts`
- `tests/erp-payment-watcher-a1.test.ts`
- `tests/gateway-direct.test.ts`
- `tests/gateway-proof-fixture.ts`
