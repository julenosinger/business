# ERP 2.0.1A.3.1 · Conectividade e persistência do backend

**Aprovação parcial.** O código do Bun passou pela validação em disco, TLS, reinícios e concorrência. A infraestrutura identificada do projeto publica o frontend e a função de proxy no Cloudflare Pages. O inventário do repositório contém Dockerfile e blueprint Render com disco. Uma origem Bun HTTPS com volume reservado a este Preview ainda precisa ser identificada ou provisionada na conta do operador.

| Entrega | Referência |
|---|---|
| Base limpa e auditada | `work/erp-2.0.1a.3-treasury-integrity` · `77d55ad1da81643ce77381650944c975cdefb889` |
| Branch de trabalho | [work/erp-2.0.1a.3.1-persistent-backend](https://github.com/julenosinger/business/tree/work/erp-2.0.1a.3.1-persistent-backend) |
| Implementação e testes | [f4f4696](https://github.com/julenosinger/business/commit/f4f46968667f5647b809371102299715a82e4002) |
| Publicação | A [PR #5 em rascunho](https://github.com/julenosinger/business/pull/5) registra o HEAD final, a URL imutável e os resultados HTTPS após o commit deste relatório. A base da PR é a fase A.3. |

## Evidências por gate

| Gate | Evidência e alcance |
|---|---|
| A | Base local e remota iguais, árvore limpa. 849 testes aprovados, 3298 assertions e 84 arquivos. Lint, typechecks e build passaram antes das edições. A auditoria percorreu o proxy, handler, autenticação comercial, cobrança local e do servidor, monitor, jobs com lease, efeitos, razão e Store. |
| B | Sem alterações em `src/`, contratos, recursos visuais ou configurações de rede. Chromium percorreu seis módulos a 1366 e 390 px com dois idiomas, temas, refresh e recuperação de remessa. O histórico se manteve na cópia de teste. |
| C | Na publicação A.3, saúde e estado do chat retornaram HTTP 503 com JSON `backend_not_configured` e o SHA correto. O proxy consultava uma origem ausente. Uma origem de Preview compartilhada em `GBOS_BACKEND_ORIGIN` também poderia encaminhar outras branches ativas. Esta branch usa a configuração de Preview `GBOS_A31_PREVIEW_ORIGIN`; o contrato anterior continua nas outras branches. Proxy e Bun passaram em TLS local real, com certificado validado, cookie seguro e sessão autenticada. Os testes verificaram JSON, códigos de erro, timeout, versão e retry. |
| D | O mesmo SQLite mantém evidência, reserva, liquidação, alocação, razão, auditoria e idempotência do checkout servidor. O teste executou dois processos Bun com o navegador fechado e reabriu o mesmo arquivo após encerrar os processos. Quatro primeiros acessos concorrentes expuseram `SQLITE_BUSY` na ativação do WAL. A espera limitada para essa disputa e a leitura da versão dentro de uma transação imediata passaram em 50 repetições, com quatro processos por repetição. |
| E | As sessões ficavam num Map de cada processo. Agora o Bun guarda o digest do token opaco, organização, usuário, permissões e validade no SQLite, com escopo ligado ao ambiente e à configuração de credenciais. Logout revoga no banco. Os testes verificaram renovação do processo, expiração, revogação entre conexões, alteração de credenciais, isolamento de empresas e ambiente, recusa de acesso financeiro com perfil de chat e proteção de origem. O login original continua disponível. As permissões de membros adicionais são definidas no servidor. |
| F–G | Em ambiente isolado, sem navegador, o checkout por HTTP registrou uma tentativa e um hash de depósito histórico já utilizado na validação anterior. Dois processos consultaram o recibo finalizado em modo leitura. O monitor verificou ativo, destinatário, depositante, pagador, valor e janela temporal, concluiu dois jobs, gravou dois efeitos, consumiu uma reserva e gerou exatamente uma liquidação. O razão persistiu com dois lançamentos após reinício. A janela de submissão histórica foi reconstituída somente no banco descartável. A consulta e o compartilhamento de cobrança agora usam o escopo autenticado da empresa. O monitor trabalha a partir das tentativas persistidas. Falhas transitórias de armazenamento durante escrituração ficam elegíveis para retentativa. O fluxo direto com identificador monetário preserva seu mecanismo anterior no navegador. |
| H–J | O backup de 01/12/2026 foi aberto em cópia. SHA-256 `d64c953a1456bbcd3652bf44a5a22917574fb9c31d1d5358eca3827b933374d2`. O teste verificou tanto as contas quanto as queimas e os dois retornos históricos da Circle previamente autorizados. Os oito lançamentos originais e as obrigações foram comparados com o backup. A escrituração isolada acrescentou somente as duas taxas e sua repetição acrescentou zero. O navegador conferiu três movimentos, filtros e evidências no módulo real. |
| K–L | O Bun, os contratos e a configuração Mainnet permanecem como na base. A prova local com workerd confirmou rollback em DO e D1, oito chamadas concorrentes, isolamento e reinício. A migração para Workers exige adaptar `bun:sqlite`, `Bun.serve`, filesystem local e timer residente. Manter evidência, alocação, deduplicação e razão sob um único escritor por empresa. Nenhuma assinatura ou transação real foi executada. |
| M | O utilitário de snapshot usa `VACUUM INTO` contra o banco vivo, valida integridade e chaves estrangeiras, sincroniza o arquivo e o diretório e publica o resultado sem sobrescrever o destino. A restauração descartável preservou os commits incluídos, excluiu sessões recuperadas e manteve intactos o original e o backup. O endpoint administrativo `GET /api/operations/status` expõe último ciclo do monitor, estado agregado dos jobs, motivos e próximo retry. Requer Bearer de servidor. Falhas de ciclo geram logs JSON com código e horário. Alarmes e retenção externa dependem do host. |
| N | 856 testes aprovados, zero falhas, 3352 assertions em 85 arquivos. Os 849 testes anteriores continuam ativos. Os sete novos cobrem sessões, privilégio, proxy e TLS, restauração de backup, concorrência e checkout comercial. Lint, typechecks de frontend e servidor e build de produção aprovados. O build mantém o aviso preexistente de tamanho de bundle. |
| O–P | Branch publicada e PR em rascunho. A integração Git do projeto controla a publicação de Preview. O resultado do teste de aceitação do Bun hospedado é informado na PR junto da URL e SHA finais. Até haver serviço com volume persistente disponível, login, checkout e monitoramento hospedados ficam pendentes de certificação. |

A primeira [publicação imutável da A.3.1](https://6ce15faf.global-business-os-746.pages.dev/) entregou o bundle do commit f4f4696. Chromium concluiu a validação financeira nos dois tamanhos de tela. O teste HTTPS dedicado consultou `/api/health`, `/api/chat/status`, `/api/ledger` e `/api/operations/status`. Todas as respostas foram JSON com HTTP 503, `backend_not_configured` e SHA f4f46968667f5647b809371102299715a82e4002. O teste de aceitação terminou com falha por infraestrutura, registrada separadamente da suíte de regressão.

## Quais dados persistem

| Autoridade | Dados |
|---|---|
| Navegador e backup do ERP | `gbos:v1` contém produtos, estoque, logística, vendas, compras, cadastro de pessoal, contas, lançamentos do Store, solicitações Gateway diretas, operações da Tesouraria e configurações. Temas, idiomas e navegação também dependem do perfil do navegador. |
| SQLite de cada organização hospedada | Razão e eventos enviados ao backend, obrigações sincronizadas explicitamente, intents, checkout tokens sob digest, tentativas, reservas, evidências, jobs, efeitos, liquidações, auditoria e sessões. Uma obrigação apenas projetada pelo Store mantém a autoridade de escrituração do Store. |
| Circle e Arc | A consulta oficial fornece o saldo absoluto do depositante. Recibos finalizados e eventos verificados sustentam os movimentos e taxas individuais. |

Instalar o backend ou abrir outro navegador não importa o conteúdo de `gbos:v1`. A sincronização multidispositivo do ERP inteiro permanece fora do resultado certificado. O monitor hospedável acompanha o checkout que tem registro e hash de submissão no banco. Cobranças diretas criadas apenas no navegador não são transferidas automaticamente.

## Comparação financeira A.3 e A.3.1

| Indicador na cópia do backup | A.3 validada | A.3.1 após repetição |
|---|---:|---:|
| Estoque físico / operacional / contábil | 100 un. / 10 / 10 USDC | 100 un. / 10 / 10 USDC |
| Receita / CMV / lucro bruto | 0,60 / 0,30 / 0,30 | 0,60 / 0,30 / 0,30 |
| Margem / resultado após taxas verificadas | 50% / 0,263082 | 50% / 0,263082 |
| Crédito / principal enviado | 0,600421 / 0,300000 | 0,600421 / 0,300000 |
| Taxas Gateway / variação líquida | 0,036918 / +0,263503 | 0,036918 / +0,263503 |
| Operações da Gateway / marca na conta 2300 | 3 / 0,000421 | 3 / 0,000421 |
| A receber / a pagar / adiantamentos registrados | 0 / 0 / 0 | 0 / 0 / 0 |
| Remessas entregues / razão | SHP-0001 e SHP-0002 / equilibrado | SHP-0001 e SHP-0002 / equilibrado |

Cada um dos dois spends históricos teve 0,003500 de taxa-base, 0,014959 de encaminhamento e zero de transferência. A despesa registrada pela evidência é 0,018459 por operação em 5130 contra 1020. O gas de terceiro e o gas nativo fora da precisão de seis casas continuam com o tratamento da A.3. O principal saiu da Gateway para a própria carteira nos dois casos. A quitação econômica de fornecedores independentes continua em revisão.

## Hospedagem, recuperação e validação manual

1. Reservar um serviço Bun HTTPS, supervisionado, exclusivo deste Preview, com disco POSIX persistente para `GBOS_DB_PATH`, backup retido fora desse volume e credenciais da organização de teste. Configurar a origem da branch na seção Preview do Pages, ou em projeto dedicado. A [configuração de deploy](deploy-backend.md) detalha as variáveis.
2. Conferir o SHA do Pages e do Bun por HTTPS. `python scripts/check-backend-preview.py URL SHA` deve sair com código 0. Um erro da infraestrutura gera código diferente de zero. Havendo releases distintos intencionais, usar `--backend-sha`. Conferir que o ambiente anterior continua independente.
3. Fazer login no Preview com um membro de teste. Conferir a permissão de chat e de cobranças. Em perfil isolado, criar checkout servidor para dados de teste, fechar o navegador e consultar o estado pelo canal administrativo. Em um ensaio hospedado usar somente evidência pública autorizada e uma cópia separada para reprodução histórica. Validar que houve um único efeito por operação antes e depois de reiniciar o serviço. Comparar o status do monitor e repetir após logout. Uma nova transação Mainnet requer a assinatura explícita do operador.
4. Monitorar `/api/health`. No canal administrativo protegido, verificar se `checked_at` avança, investigar `unavailable`, `requires_review`, retries vencidos e ausência de heartbeat. Cada ciclo normal ocorre a cada 30 segundos. Guardar credenciais no gerenciador de secrets do host. O valor do Bearer não deve aparecer em URLs, telemetria ou relatórios.
5. Executar `bun server/snapshot.ts backup CAMINHO_DB ARQUIVO_NOVO` durante a operação. Armazenar a cópia cifrada sob controle da organização. Para ensaio, `bun server/snapshot.ts restore ARQUIVO_BACKUP DB_NOVO` em diretório privado e isolado. Usar credenciais de teste e manter o monitor desconectado da infraestrutura ativa durante inspeção. A restauração exige novo login. Conferir contagens, integridade, razão, efeitos e auditoria antes de qualquer troca de volume. Frequência, retenção, RPO e RTO dependem do serviço e do operador.
6. Para rollback do código, republicar o SHA base em Preview ou criar reversões em ordem inversa. Para rollback de banco, parar o escritor antes da troca e guardar arquivo e backup atuais. Restaurar em outro volume e reconciliar os efeitos posteriores ao backup. Substituir o banco ativo somente após autorização. Preservar os dados do navegador.

O Render exige um serviço pago para anexar disco persistente. Sem um serviço preexistente, o custo precisa de aprovação antes do provisionamento. Cloudflare Containers usa disco efêmero por padrão. Snapshots e armazenamento de objetos exigem estratégia própria para consistência e perda de escritas entre snapshots. Uma variante futura com DO SQLite pode ser comparada em um ambiente separado, com dados sintéticos e um único escritor. A ativação de uma arquitetura alternativa requer autorização. [Render e discos](https://render.com/docs/disks) · [Preços Render](https://render.com/pricing) · [Ciclo de vida de Containers](https://developers.cloudflare.com/containers/concepts/architecture/) · [Armazenamento de Workers](https://developers.cloudflare.com/workers/platform/storage-options/) · [SQLite VACUUM INTO](https://sqlite.org/lang_vacuum.html)

Os arquivos modificados constam no [diff da PR](https://github.com/julenosinger/business/pull/5/files). Os testes de campo são reproduzíveis por `scripts/erp-server-browserless.py`, `scripts/erp-treasury-browser.py`, `scripts/erp-ledger-browser.py` e `scripts/check-erp-a3-backup.ts` com as cópias e evidências autorizadas da fase anterior. Nenhum desses dados privados integra o Git.
