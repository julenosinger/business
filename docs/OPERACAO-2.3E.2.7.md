# Preservação e comprovação da recuperação · 2.3E.2.7

## Limites e ordem

As ferramentas desta revisão funcionam fora do ERP. A versão de execução é a #34, a anterior é a #31. Não aplique o blueprint histórico, que ainda aponta à #32. A mudança de versão, o reinício, a exportação de dados reais e a transferência para qualquer serviço dependem de decisões distintas. Os procedimentos abaixo não criam chaves nem concedem autorização.

### Proteger o perfil que contém os dados

1. No computador original, identifique o perfil, a origem exata na barra de endereço, a empresa e o último movimento confirmado. Pause os demais operadores. Se uma transmissão ainda aguarda confirmação, preserve a aba e o comprovante. Não tente reenviar, encerrar o navegador ou trocar de perfil até resolver a incerteza.
2. O código de produção 9715a10 lê o estado local em `gbos:v1`. A opção comum de exportar v1 também atualiza `gbos:lastBackup`. Por isso, para cumprir a exigência de nenhuma gravação no perfil original, **não use essa opção como se fosse a conferência nova**. Um arquivo preexistente pode ser preservado em quarentena. Não use o domínio de Staging para procurar registros da produção.
3. Antes de qualquer troca de versão, mediante aprovação do titular, mantenha uma cópia fria e cifrada do perfil completo. Confira o caminho em `chrome://version` ou `edge://version`, encerre normalmente o navegador e confira no Gerenciador de Tarefas que não há processos do navegador. Preserve o diretório de dados com a pasta do perfil e o arquivo Local State, em armazenamento local cifrado e sem sincronização. Não abra nem compartilhe a cópia de custódia. Compare localmente lista de caminhos relativos, tamanhos e SHA-256 dos arquivos na origem em repouso e no destino. Pare em caso de erro, arquivo bloqueado, link ou alteração. A cópia contém dados de acesso e pode depender da conta do sistema. Não é um backup lógico certificado. Não a envie ao B2. Nenhuma execução de código no console do navegador é necessária.
4. Somente em ambiente autorizado que já contenha os dados e a versão compatível, use **Configurações → Backup → Cópia para conferência → Conferir sem alterar**. O titular confere origem, empresa, revisão, geração, data, SHA-256 e 36 linhas, seleciona armazenamento cifrado sem sincronização, confirma a declaração e aciona **Salvar cópia local** uma vez. Caso a função esteja ausente, pare. Um ensaio de transição de v1 requer outro ambiente isolado e outra cópia de trabalho, preservando a imagem fria. Não faça a primeira migração sobre a única versão real.
5. No Windows, use `(Get-FileHash -Algorithm SHA256 -LiteralPath 'V:\PASTA\ARQUIVO.json').Hash.ToLowerInvariant()` somente se V: já tiver sido validado como volume protegido. Compare à referência integral vista no ERP e guardada em canal independente. A existência da unidade ou um hash no arquivo não comprovam sua autenticidade.
6. O painel verifica o estado confirmado duas vezes e lê novamente a revisão e os recibos antes do download. Mudança concorrente invalida a captura. Mantenha a pausa até verificar o arquivo e conferir de novo revisão e geração. O navegador não fornece transação entre um download do sistema e todas as abas. Recomece a leitura se houver mudança. Nunca repita uma operação financeira.

### Conferir em estação separada

Use a estação de custódia e os pré-requisitos de CUSTODIA-2.3E.2.5.md. Linux nativo isolado, armazenamento cifrado não sincronizado, sem histórico inseguro ou swap em claro, ferramentas e dependências autenticadas, OpenSSL 3.5.10, Node 24, Python 3.11 ou superior. Não altere age, VeraCrypt ou Sigsum. Não instale a identidade em host remoto. Os nomes em maiúsculas nas linhas abaixo representam caminhos ou hashes públicos ou de controle mantidos pelo titular. Não envie registros para o terminal remoto.

```sh
node /KIT/infra/real-recovery/conferir.mjs verify /MIDIA/COPIA.json SHA_FONTE
node /KIT/infra/real-recovery/conferir.mjs compare /MIDIA/ANTIGA.json SHA_ANTIGA /MIDIA/ATUAL.json SHA_ATUAL --same-company-reviewed
```

