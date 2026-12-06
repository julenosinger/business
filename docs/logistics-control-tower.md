# Torre de controle da Logística Global

A rota `/logistics` abre a fila operacional e as próximas cinco chegadas a partir de hoje. A aba Remessas mantém pesquisa, filtros, indicadores e gráficos. O detalhe de cada remessa dá acesso à expedição, ao recebimento e aos dados internacionais.

## Regras operacionais

- Remessas ativas, em movimento e ocorrências representam a situação atual no ambiente selecionado. O período dos indicadores usa a data de entrega para pontualidade e a data de criação para frete base. O relatório de frete detalha seguro, taxas e vínculo com contas a pagar.
- A fila combina alertas operacionais, regras de atraso, documentos do checklist internacional e quantidades avariadas nos recebimentos. Cada combinação de remessa e motivo aparece uma vez. Exceções e avarias têm prioridade sobre atrasos, pendências documentais, falta de atualização, falta de rastreio e conferências. Nas prioridades iguais, vêm primeiro as previsões mais próximas.
- A pendência documental aponta fatura comercial ou lista de embalagem sem registro no checklist internacional. A quantidade pendente de uma compra vinculada desconta os recebimentos aceitos. A ocorrência de avaria usa a quantidade danificada informada na conferência.
- O responsável é o titular do espaço ou um funcionário do ambiente. O acompanhamento fica no registro da remessa em `gbos:v1` e acompanha o backup JSON v1. Uma fila exibe no máximo uma ocorrência por remessa e motivo. A opção **Ver resolvidas** permite rever e reabrir uma ocorrência resolvida enquanto a condição persistir.
- A pontualidade compara a data real da entrega com a **Previsão inicial** (primeira estimativa registrada). A **Previsão atual** pode mudar ou ser apagada. Em registros antigos, uma edição documentada sem o valor anterior torna a previsão inicial desconhecida e exclui a entrega da amostra de pontualidade.
- Seleção e atualização do painel apenas consultam o estado. A mudança de responsável ou status grava metadados da remessa sem passar pelas ações de recebimento, estoque, contas ou contabilização.

## Quando uma ocorrência volta à fila

Ao resolver uma avaria, o acompanhamento guarda os IDs dos recebimentos tratados. Um novo recebimento com avaria abre outro acompanhamento se o anterior estava resolvido. A quantidade avariada da fila soma apenas os recebimentos da ocorrência atual. Enquanto ela estiver aberta, novas avarias se somam à mesma linha e mantêm o responsável. No detalhe, **Resoluções anteriores** mostra as referências dos recebimentos, o responsável e a data da resolução quando disponíveis.

Em **Ver resolvidas**, mudar o status para **Aberta** ou **Em atendimento** retoma o mesmo caso, com seu responsável e seus recebimentos. A resolução sai do registro atual e aparece uma vez em **Resoluções anteriores**. Resolver novamente registra uma nova resolução para as evidências em tratamento.

Exceções e atrasos registrados usam os IDs das transições para o respectivo status. Um novo período sem atualização pode ser distinguido pelo último evento registrado quando a remessa volta a atingir o limite de inatividade. O vencimento de uma previsão, a ausência de documentos ou de código de rastreio e a espera por conferência são condições calculadas. Sem um evento que identifique um novo episódio, a resolução por motivo continua valendo.

Ao carregar o armazenamento local ou restaurar um backup v1 com uma resolução antiga por motivo, o app associa a resolução às evidências já presentes naquele conjunto de dados. A data de resolução antiga continua desconhecida. Atualizar a página ou a Torre apenas recalcula a fila a partir dos registros.

## Dependências das próximas etapas

| Etapa | Base disponível | Dependência |
| --- | --- | --- |
| Eventos automáticos | Contrato de eventos, assinatura e ingestão idempotente em `carrier-events.ts` | Adaptador de cada transportadora, credenciais no servidor e entrega dos eventos verificados à operação correta |
| Cotações e faturas | Estimativa, frete base, seguro, taxas e conta a pagar vinculada | Documentos de cotação e faturamento identificáveis, versões, moedas e correspondência entre linhas |
| Rateio de importação | Incoterm, classificação dos itens, referências e valores aduaneiros informados | Base e critérios de rateio por item, conversão documentada e regras para conciliar estoque e contabilidade |
| Leitura de códigos de barras | Campo de código de barras do produto e itens da remessa | Captura pelo dispositivo, correspondência com o item e tratamento de leituras repetidas e quantidades |

## Verificação

A linha de base foi executada na branch `main`, limpa, no commit `1e586f7`, também usado na auditoria anterior. As dependências foram instaladas com Bun 1.4.5 e `bun install --frozen-lockfile`.

| Comando | Antes | Depois |
| --- | --- | --- |
| `bun run test` | 888 passaram | 893 passaram |
| `bun run check` (lint e typecheck do app) | Passou | Passou |
| `bun run typecheck:server` | Passou | Passou |
| `bun run build` | Passou | Passou |

A suíte focada usa `bun test tests/logistics.test.ts tests/store-logistics.test.ts tests/purchase-logistics.test.ts tests/fulfillment.test.ts --isolate`. A suíte completa inclui também devoluções, vínculo com vendas e contabilização de frete. O build emite avisos de anotações nas dependências e tamanho dos bundles, já presentes na linha de base.

O Chromium executou o build de produção em perfis isolados de teste, em PT-BR/claro a 1536 px e EN/escuro a 390 px. A verificação abriu a criação de remessa no estado vazio, selecionou uma ocorrência em trânsito, conferiu a origem do evento e comparou o estado persistido antes e depois da seleção e da atualização do painel. Também atribuiu e resolveu uma ocorrência, recarregou a página, abriu o detalhe da remessa e navegou pelo filtro de período, pelo indicador em trânsito e pelas abas de transportadoras, fretes, devoluções e análises. Nos dois tamanhos, a página coube na largura da tela.

### Verificação da recorrência e da previsão inicial

A revisão de partida foi `f37c803` em `feature/torre-de-controle`, com a mesma árvore de `9de6fc8` e workspace limpo. Antes das correções, `bun run test` passou com 893 testes. Depois, passou com 897. Os comandos `bun run check`, `bun run typecheck:server` e `bun run build` passaram nas duas revisões. A execução focada de logística, compras, expedição, fases 1C e 1D e integridade de vendas passou com 112 testes.

No Chromium, o formulário de conferência registrou duas avarias em recebimentos parciais de uma compra. O contador passou de zero para um no primeiro recebimento, voltou a zero na resolução e subiu para um no segundo recebimento. A fila, a quantidade avariada atual e a referência à primeira resolução foram conferidas antes e depois de recarregar. Atribuir, selecionar, atualizar, resolver e reabrir preservaram o estoque e os registros financeiros. A verificação passou em PT-BR/claro (1410 px) e EN/escuro (390 px), incluindo os rótulos de previsão na Torre e no detalhe.
