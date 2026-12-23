# eStockMerge 2.3E.2.5 — Conferência e recuperação local

## Limites

Ferramentas de operador fora do aplicativo. Não publicam, não importam dados, não configuram a nuvem e não autorizam transferências. Não há geração de chaves. O protocolo age pós-quântico continua pendente de Sigsum e permanece separado. O perfil CMS é uma alternativa convencional que exige aprovação antes do uso real.

**Preserve o perfil original.** A versão de produção 9715a10 ainda não inclui a cópia de conferência. Um Preview tem outra origem e outro IndexedDB. Não o use para obter o banco da produção. Não limpe, atualize à força, sincronize ou restaure esse perfil. Antes de alterar a versão, o titular deve aprovar e manter uma cópia fria do perfil completo com o navegador fechado, sob a mesma proteção do dispositivo e sem envio externo. Essa cópia pode incluir cookies e depender do sistema operacional. Não serve como certificado de recuperação.

## Cópia do navegador

1. Somente depois de aprovar o ambiente original e conferir a empresa, pause os outros escritores. Não feche uma aba com envio financeiro incerto. Guarde o recibo e não repita a operação.
2. Na versão compatível, o titular inicia **Configurações → Backup → Cópia para conferência → Conferir sem alterar**. Confira a revisão, a origem e as 36 linhas. A ausência de histórico opcional aparece como desconhecida. Nenhum contador ausente vale zero.
3. Use uma pasta exclusivamente local em volume cifrado, sem sincronização, histórico de área de transferência ou pasta Downloads desprotegida. Registre à parte o SHA-256 completo exibido, o horário, a empresa, a origem, a revisão e a geração. Salve uma vez. Confira o arquivo no destino. Se houver divergência, não reutilize o resultado. A captura é do estado confirmado naquele instante.
4. As 36 seções cobrem AppData, livro e recibos pendentes do escopo. A cópia não inclui cookies, chaves, a memória de uma aba inacessível, o banco SQL, o D1 nem arquivos ou conversas armazenados fora de AppData. Pode conter dados pessoais e financeiros. Um vínculo em JSON não prova a existência do anexo externo. Inventarie esses objetos separadamente. Não transmita o JSON ou o manifesto.
5. Em equipamento isolado, execute o verificador de estrutura com Node 24 confiável. Os nomes em maiúsculas abaixo são marcadores locais. Um hash fornecido pelo próprio arquivo não autentica sua origem.

```sh
node infra/real-recovery/conferir.mjs verify /VOLUME/ARQUIVO.json SHA256_ANOTADO
```

O verificador separa arquivos antigos como LEGACY_PARTIAL, com código 2. O estado VERIFIED_LOCAL_STRUCTURE testa estrutura. Revise contagens desconhecidas, alertas contábeis e recibos. O arquivo de 03/12 jamais vira a cabeça atual.

## Pré-requisitos do operador

Use Linux nativo confiável, Python 3.11+ com sqlite3.deserialize, Node 24 e OpenSSL 3.5.10 em /usr/bin/openssl. O computador de recuperação deve ficar fisicamente desconectado. Não use Shell de nuvem, SSH, WSL conectado ou computador com sincronização. O kit não certifica Windows Home, VeraCrypt ou a origem de um executável. Antes do isolamento, valide a distribuição assinada, o pacote OpenSSL e libcrypto, Node, Python e o código por canal independente. Use apenas ferramentas e diretórios confiáveis no PATH. Não confie no hash local de um executável desconhecido. Mantenha swap desativada ou cifrada, sem gravação de terminal ou coleta de falhas.

A pasta de trabalho deve ser nova, vazia, local em volume cifrado verificado e fora do repositório, com modo 0700. Use arquivos 0600 do próprio usuário, sem links. Reserve RAM para várias cópias da entrada e espaço para o ensaio. Limite de 100.000.000 bytes por arquivo, inclusive o envelope final. A confirmação offline exige também que nenhuma interface além do loopback esteja administrativamente ativa. Essa verificação adicional não comprova isolamento físico nem proteção do volume.

O titular precisa de certificado X.509 PEM de uso exclusivo para recuperação, válido, chave RSA 3072–16384 bits com expoente 65537 e identidade correspondente em PKCS#8 cifrada, exclusivamente sob sua guarda. Confira o SHA-256 do DER do certificado por outro canal. Não use a chave pública de teste. Não crie identidade, não copie chave privada e não mova o banco com este procedimento. Mantenha uma segunda cópia de recuperação offline sob custódia independente. A senha só pode ser solicitada pelo terminal seguro do OpenSSL na estação de recuperação.

## Convenção de uso após autorizações

O procedimento abaixo é uma especificação para execução futura. Os argumentos são caminhos e hashes, nunca o conteúdo de uma chave, senha ou token. Substitua os marcadores por caminhos locais absolutos e hashes em hexadecimal minúsculo. No primeiro equipamento, só é necessário o certificado público. Entre na pasta vazia protegida antes de executar.

```sh
python3 -IBS /KIT/infra/real-recovery/custodia.py --offline-reviewed seal browser SHA_BINARIO /MIDIA/cert.pem SHA_CERT_DER /VOLUME/ARQUIVO.json SHA_FONTE
```

