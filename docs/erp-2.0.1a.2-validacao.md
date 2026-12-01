# ERP 2.0.1A.2 · Conciliação e recuperação operacional

**Aprovação parcial para avaliação isolada.** A interface e a função de roteamento estão no Cloudflare Pages. O serviço Bun precisa de uma origem HTTPS de Preview com volume persistente. A validação do monitor com o navegador fechado foi executada em processos Bun reais e SQLite em disco no ambiente isolado.

## Versões e publicação

| Item | Evidência |
|---|---|
| Base | `work/erp-2.0.1a.1-integrity` em `7bb550aaebc126a3dd21b243ac03feba49f2e22d`, árvore limpa |
| Branch | [work/erp-2.0.1a.2-reconciliation](https://github.com/julenosinger/business/tree/work/erp-2.0.1a.2-reconciliation) |
| HEAD do código validado | [f93993d2f8444983061130a337da10a7368ddac4](https://github.com/julenosinger/business/commit/f93993d2f8444983061130a337da10a7368ddac4) · [Preview imutável do código](https://5e7289e2.global-business-os-746.pages.dev/) |
| Histórico | `13980d4` encaminhamento da API, `be4ffea` verificação e monitor, `0feef31` recuperação no ERP. A PR registra o SHA final da entrega e a URL imutável do deployment. |
| Publicação | [Preview da branch](https://work-erp-2-0-1a-2-reconcilia.global-business-os-746.pages.dev/) · [PR em rascunho nº 3](https://github.com/julenosinger/business/pull/3) |
| Identificação | Em Preview, o campo `release` do erro de origem ausente identifica o commit do Pages. O JavaScript de entrada `index-BXyhs9ag.js` possui SHA-256 `1d764c9df515ce7989a39e9be6b7b0b1fe7b8c1230d4211b352b18dd6c966ef6`. |

## Auditoria e evidências por gate

| Gate | Causa, correção e verificação |
|---|---|
| A | O HEAD remoto e o local corresponderam ao esperado. A revisão da fase anterior abrangeu o fluxo do Store, os adaptadores, o verificador de depósito, o monitor do navegador, a fila SQLite e a máquina de estados logística. Antes das edições, 828 testes passaram, com zero falhas. Lint, build e ambos os typechecks concluíram com código 0. |
| B | O proxy do Vite só atendia desenvolvimento. O Preview anterior entregava o HTML da SPA com HTTP 200 em `/api/chat/status`. A função Pages agora encaminha `/api/*` para uma origem HTTPS configurada no servidor. Preserva autenticação, cookie da sessão e código HTTP. Uma origem ausente produz 503 JSON. Resposta HTML, redirecionamento indevido ou falha do upstream produzem 502. `/api/health` no Bun consulta SQLite e informa versão e tipo de armazenamento. Login, sessão, status e acesso administrativo foram exercitados por HTTP com um Bun local. Ainda falta o teste Pages → Bun hospedado. |
| C | A Treasury aceitava um evento ERC-20 correspondente sem verificar qual identidade recebeu crédito no contrato compartilhado. Para depósitos, o verificador cruza Transfer e Deposited. Para saídas, cruza o mint de USDC e AttestationUsed no GatewayMinter, domínio de origem, depositante, destinatário e valor. Confere chain ID real, recibo, hash e bloco finalizado. Usa o hash já registrado. Uma saída sem obrigação vinculada permanece em classificação. O vínculo econômico provém do cadastro comercial. |
| D | A recuperação usa os mesmos registros de liquidação, movimentos, recebimentos e razão. A gravação das ações históricas no navegador usa Web Locks quando disponíveis, relê o estado da empresa e grava a alteração e sua evidência juntas. O checkout do servidor usa o banco da empresa, leases versionados, chaves de efeito e transações SQLite. Baixas comerciais que já possuem efeito físico ou financeiro são preservadas. |
| E | O painel superior já tinha sincronização, mas a linha SHP-0001 abria a revisão genérica. A ação na própria linha mostra remessa, recebimento, quantidades e impacto. Antes da transição verifica empresa, direção, pedido, itens aceitos, avarias e movimentos correspondentes. Em Chromium, duas abas autorizaram a mesma recuperação. A remessa passou de pronta a entregue com um único evento, o GR-0001 e os movimentos originais. O resultado persistiu após refresh. |
| F | A linha permite abrir evidências, verificar o hash existente, recuperar lançamentos elegíveis, abrir a autorização de estoque ou revisar competência e diferença. A tela informa quando o dado disponível exige revisão. A marca de revisão com nota é preservada em divergências materiais. A classificação manual exige documentação. |
| G | O movimento inicial antigo tinha 100 unidades e não continha o custo original. A cópia de teste recebeu o custo documentado do cenário, 0,10 USDC. O razão recebeu débito 1200 e crédito 3900 de 10 USDC. A quantidade permaneceu em 108. Repetição e restauração foram verificadas. No uso real, a autorização depende de um documento efetivo. |
| H | Crédito finalizado de 400274 unidades atômicas, cobrança comercial de 400000, diferença de 274. O recebimento comercial permaneceu vinculado à venda. A diferença teve débito 1020 e crédito 2300. Uma classificação posterior exige a escolha explícita da conta e justificativa. O teste confirmou bloqueio em período fechado e idempotência. |
| I | GR-0001 tinha movimento operacional em 30/11 e lançamento em 01/12. A correção autorizada estorna na competência original e relança as mesmas linhas na competência comprovada. Datas, organização, moeda, valor, recebimento e períodos são revalidados. O teste bloqueou a correção com novembro ou dezembro fechado e verificou o vínculo de estorno com ambos abertos. |
| J | A fila SQLite existente não tinha consumidor. Tentativas novas eram gravadas com chain ID 0. O monitor usa a rede da intenção, recupera registros legados vinculados, verifica o pagador, preserva evidência e registra tentativas no histórico. O teste iniciou um Bun por HTTP, registrou uma submissão no banco descartável, encerrou o processo, iniciou dois serviços sobre o mesmo disco e reiniciou novamente. Houve uma verificação, uma baixa, dois efeitos e uma reserva consumida. A evidência veio do RPC real. Este teste representa uma cobrança do servidor de 0,400274 USDC, separada da venda histórica local de 0,40 USDC. |
| K | Arc Mainnet 5042, GatewayWallet `0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE`, RPCs, SDK e assinaturas da Treasury preservados. Os testes de rede só consultaram dados públicos. |
| L | O arquivo de referência foi lido por cópia, com SHA-256 `43990700eec5987d739d3844f9d6f29536253ca7bd0aecde8b3988cecaf11ad8`. O roteiro de navegador restaurou o arquivo pela interface de Configurações em um perfil descartável. A suíte do Store verificou compra antecipada e recebimentos de 4 + 6 unidades, com 0,60 USDC de adiantamento após a primeira entrega. |
| M | 836 testes, 0 falhas e 3217 asserções na suíte Bun, contra 828 e 0 na base. Oito testes novos cobrem proxy, HTTP, prova Gateway, concorrência, reinício, RPC indisponível, escrituração e classificação. Typechecks do app/servidor, lint e build concluídos. Chromium a 390 e 1366 px percorreu seis módulos, PT/EN, troca de tema e refresh. O build conserva avisos de tamanho de bundle já presentes na base. |
| N–O | A PR aponta para a branch da fase anterior. O commit e a identificação do Preview podem ser conferidos na PR e na resposta HTTP. A produção e os dados reais ficaram fora da publicação. |

No deployment do código validado, os dois GETs de saúde retornaram `HTTP 503`, `Content-Type: application/json` e `{"error":"backend_not_configured","service":"pages-api","release":"f93993d2f8444983061130a337da10a7368ddac4"}`. No Bun isolado, `/api/health` retornou HTTP 200 com `database=file`, `/api/chat/status` retornou HTTP 200 e o razão sem credencial retornou HTTP 401. A PR registra a nova leitura no deployment do commit de documentação.

## Comparação financeira da cópia histórica

| Indicador | Histórico restaurado | Após comprovação e abertura autorizada |
|---|---:|---:|
| Estoque físico | 108 unidades | 108 unidades |
| Estoque operacional | 10,80 USDC | 10,80 USDC |
| Conta de estoque 1200 | 0,80 USDC | 10,80 USDC |
| Receita / CMV | 0,40 / 0,20 USDC | 0,40 / 0,20 USDC |
| Lucro bruto / líquido antes de taxas | 0,20 / 0,20 USDC | 0,20 / 0,20 USDC |
| Caixa comercial líquido | −0,60 USDC | −0,60 USDC |
| Variação Gateway nos lançamentos do cenário | −0,60 USDC | −0,599726 USDC |
| Recebimento a classificar 2300 | 0 | 0,000274 USDC |
| Contas a receber / pagar / adiantamentos | 0 / 0 / 0 | 0 / 0 / 0 |

O ensaio manteve os débitos e créditos equilibrados. O histórico original contém quatro lançamentos. A verificação automática acrescentou apenas a diferença à conta 2300. A abertura e a mudança de competência exigem autorizações distintas. O exemplo de classificação econômica do teste foi aplicado a outra cópia em memória.

- Crédito da cobrança no bloco 34015278, log 2. [Transação Arc](https://explorer.arc.io/tx/0x4fc10a334cc1ea51072c4d0e023c033a095ea06083c3cf8e52024c2604ccc8ba)
- Mint do pagamento no bloco 34015933, log 3. O cadastro de Avax Alimentos no backup traz o endereço recebedor também usado pelo operador no cenário. A prova demonstra o crédito ao endereço registrado. [Transação Arc](https://explorer.arc.io/tx/0xf3fbb0cbf44d2fe7d036124519be0574690e89d0a9c0e0a95dd53df2e52f9fc4)

## Roteiro de validação e limites operacionais

1. Abra o Preview indicado acima em um perfil de validação. Em **Configurações → Restaurar backup**, selecione uma cópia. O aplicativo pede confirmação antes de substituir os dados daquele perfil.
2. Em **Contabilidade → Conciliação**, busque **SHP-0001**. Abra **Sincronizar remessa**, confira os 10 itens aceitos no GR-0001 e autorize. Recarregue e confira em **Logística** o evento único e as quantidades.
3. Na cobrança histórica, confira o depositante, contrato, bloco, valor e 274 unidades a classificar. Compare os saldos antes de autorizar qualquer classificação econômica.
4. Para testar abertura e competência, use documentos do cenário isolado. Confira a prévia 1200/3900, as duas competências e o lançamento original. Após a autorização, confira 108 unidades, razão de 10,80 USDC e histórico de estorno.
5. Consulte `/api/health` e `/api/chat/status` no mesmo Preview. Hoje a origem do Bun está ausente. Para habilitá-la, é necessário implantar o Dockerfile da branch em um serviço Bun HTTPS com disco exclusivo de Preview. Configure `GBOS_DB_PATH` no volume, `GBOS_API_TOKEN`, `GBOS_LOGIN_SECRET`, `GBOS_COOKIE_SECURE=1`, organização, depositante institucional, versão e fuso da empresa. Configure `GBOS_BACKEND_ORIGIN` apenas no ambiente Preview do Pages. O blueprint existente para Render é uma opção de infraestrutura. Nunca use o banco nem os segredos de produção na validação.
6. Após a vinculação, confirme saúde JSON com banco em arquivo, release do backend, login e isolamento por empresa. Reinicie o serviço com a aplicação fechada e confirme persistência da cobrança, fila e liquidação. A aceitação da integração hospedada depende desse ensaio.

O processamento sem navegador cobre cobranças submetidas e persistidas pelo checkout do servidor. A baixa automática no servidor cobre obrigações USDC de sua propriedade com fuso contábil configurado. Cobranças diretas, estoque, logística e Livro-Caixa mantidos exclusivamente no navegador exigem o ERP aberto para a recuperação. Não há replicação multiusuário do Store. Na ausência de Web Locks, o navegador usa persistência local e conserva a limitação de concorrência entre abas. Diferenças sem classificação documental, recebimentos danificados e reconstruções históricas de adiantamento com cronologia ambígua permanecem em revisão. Uma assinatura ou transferência real de fundos não fez parte destes testes.

## Reproduzir e reverter

Com Bun, Chromium e Playwright instalados, forneça à variável `ERP_A1_BACKUP` o caminho da cópia isolada e à variável `CHROMIUM_PATH` o executável do navegador.

```sh
bun run test
bun run lint
bun run typecheck
bun run typecheck:server
bun run build
bun scripts/check-erp-a1-backup.ts "$ERP_A1_BACKUP" --arc-rpc
python scripts/erp-ledger-browser.py
python scripts/erp-receipt-browser.py "$ERP_A1_BACKUP"
python scripts/erp-server-browserless.py "$ERP_A1_BACKUP"
git diff --name-only 7bb550aaebc126a3dd21b243ac03feba49f2e22d HEAD
git rev-parse HEAD
```

O rollback do aplicativo consiste em reabrir o deployment da fase anterior ou apontar o ambiente de validação de volta ao seu SHA. Num backend dedicado, suspenda o consumidor, faça backup consistente do SQLite incluindo o WAL pelo mecanismo de backup do SQLite e preserve o volume. A migração desta fase acrescenta uma trilha de auditoria. Recuar o código não desfaz lançamentos já autorizados. Use estorno vinculado para correção contábil e preserve os backups, o armazenamento local e os históricos de cada ambiente.

## Arquivos da entrega

- `functions/api/[[path]].ts`
- `scripts/check-erp-a1-backup.ts`
- `scripts/erp-ledger-browser.py`
- `scripts/erp-receipt-browser.py`
- `scripts/erp-server-browserless.py`
- `server/api.ts`
- `server/checkout-monitor.ts`
- `server/db.ts`
- `server/handler.ts`
- `server/index.ts`
- `server/payments.ts`
- `server/settle.ts`
- `src/components/PaymentWatcher.tsx`
- `src/components/ReconciliationCoordinator.tsx`
- `src/components/accounting/OpeningRecovery.tsx`
- `src/components/accounting/ReconciliationAction.tsx`
- `src/components/accounting/ReconciliationTab.tsx`
- `src/components/accounting/RecoveryPanel.tsx`
- `src/components/treasury/ActivityTable.tsx`
- `src/lib/accounting/operational-recovery.ts`
- `src/lib/accounting/reconcile-center.ts`
- `src/lib/accounting/verified-spend.ts`
- `src/lib/accounting/verify.ts`
- `src/lib/gateway-deposit-proof.ts`
- `src/lib/gateway-direct.ts`
- `src/lib/gateway-operation-proof.ts`
- `src/lib/settlement-service.ts`
- `src/lib/store.tsx`
- `src/lib/types.ts`
- `tests/erp-certification.test.ts`
- `tests/gateway-monitor.test.ts`
- `tests/pages-api.test.ts`
- `docs/erp-2.0.1a.2-validacao.md`