A comparação requer revisão humana prévia da organização e referências comuns de pagamento confirmado e lançamento. Retorna 2 para revisão. Uma origem moderna exige outra cópia moderna, mesma origem e escopo e contadores não regressivos. O resumo compara os hashes ordenados das 36 seções. Ausência resulta em `null`. Alterações em dados com o mesmo número de linhas não se confundem com igualdade. O estado de autenticação, memória, D1, SQLite, chat externo ao Store, anexos fora de AppData e documentos apenas referenciados precisam de inventários próprios. Valide vínculo e existência de cada arquivo. Não deduza que as 36 seções abrangem todo o computador.

### Cifra e recuperação

Escolha explicitamente o perfil. Use `browser` para a cópia moderna, `legacy-browser` somente para preservar bytes legados já existentes e `staging` exclusivamente para um snapshot SQLite destacado da organização de teste. O perfil legado sempre retorna revisão, gera `legacy-partial.json` e não autoriza importação nem liberação do corte. A ausência de recibos pendentes, origem, geração e revisão é desconhecida. Um JSON v1 não é convertido para v2.

O operador valida antecipadamente o binário e suas bibliotecas por origem autenticada, o certificado DER SHA-256 e a custódia offline da chave privada cifrada, com uma segunda cópia protegida e validada. Use pastas absolutas locais com permissão 0700 e arquivos restritos 0600. Execute seal e recover em diretórios de trabalho novos e vazios, em estações independentes, somente após a autorização correspondente. Os três comandos abaixo são etapas separadas. Não prosseguir automaticamente entre elas.

```sh
python3 -IBS /KIT/infra/real-recovery/custodia.py --offline-reviewed seal PERFIL SHA_BINARIO /MIDIA/cert.pem SHA_CERT_DER /MIDIA/FONTE SHA_FONTE
```

O resultado de seal contém `archive.der` e `private-manifest.json`. Preserve o manifesto somente em custódia privada, com SHA-256 e referência da fonte guardados separadamente e autenticados. Nunca publique o manifesto. Registre a associação independente de organização, origem, certificado, hora e SHA do escopo. Só quem possui a chave pode decifrar, mas qualquer detentor do certificado público pode produzir outra cifra. O hash do próprio objeto não demonstra autoria.

```sh
python3 -IBS /KIT/infra/real-recovery/custodia.py --offline-reviewed recover PERFIL SHA_BINARIO /MIDIA/cert.pem SHA_CERT_DER /ENTRADA SHA_FONTE SHA_MANIFESTO /CUSTODIA/identidade.pem
```

Reúna em /ENTRADA apenas DER e manifesto conferidos. A senha fica no terminal local seguro do OpenSSL. Não a passe em argumentos, variáveis ou scripts. A saída em /ENSAIO/isolated fica em quarentena. Somente após o titular preservar o SHA do recibo, outro revisor repete a auditoria independente sem chave privada.

```sh
python3 -IBS /KIT/infra/real-recovery/custodia.py --offline-reviewed audit PERFIL SHA_BINARIO /MIDIA/cert.pem SHA_CERT_DER /ENTRADA /ENSAIO/isolated SHA_FONTE SHA_MANIFESTO SHA_RECIBO SHA_ESCOPO
```

Código 1 indica falha e isolamento de qualquer resultado parcial. Código 2 exige análise inclusive de lacunas, moeda de custo, atribuição de ambiente e pendências. Código 0 comprova as verificações locais descritas. Nenhum deles concede autorização de importar, retransmitir ou publicar. Ensaie a abertura lógica em ambiente descartável autorizado, sem rede, sincronização, carteiras ou jobs. Compare IDs, versões, datas, ordem, valores em unidades mínimas, contas, inventário e anexos, eventos, idempotência e permissões. Revalide os hashes no revisor. Preserve a cópia anterior.

### Destino B2 privado