A saída inclui sealed/archive.der e sealed/private-manifest.json. O SHA-256 mostrado depois de SEAL é do manifesto privado. Conserve o manifesto, o hash independente da fonte, o hash do certificado e o hash do manifesto em custódias protegidas, separadas do objeto. Associe-os a empresa, revisão, geração, responsável e data em registro assinado ou conferido por dois responsáveis. A criptografia autenticada detecta alterações. Qualquer pessoa com o certificado público pode cifrar outro conteúdo. Sem referência externa confiável a autoria e a atualidade não estão estabelecidas.

Em uma segunda estação offline, com diretório de trabalho vazio e autorizado, reúna o DER e o manifesto privado verificado na pasta /ENTRADA. A identidade local permanece em sua mídia. Use a mesma validação do pacote de ferramentas. Somente o caminho da identidade aparece na linha de comando.

```sh
python3 -IBS /KIT/infra/real-recovery/custodia.py --offline-reviewed recover browser SHA_BINARIO /MIDIA/cert.pem SHA_CERT_DER /ENTRADA SHA_FONTE SHA_MANIFESTO /MIDIA/identidade-pkcs8.pem
```

Código 1 significa parar e isolar qualquer pasta parcial. Código 2 exige análise de pendências e impede a certificação. Código 0 valida os bytes e as verificações descritas, sem atestar os saldos reais ou autorizar migração. Não use saídas de execução interrompida. O hash após RECOVER é do recibo. Registre-o independentemente. A ferramenta retém em memória qualquer saída provisória do OpenSSL até validar o resultado e a integridade. Nunca redirecione a saída direta de cms -decrypt para um banco.

Após autorização para o ensaio em mídia separada, use o diretório recém-criado isolated. O destino do drill precisa ser inexistente.

```sh
node /KIT/infra/real-recovery/conferir.mjs drill /ENSAIO/isolated/verification.json SHA_FONTE /ENSAIO/revisao_nova
```

Confira registros, IDs, timestamps, ordem, movimentos, saldos por ambiente e moeda, custos documentados, vínculos, eventos e chaves de idempotência contra a fonte. Não publique o recibo privado. Nunca reenvie pendências. O ensaio de reidratação em navegador descartável exige aprovação separada e bloqueio de rede, automações e carteiras. Nenhuma restauração no perfil original é permitida.

## SQLite

Use somente um snapshot destacado e conferido, gerado pelo procedimento aprovado de VACUUM INTO, com transações já confirmadas no WAL, verificação de integridade, chaves estrangeiras e sincronização de disco. Nunca copie o arquivo ativo isoladamente. Nunca exporte WAL, SHM ou SQLite em claro. Antes de levar bytes para fora do Render, é obrigatório validar e aprovar um processo de cifra na origem ou uma rota de custódia equivalente. **O utilitário offline não é um exportador para o Render.** Essa etapa permanece bloqueada para dados reais.

Para ensaios locais, substitua browser por staging com staging.sqlite como único arquivo em diretório destacado. O verificador exige esquema e DDL da versão 9, organização de Staging, encadeamento de lançamentos e eventos e ausência de sidecars. Um lançamento sem ambiente documentado permanece separado e exige revisão. O arquivo recuperado quarantine.sqlite é evidência restrita. Não o conecte ao servidor. O ensaio seguinte usa uma cópia em pasta nova, a rotina de restore do repositório e outro destino inexistente. Ela descarta sessões recuperadas. Compare o hash lógico das tabelas restantes e revalide permissões. O hash físico pós-VACUUM pode diferir. O exercício automatizado usa apenas dados fictícios.

## Testes reproduzíveis

No repositório limpo com dependências congeladas, disponibilize apenas os vetores públicos ee-cert-3072.pem e ee-key-3072.pem da suíte oficial OpenSSL 3.5.0 test/certs em diretório separado. Os testes conferem as duas impressões digitais antes de usar os vetores. O caminho operacional rejeita esse destinatário público. Nunca forneça uma identidade própria ao teste.

```sh
python3 -IBS tests/erp_cms_compatibility.py /VETORES_PUBLICOS
python3 -IBS tests/erp_cms_rehearsal.py /VETORES_PUBLICOS
python3 -IBS infra/real-recovery/check_pair.py /PACOTES/candidate /PACOTES/rollback
```

O teste cria e remove apenas seus diretórios temporários. A recuperação em processo diferente no mesmo computador não equivale à restauração por outro operador em uma estação independente.

## B2 e retorno de versão

Nenhuma transferência habilitada. Para o bucket privado estockmerge-erp-staging-vault-8fb5301, exija autorização específica antes de qualquer acesso de gravação. Só o DER pode sair sob essa autorização. Credenciais separadas por função, bucket e prefixo, sem exclusão nem alteração de retenção. Object Lock desligado. Mantenha sete diárias, quatro semanais e no máximo uma versão transitória. Conte todas as versões e uploads interrompidos. Limite de 1,2 GB decimais, zero custo incremental verificado antes de cada operação. Sem inventário confiável, pare. Não remova a última cópia restaurável.

O par verificado para Staging usa a PR #34 e o retorno à #31. Nunca aplique o render.yaml antigo diretamente, nem a inicialização ou migrações de um pacote anterior. Use o serviço existente, o SHA correspondente, o comando serve e a mesma montagem. O pacote serve para verificação e futura republicação autorizada, sem executar mudanças. Keep-alive, sessão corporativa, D1, razão, inventário e reservas precisam de validação própria. Um retorno de código não reverte dados.
