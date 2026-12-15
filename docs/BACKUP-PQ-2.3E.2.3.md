# eStockMerge • Backup pós-quântico e recuperação

## Decisão e limites

Este procedimento substitui as orientações de cifragem das PRs #31, #32 e da versão inicial da #33. O fluxo antigo forçava uma chave clássica no Windows e aceitava somente um destinatário curto no arquivador. A versão nova usa exclusivamente **age 1.4.0** nativo para novas cópias. O formato [age v1](https://github.com/C2SP/C2SP/blob/main/age.md) emprega o destinatário `age1pq1…` e uma única entrada `mlkem768x25519`, híbrida ML-KEM-768 + X25519. A validação da chave, da cifra e da autenticação do conteúdo pertence ao age. Sem plugins, senhas, destinatários alternativos, mistura de chaves ou atualização automática dos binários. Uma versão posterior exige nova revisão de distribuição, provas e compatibilidade.

Este documento não autoriza deploy, acesso ao disco, upload, habilitação de Object Lock, novo bucket, cobrança ou remoção. O kit de operação é independente do software servido. Os commits `fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3` e `8fb5301100a651fb42c7adc6683ae6d8d8d17a3b` continuam como referências do ERP. Nunca use os programas antigos para criar uma cópia. Em rollback guarde separadamente a revisão pós-quântica verificada e seus binários. Se essa revisão estiver indisponível, interrompa a publicação de novas cópias.

## Preparar e autenticar fora dos hosts

