# ERP 2.0.1A.3.2 · Validação da folha e da Tesouraria

**APROVAÇÃO PARCIAL** para a branch `work/erp-2.0.1a.3.2-payroll-treasury-integrity`. Base limpa `ffbf4bfd411f32c9f86ab9d83cdde1401e61390c`. O primeiro commit de implementação é `056f310f724db20564a1f92a63cbeab8fa64e11b`. A descrição da PR registra o SHA final, a URL imutável da publicação e as verificações HTTPS realizadas após o commit. [PR em rascunho e evidências de publicação](https://github.com/julenosinger/business/pull/6) · [Arquivos modificados](https://github.com/julenosinger/business/pull/6/files)

## Investigação do backup

O arquivo de referência foi validado por SHA-256 e restaurado em uma cópia isolada. Os seis lançamentos originais permaneceram idênticos. A cópia continha três obrigações salariais pagas, três baixas manuais sem evidência nem verificação associada e três operações salariais pendentes na Tesouraria. O adaptador de folha estava desligado. O reconhecimento comercial, o estoque e a logística já estavam corretos.

As telas individual e em lote convertiam o valor sugerido com `toFixed(2)`. No JavaScript usado pelo app, 0,005 passa a 0,01 e tanto 0,002 quanto 0,001 passam a 0,00. As duas últimas transferências saíram pelos valores corretos. Os dados preservados permitem reproduzir a sugestão errada e confirmar o valor efetivamente transferido. Eles não registram o conteúdo da tela da carteira nem as edições de cada operador. A baixa genérica em Contas a Pagar podia ser executada enquanto a transferência aguardava confirmação.

Foram consultados exclusivamente os quatro IDs autorizados por leitura em `gateway-api.circle.com`. Para cada resposta finalizada, a validação relacionou o hash do mint, o USDC ERC-20, o beneficiário cadastrado, a quantidade, o evento da Gateway, o depositante e o `transferSpecHash` à queima finalizada na origem. O débito do depositante cobre exatamente principal mais taxa. Um quinto recibo confirmou o crédito comercial. O verificador reproduz as asserções sobre as respostas privadas preservadas fora do Git.

| Operação | Obrigação | Crédito efetivo | Taxa-base | Encaminhamento | Taxa total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fornecedor | 0,500000 | 0,500000 | 0,003500 | 0,014959 | 0,018459 |
| Salário de 0,005 | 0,005000 | 0,010000 | 0,003500 | 0,014959 | 0,018459 |
| Salário de 0,002 | 0,002000 | 0,002000 | 0,003500 | 0,014959 | 0,018459 |
| Salário de 0,001 | 0,001000 | 0,001000 | 0,003500 | 0,015005 | 0,018505 |

Valores em USDC. A taxa de transferência foi zero nas quatro operações. O custo Gateway das três transferências salariais somou 0,055423. A identidade debitada nos quatro envios é diferente do depositante creditado na venda. O vínculo patrimonial entre as duas identidades exige documentação empresarial. A autorização de leitura se esgotou na verificação dos quatro IDs.

## Resultados financeiros

| Indicador | Backup isolado | Após prova ou autorização indicada |
| --- | --- | --- |
| Tesouraria analítica | 2 confirmações, 3 envios pendentes, 0,013000 de principal pendente | 5 movimentos confirmados após validar as transferências |
| Principal confirmado | Entrada 1,000226 e saída 0,500000 | Entrada 1,000226 e saída 0,513000 |
| Variação analítica | +0,500226 de principal confirmado | +0,487226 antes das taxas e +0,413344 após os 0,073882 debitados |
| Receita, CMV e lucro bruto | 1,000000 / 0,500000 / 0,500000 | Mesmos valores e margem bruta de 50% |
| Estoque, compra e logística | 100 unidades, 10,000000 de estoque, compra de 0,500000 | Estoque e conta 1200 preservados, SHP-0001 entregue e GR-0001 vinculado |
| Identificador de cobrança | 0,000226 na conta 2300 | Mantido para classificação autorizada |
| Folha no razão | Nenhum lançamento salarial | Com autorização, 0,008000 de despesa em 5110 e saldo zero em 2100 após as três baixas |
| Taxas no razão | Nenhum lançamento para os quatro débitos | Com comprovação de titularidade, 0,073882 em 5130 contra 1020 |
| Resultado condicional | Lucro bruto 0,500000 | 0,418118 se a folha e todas as taxas forem atribuídas à empresa, antes de outros encargos |
| Excedente da folha | Diferença potencial de 0,005000 | Excedente transferido confirmado, destinação econômica pendente |

No ensaio documental, o razão ficou equilibrado com os seis originais mais três apropriações, três liquidações e quatro taxas. O excedente permaneceu visível em revisão e fora da despesa salarial. Esse valor explica a diferença de 0,005000 entre a variação analítica dos depositantes e a escrituração atribuída nesse ensaio. A autorização simulada no teste não estabelece titularidade na empresa real.

## Gates e evidências

| Gates | Resultado |
| --- | --- |
| A–B | Baseline de 856 testes sem falhas, lint, dois typechecks e build aprovados. A versão final executou 863 testes em 86 arquivos, com zero falhas. O build manteve o aviso de tamanho do bundle. |
| C–E | Limite em unidades atômicas, beneficiário da folha, competência, saldo restante e reserva persistida antes de chamar o SDK. A submissão atualiza a mesma identidade. A assinatura ou a resposta do SDK mantém a obrigação em aberto. Uma submissão interrompida pode receber um comprovante existente, ou ter sua ausência atestada com documento. |
| F–I | Comparação dos quatro pares de mint e queima com a Circle. A Tesouraria permite consultar o histórico analítico ou um único depositante. Os saldos absolutos usam a consulta oficial dirigida à identidade indicada. Operações pendentes e taxas escrituradas têm indicadores próprios. Atribuir um documento a um débito não cadastra a carteira para outras operações. |
| J–L | Novas folhas com competência podem ser apropriadas por folha ou contas a pagar, com a mesma identidade contábil. Recuperações históricas exigem documento, obrigação ativa, moeda, período aberto e prova vinculada ao registro original. A baixa existente e a linha do caixa são preservadas. Um novo envio nunca faz parte da recuperação. |
| M–N | DRE e Dashboard usam a apropriação salarial no período e evitam contar novamente a saída no caixa. O ensaio conferiu os saldos de estoque, CMV, receita, suspense e despesas, além dos seis lançamentos e da logística. |
| O | Análise de lote abaixo. |
| P | Nenhum contrato, endereço, RPC, fluxo de assinatura, banco ou sessão do Bun foi migrado. O Preview desta fase solicita origem exclusiva de backend. A validação hospedada depende de um Bun HTTPS autorizado com armazenamento persistente. |
| Q–S | Testes reexecutados, verificação da cópia histórica e navegação Chromium a 1366 e 390 px com PT/EN, temas, 7/30/90 dias, filtros por identidade e refresh. Duas abas disputaram a mesma recuperação pelo Web Lock do Store e produziram um único lançamento. Publicação e resultado HTTPS atualizados na PR. |

A coordenação testada nas abas vale para o mesmo perfil, origem e organização. O monitoramento local depende da sessão do aplicativo. Eventos sem moeda, câmbio, beneficiário, documento, competência aberta ou prova suficiente continuam disponíveis para revisão. A validação do backend persistente com o navegador fechado segue pendente. Não houve envio, assinatura ou alteração de saldos reais nos testes.

### Reprodução

Na raiz da branch, executar `bun run test`, `bun run typecheck`, `bun run typecheck:server`, `bun run lint` e `bun run build`. Com os arquivos privados em diretório isolado, executar os comandos abaixo. O primeiro valida recibos reais já capturados. O segundo usa essas capturas em um perfil descartável, permite requisições externas apenas para baixar os arquivos estáticos do Preview e verifica o SHA-256 do JavaScript e CSS contra o build local.

```sh
bun scripts/check-payroll-backup.ts "$BACKUP" "$EVIDENCE_DIR/a32"
python scripts/erp-treasury-browser.py "$BACKUP" --payroll --proof-directory "$EVIDENCE_DIR" --preview "$PREVIEW"
```

## Pagamento em lote

| Opção | Custo e recuperação | Decisão |
| --- | --- | --- |
| Individual e lote sequencial atual | Cada funcionário tem seu próprio envio, destinatário e evidência. O lote reduz o trabalho na tela. Falha ou rejeição permite revisar cada envio independentemente. No caso observado, as três taxas somaram 0,055423 para 0,013000 de principal. | Manter o fluxo atual. |
| Agrupar intenções via protocolo | A Circle documenta custo de origem por intenção e cobrança de encaminhamento quando o serviço realiza o mint. A economia por destinatário dependeria de uma cotação válida para a rota e da forma como a API trata cada intenção. A implementação atual correlaciona individualmente envio, mint, queima e obrigação. | Exigir cotações comparáveis e prova de alocação individual, expiração, retomada e falha parcial antes de mudar. |
| Distribuidor por contrato | Um recebimento seguido de distribuição introduz execução ERC-20 adicional, custo de gas, controle sobre saldos intermediários e novo risco de contrato. A atomicidade depende do código do distribuidor. O recibo de financiamento isolado comprova apenas o crédito ao contrato. | Avaliar em projeto separado com orçamento de gas, auditoria, autorização e evidência por beneficiário. |

A documentação da Circle descreve consulta de estimativa da rota e diferencia taxa de transferência, custo de origem e encaminhamento. O gas de um terceiro precisa permanecer separado da despesa empresarial. [Taxas Gateway](https://developers.circle.com/gateway/references/fees) · [Guia técnico](https://developers.circle.com/gateway/references/technical-guide) · [Forwarding Service](https://developers.circle.com/gateway/references/forwarding-service)

## Validação manual e rollback

1. Abrir o Preview imutável indicado na PR em perfil próprio de validação. Restaurar uma cópia autorizada do backup dentro desse perfil.
2. Em Tesouraria, comparar os cinco registros no histórico completo e então selecionar cada depositante. Conferir o endereço ao lado do saldo oficial. Selecionar 7, 30 e 90 dias.
3. Em Funcionários e Contas a Pagar, conferir as baixas em revisão. No Centro de Conciliação, abrir **Revisar pagamento**, comparar beneficiário, competência e principal e usar **Verificar transferência on-chain**.
4. Somente com documentação própria, apropriar a obrigação salarial, atestar a titularidade do débito específico e vincular a baixa original à transferência comprovada. Verificar o excedente de 0,005000. Conferir as quatro taxas em **Visualizar evidências** antes de autorizar sua escrituração.
5. Recarregar, repetir a recuperação e comparar quantidade de lançamentos, conta 2100, resultado salarial e saldo de 2300. Conferir o estoque e a remessa. Os testes acima podem ser concluídos sem assinar uma transação.

Para reverter a versão de validação, usar o Preview imutável anterior ou reverter os commits em nova branch e publicar outro Preview. Preservar os backups e o perfil corrente. Reverter código não reverte lançamentos autorizados nem transferências blockchain. Correções contábeis exigem o estorno vinculado e as regras do período. O histórico original, os IDs privados e as respostas brutas da Circle não fazem parte do repositório.