O único destino proposto é `estockmerge-erp-staging-vault-8fb5301`, para Staging. Não misture arquivos de produção ou de perfil real com esse escopo. Não há autorização de envio. Não instale credenciais nas ferramentas offline. Confirme conta e ID do bucket por canal administrativo confiável. Use acesso segregado, por bucket e prefixo, com gravação separada da leitura, sem remoção, gestão de bucket, retenção ou desvio de proteção. Controle somente de leitura verifica tipo allPrivate, visibilidade de política, Object Lock desligado, nenhuma regra de expiração ou CORS inesperada. Sem imutabilidade, mantenha outra cópia desconectada e de custódia separada.

Antes de qualquer proposta de envio, confira a conta inteira, inventário paginado de versões incluindo ocultas, uploads pendentes, franquias líquidas e cobranças de saída nos dois provedores. `retentionStatus` em retention.ts exige uma observação de até cinco minutos, disponibilidade comprovada, no máximo 100.000.000 bytes por objeto, 1.200.000.000 bytes no conjunto, sete janelas diárias e quatro semanais, um lugar de rotação. Só conte gerações com restauração independente comprovada. Limites operacionais não garantem preço. Custo incerto, lacuna de cobertura ou falta de espaço exigem revisão. Nenhuma eliminação automática.

Depois de autorização separada, use somente o DER e fixe a versão exata pelo fileId. A verificação opcional `audit-b2` é exclusiva para o perfil staging. Repita a linha audit com essa ação e acrescente `/CONTROLE/b2-version.json SHA_METADADOS`. O arquivo privado, restrito a 0600 e com hash independente, reúne quatro campos de dados sem credenciais.

- `expected` inclui accountId, bucketId, fileId, release da #31 ou #34 e slot daily ou weekly conferidos pelo responsável.
- `bucket` contém os campos mínimos accountId, bucketId, bucketName, bucketType, lifecycleRules, corsRules e fileLockConfiguration do inventário oficial.
- `file` inclui accountId, bucketId, fileId, action, fileName, contentLength, uploadTimestamp e fileRetention da versão recuperada. O caminho é `staging/sqlite-cms-v1/<SHA>/<slot>/<sha256-do-DER>.der`.
- `observedUTC` é o instante UTC ISO com +00:00 da consulta após o upload e antes do ensaio de recuperação. Use o arquivo baixado por esse fileId e um manifesto independente.

O cotejo verifica metadados fornecidos e bytes já auditados. Não acessa o B2 nem comprova que o provedor foi realmente consultado. Registre evidência autenticada da consulta separadamente.

### Persistência

O utilitário offline não executa no Render. Uma captura real exige primeiro um procedimento de cifra revisado no próprio host. Não extraia a base viva em claro. Use o snapshot consistente em volume privado com a rotina revisada VACUUM INTO, considerando o WAL confirmado. Sincronize, valide, cifre ainda no host, confira o DER e mantenha a identidade fora dele. Não envie WAL, SHM, JSON ou snapshot em claro. Não execute init.

Antes e depois de cada reinício que vier a ser autorizado, pause escritores. Confirme pelo plano de controle o serviço, o disco e a revisão de execução. O operador autorizado captura a saída agregada de preflight.ts em /app no mesmo instante. Requer volume correto, WAL e SHM, 0600, integridade, FKs, DDL, eventos, lançamentos e escopo. Não transforme ausência de WAL ou permissão em aprovação. Registre em dois JSON compactos, sem chaves repetidas, os campos `observedUTC` em ISO UTC com milissegundos e Z, `service`, `disk`, `deploy`, `sha` e `result` com o objeto agregado. Mantenha hashes independentes. Execute localmente com Bun 1.4.5.

```sh
bun /KIT/infra/erp-certification/continuity.ts /CONTROLE/staging-before.json SHA_ANTES /CONTROLE/staging-after.json SHA_DEPOIS
```

Uma coincidência atesta apenas as observações. Prove reinício pelo evento de plataforma e processo, teste sessões à parte e reconcilie qualquer nova alteração antes de repetir a medição. Não execute operações no intervalo. Até uma tentativa idempotente pode acrescentar um evento legítimo de auditoria. Nunca reenvie pagamento como teste. O rollback é de código compatível no mesmo armazenamento. Não reponha banco antigo nem reative sessões de uma restauração.