1. Siga a [guarda offline no Windows](OWNER-AGE-WINDOWS-2.3E.2.3.md). A chave privada nasce e permanece em computadores e mídias offline sob controle do proprietário. Não há geração de identidade nos servidores ou no CI. O ensaio automatizado usa exclusivamente o [vetor de teste público do age](https://github.com/FiloSottile/age/blob/v1.4.0/cmd/age/testdata/hybrid.txt), conferido por hash. Nunca o utilize para proteger registros.
2. Em estação Linux x86-64 confiável, conectada, com Go autenticado 1.23 ou superior, Bun 1.4.5, curl e Python 3.11+, use um checkout limpo aprovado da #33, com histórico e dependências congeladas. Não use rastreamento de shell. Não monte mídia de identidade nessa estação. Execute os comandos a seguir somente com dados de teste.

```bash
set -euo pipefail
umask 077
bun install --frozen-lockfile
bash infra/erp-staging/age-tools.sh /absolute/new-tools
bun infra/erp-staging/check-archive.ts /absolute/new-tools
```

O instalador verifica os dois arquivos e as provas por SHA-256. Usa o [procedimento oficial Sigsum](https://github.com/FiloSottile/age/blob/v1.4.0/SIGSUM.md) com duas chaves aceitas do autor e política `sigsum-generic-2025-1`. A prova é obrigatória antes de extrair. O Go verifica os módulos públicos por `sum.golang.org`. A distribuição Linux deve ter SHA-256 `63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd`. Os hashes dos executáveis estão fixados também em `server/staging-archive.ts`. Interrompa se houver qualquer erro. Não utilize saídas parciais nem contorne a validação TLS.

3. Preserve o checkout autenticado, a lista de hashes e as provas em local separado. Disponibilize os utilitários aprovados em diretório protegido contra escrita de terceiros. Para cifragem são necessários `age` e `age-inspect`. O verificador offline também usa `age-keygen -y` para derivar apenas o destinatário público. Nenhum instalador deve rodar na estação que guarda as chaves. O programa `check-archive.ts` é exclusivo para a estação de teste conectada.
4. Confirme por canal independente o SHA-256 dos 1.959 bytes ASCII do destinatário sem CR/LF. Não derive a aprovação da mesma cópia do arquivo recebida pelo servidor. O divulgável é apenas o `recipient.txt` público. A origem da chave e a autenticidade dos recibos dependem do controle independente do proprietário.

## Selar somente após aprovação operacional

Confirme o serviço, disco, release e resultado read-only previstos no [procedimento de certificação](HOSTED-CERTIFICATION-2.3E.2.3.md). Não inicialize o SQLite. Confirme espaço, WAL, permissões, contas e conciliação antes da operação. Pause gravações para comparar os mesmos registros. Use revisão separada e aprovada das ferramentas da #33 em diretório privado, sem trocar o código da aplicação. Use TMPDIR privado em volume local protegido, sem coleta de logs ou sincronização. Cópias temporárias em claro existem durante o processamento. Após interrupção coloque o diretório temporário em quarentena e trate-o como dado restrito. Nunca envie WAL, SHM ou SQLite em claro.

Exemplo para operador autorizado. Os caminhos absolutos são modelos. A saída deve ir para um arquivo novo em armazenamento privado, com redirecionamento protegido contra substituição. Use o ambiente de Staging existente. Nunca invente dados de verificação do host.

```bash
set -euo pipefail
set -C
umask 077
bun server/staging-archive.ts seal /absolute/tools/age /absolute/new-generation \
  /absolute/recipient.txt "$PUBLIC_PIN" > /absolute/new-seal.json
```

O selo registra release do ERP, versão, método, hash público, schema 9, eventos, lançamentos, recibos, hash do Razão, SHA-256 do snapshot original e SHA-256 do arquivo cifrado. Registre também a revisão do utilitário e o horário UTC em inventário autenticado separado. O age valida o destinatário antes da leitura do SQLite. O snapshot consistente inclui commits no WAL e passa por verificação de integridade e chaves estrangeiras. O arquivo final só aparece após inspeção da cifra. O diretório deve ser inédito. Um selo parcial, mensagem de erro ou ausência de qualquer evidência impede a transferência.

## B2 privado com Object Lock desligado

* Confira na conta autorizada o ID e o nome exato do bucket privado existente. O verificador fixa `estockmerge-erp-staging-vault-8fb5301`. Divergência exige revisão. Não crie ou renomeie recursos. Exija `allPrivate`, MFA, ausência de acesso anônimo, replicação não aprovada, CORS e regras automáticas de ciclo de vida. Confira manualmente chaves, políticas de acesso, compartilhamento e replicação. A configuração real exige consulta independente. O verificador local não faz chamadas administrativas.
* Não ative Object Lock, retenção do provedor ou exclusões. O verificador exige evidência legível de que a trava está desligada e que não há retenção. Uma versão privada pode ser ocultada, substituída ou apagada por um administrador. A cópia independente em mídia desconectada e o manifesto autenticado fora do B2 são indispensáveis. A verificação de recibos Governance anteriores permanece isolada em `legacy-locked` e não certifica uma nova cópia.
* Somente após aprovação específica, use um remetente isolado com `writeFiles` restrito ao bucket e ao prefixo `staging/sqlite-pq-v1/`. Nunca conceda exclusão, alteração de bucket, alteração de retenção ou bypass. Um leitor independente precisa de `readFiles` e `readFileRetentions`. O inventário separado usa `listFiles`, `readBucketRetentions` e listagem restrita do bucket. Não coloque credenciais B2 no ERP. Não automatize transferências.
* Planeje sete gerações diárias e quatro semanais. São metas de cobertura, sem garantia de imutabilidade ou rotação automática. Um arquivo semanal pode contar para a cobertura diária. Limites operacionais de 100.000.000 bytes por arquivo e 12 versões ou 1.200.000.000 bytes com a margem de rotação. Conte inclusive versões ocultas, antigas e incompletas. Use `verifyCapacity` e confira o saldo de franquias B2 e Render, incluindo tráfego de restauração. Pare se houver dúvida, falta de espaço ou custo adicional. Não apague uma geração para abrir espaço.
* Para uma transferência manual autorizada, use um nome inédito `staging/sqlite-pq-v1/<SHA completo do ERP>/<UTC ISO com milissegundos>/<daily ou weekly>/staging.sqlite.age`. Transfira somente o arquivo cifrado. Preserve a versão por `fileId`, sem escolher a mais recente automaticamente. Em falha de confirmação, consulte o inventário antes de qualquer nova tentativa. Não sobrescreva objetos.
* O custodiante registra `{accountId,bucketId,fileId,slot,utc,seal}` em JSON UTF-8. `seal` é o JSON integral da selagem. Registre seu SHA-256 exato em canal autenticado sob controle independente. Preserve a cópia do objeto do bucket e do arquivo retornados pela API B2 sem credenciais. O manifesto e seu hash juntos no mesmo destino não bastam.

## Recuperação independente antes de aceitar uma geração

O leitor recupera pelo `fileId` autenticado em outra estação. Transfira **apenas** a cópia cifrada e as evidências verificadas à estação Linux offline do proprietário, em armazenamento novo. Mantenha a identidade em mídia privada cifrada, arquivo regular 0600, sem links. Não use o host ativo, `/data`, contêiner hospedado ou uma estação com credenciais de serviços. Confira todos os binários, o código e os dois hashes independentes. Use diretórios vazios, privados e cifrados para a quarentena e os temporários. Execute os passos abaixo com caminhos absolutos corrigidos.

```bash
set -euo pipefail
set -C
umask 077
export GBOS_DEPLOYMENT=staging
bun infra/erp-certification/receipt.ts pq /absolute/tools/age "$PUBLIC_PIN" \
  /absolute/pin.json "$PIN_JSON_SHA256" /absolute/bucket.json /absolute/info.json /absolute/staging.sqlite.age
bun server/staging-archive.ts recover /absolute/tools/age /absolute/new-recovery \
  /absolute/offline/identity.txt /absolute/staging.sqlite.age "$CIPHERTEXT_SHA256" "$PLAINTEXT_SHA256" \
  "$PUBLIC_PIN" > /absolute/new-restore.json
bun infra/erp-certification/receipt.ts pq /absolute/tools/age "$PUBLIC_PIN" \
  /absolute/pin.json "$PIN_JSON_SHA256" /absolute/bucket.json /absolute/info.json /absolute/staging.sqlite.age \
  /absolute/new-restore.json
```

Retire os hashes do arquivo cifrado e do snapshot do selo autenticado. A primeira leitura deve informar `journal=pending`. A inspeção do formato não prova decifração. O segundo resultado deve trazer `pq-ciphertext-private-no-lock` e `logical-match`. Confira a decifração autenticada completa, os dois hashes antes de remover sessões, integridade, organização, schema, chaves estrangeiras, eventos, recibos, débito e crédito e hash do Razão. O banco restaurado tem sessões invalidadas e seu hash final pode mudar. Concilie também períodos, obrigações, estoque e registros posteriores e valide separadamente a propriedade dos dados de cada navegador. SQLite não contém todos os dados de IndexedDB nem substitui o D1.

Exija validação por outro custodiante ou outra estação offline e registre versão exata, horário, hash da geração, identificação do verificador, resultados e eventuais divergências, sem dados empresariais nem identidade privada. Um ensaio de CI com vetores públicos não satisfaz esta condição. Não remova, substitua ou promova nenhuma cópia. Qualquer descarte exige decisão posterior do proprietário, mesmo após aprovação técnica.

## Compatibilidade e reversão

Uma cópia histórica clássica não ganha proteção pós-quântica retroativa. Mantenha suas chaves e seus manifestos protegidos. Para emergência, em ambiente offline isolado, use apenas `recover-legacy` com o mesmo procedimento e hashes autenticados.

```bash
bun server/staging-archive.ts recover-legacy /absolute/tools/age /absolute/new-quarantine \
  /absolute/old-offline/identity.txt /absolute/old/staging.sqlite.age "$OLD_CIPHERTEXT_SHA256" "$OLD_PLAINTEXT_SHA256"
```

A entrada deve conter exatamente uma chave X25519 clássica. Não há fallback automático. Se uma geração nova falhar, pare a rotação e retenha todas as versões e chaves, inclusive originais. Use a última cópia **verificada** para comparação em isolamento. Em rollback do ERP mantenha o utilitário pós-quântico separado. Não use a restauração para substituir dados mais recentes, reativar sessões, alterar reservas D1 ou repetir pagamentos. Reconciliar divergências e reparar adiante exige aprovação específica.
