# eStockMerge 2.3E.2.4 | Preservação sob controle do titular

## Primeiro, proteja a única cópia

Os dados mais recentes podem existir apenas no perfil usado em https://estockmerge.com. Uma aba de Staging, uma cópia de 3 de dezembro e um login empresarial não comprovam que esses registros existem no servidor.

- Mantenha o perfil e a origem exatos. Não limpe dados do site, não reinstale o navegador, não importe o JSON antigo e não abra uma compilação nova sobre a única cópia.
- Pause lançamentos e confira se as últimas operações estão visíveis. Antes de fechar abas, trate confirmações pendentes como incertas. Não repita pagamentos, assinaturas ou envios.
- A versão 9715a10 lê o estado local e o botão antigo de exportar atualiza gbos:lastBackup. Ele não oferece as garantias de leitura da candidata. A inicialização da candidata pode migrar gbos:v1 para IndexedDB. Antes de autorizar uma troca de versão, preserve uma cópia consistente do perfil em mídia cifrada do titular pelo procedimento de backup local aprovado, com o navegador totalmente encerrado após conferir pendências. Mantenha o perfil original intacto. Uma cópia de perfil pode conter cookies, requer proteção integral e pode depender do mesmo usuário e computador. Não é um arquivo portátil do ERP.
- Nenhum script desta entrega lê o perfil. Não cole código no console. Não compartilhe o perfil nem o JSON. O titular deve iniciar a captura dentro do próprio ERP. Se o único caminho disponível alterar o perfil, aguarde um ensaio numa cópia integral isolada.

## Cópia manual na candidata após aprovação

1. Em dispositivo de confiança, verifique por via independente a mídia criptografada, o espaço disponível e o destino dos downloads. Desative sincronização de arquivos e compartilhamento. Os arquivos JSON são texto claro dentro do volume. A caixa de confirmação não atesta a montagem. Se o destino puder cair em Downloads, OneDrive, um disco aberto ou uma unidade remota, pare.
2. No perfil autorizado e sem atividades concorrentes, abra Configurações → Backup → Cópia para conferência. Verifique a empresa. Use Conferir sem alterar. A captura não envia registros a servidores, não abre carteira e não renova a sessão por iniciativa própria.
3. Confira as coleções. Zero representa lista vazia no documento confirmado. Não registrado representa campo opcional ausente. O que já havia sido normalizado por versões anteriores pode exigir análise separada. Compare totais com o ERP. Anote o SHA-256 completo, revisão e data em um registro offline separado. Se a revisão mudar, recomece.
4. Somente o titular autorizado confirma o destino e escolhe Salvar cópia local. Não use Restaurar backup. Mantenha a primeira cópia imutável. Faça outra cópia em mídia cifrada distinta, sob custódia separada. Releia os bytes independentemente.
5. No computador de recuperação offline use o verificador abaixo. Em caso de divergência ou erro, preserve as duas cópias separadamente. Um download solicitado não demonstra disponibilidade, procedência, autenticidade, completude empresarial ou recuperação.

### Limites da captura

- Origem da candidata em execução, cabeça confirmada de gbos:erp:v2, versão IndexedDB 1, depósito state, chave head, geração e revisão. Somente a empresa local já exibida. Nenhuma consulta de dados empresariais do servidor. O rótulo local não autoriza consultar uma organização hospedada.
- O envelope estockmerge-preservation v1 inclui os dados integrais de AppData e os comprovantes pendentes do escopo local conhecido na aba e no armazenamento persistente. Conserva identificadores, ordem, datas, moedas, valores e metadados. O campo legacySHA256 identifica o marcador de origem da migração, sem copiar um perfil anterior. Nenhum comprovante pendente é executável no verificador.
- 36 itens de inventário. São 22 listas do ERP, 11 do razão, comprovantes pendentes, configurações e o razão integral. Salários, liquidações, referências e cadastros podem estar aninhados. Cada resumo contém caminho, quantidade e hash dos bytes JSON da seção. Para campos opcionais ausentes, quantidade e hash são nulos. O corpo tem SHA-256 próprio. O limite é 100.000.000 bytes inclusive para o arquivo completo. Ultrapassá-lo exige um procedimento revisto, nunca um corte dos dados.
- Leituras repetidas verificam a mesma visão, geração, revisão, conteúdo e comprovantes. Não há transação distribuída entre IndexedDB, localStorage, memória de outras abas, servidor e blockchain. Pause todos os escritores. Verifique recibos pendentes em cada aba antes de fechar qualquer uma. Não há garantia de capturar operações posteriores ao corte.
- Não inclui arquivos externos e documentos do Copilot, memória de outros usuários, históricos de conversa separados, cookies, segredos, outros perfis, restaurações anteriores, Render ou D1. Preserve esses domínios em seus locais. Um registro de referência não equivale ao anexo original.

## Verificação offline independente

Use Node.js 24 previamente autenticado pelo titular, em uma sessão limpa e offline, sem módulos injetados. O verificador usa apenas a biblioteca padrão. Não instala dependências. Confirme o hash do programa por um canal de confiança independente. Substitua os caminhos por destinos locais reais em volumes já validados. Nenhuma letra específica de unidade é prova de criptografia. Execute um comando de cada vez.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\conferir.mjs
$arquivo = Read-Host 'Caminho completo do JSON na mídia protegida'
$pin = Read-Host 'SHA-256 completo anotado na origem'
if ($pin -notmatch '^[0-9a-fA-F]{64}$' -or (Get-FileHash -LiteralPath $arquivo -Algorithm SHA256).Hash -ne $pin) { throw 'PARE' }
node .\conferir.mjs verify "$arquivo" "$pin"
$LASTEXITCODE
```

Código 1 ou outra falha exige parada. Código 2 sinaliza formato histórico parcial ou comparação para revisão. Código 0 com VERIFIED_LOCAL_STRUCTURE confirma apenas a verificação estrutural do envelope local, hashes e invariantes especificadas. Inspecione todos os campos de revisão mesmo com zero. Dados desconhecidos e recibos pendentes não autorizam migração. O hash calculado novamente do mesmo arquivo não comprova autoria. Guarde os hashes e a aprovação do corte em registro independente autenticado.

Para um ensaio autorizado, apenas da nova cópia e numa máquina independente e sem rede, escolha uma pasta que ainda não exista dentro de um volume privado cifrado. Use um nome final simples de letras, números, sublinhado ou hífen.

```powershell
$novo = Read-Host 'Caminho absoluto NOVO para o ensaio isolado'
if (Test-Path -LiteralPath $novo) { throw 'PARE' }
node .\conferir.mjs drill "$arquivo" "$pin" "$novo"
if ($LASTEXITCODE -ne 0) { throw 'PARE. Isole a saída parcial.' }
```

Confira records.json, pending-evidence.json e verified.json. Este último só é emitido ao final e contém hashes das saídas. O ensaio relê os dados, confere o razão e se recusa a usar pasta preexistente. Não importa para o ERP. O teste automatizado adicional abre dados descartáveis em outro perfil sem rede e compara campo a campo. Dados reais exigem aprovação, isolamento e reconciliação próprios. Nunca restaure em cima da base atual.

Para comparar duas exportações já verificadas da MESMA empresa, com mapa de titularidade revisto pelo titular, mantenha a mais nova em $arquivo. Preserve os originais. Uma correspondência de nome ou do identificador local não basta. A comparação exige também continuidade das referências de pagamento e de diário.

```powershell
$anterior = Read-Host 'Arquivo histórico local'
$pinAnterior = Read-Host 'SHA-256 histórico de custódia independente'
node .\conferir.mjs compare "$anterior" "$pinAnterior" "$arquivo" "$pin" --same-company-reviewed
$LASTEXITCODE
```

O resultado de comparação sempre exige revisão. Verifique itens ausentes, alterados, adicionados e reordenados. O sinal supplierOverlap exige confrontar baixa, obrigação, recibo e razão. tagged364 conta o marcador documentado de 364 unidades menores, sem classificá-lo como receita ou tarifa. groupsWithUnallocatedBalance conta grupos de moeda e ambiente com saldo pendente. Não deduza uma taxa cambial da preferência atual. O verificador não certifica a cadeia, não cria qualquer ajuste e não reproduz instruções financeiras.

## Proteção externa em avaliação

O bloqueio Sigsum permanece. Os operadores age, VeraCrypt e os controles de arquivo da fase anterior seguem intactos. X25519 com o mesmo binário não resolve a autenticidade desse binário. O ensaio separado tests/erp_cms_compatibility.py usa exclusivamente vetores públicos OpenSSL, sem capacidade de processar banco ou chave de titular. O procedimento comercial aguarda revisão e autorização próprias.

No caminho convencional, autenticar de forma independente o binário e a compilação usados em cada computador. Somente o titular mantém a chave privada em ambiente offline, protegido, com custódia redundante. Conferir impressão digital do certificado público dedicado em segundo canal. Avaliar CMS AuthEnvelopedData em DER binário, AES-256-GCM, RSA-3072 OAEP com SHA-256 e MGF1 SHA-256. Conferir o envelope antes da liberação. Validar em duas máquinas o arquivo cifrado, adulteração e truncamento. Uma chave pública permite que terceiros produzam envelopes, por isso vincule origem, corte, versão e hashes a um recibo independente autenticado.

Cifrar antes de qualquer saída da origem. Nunca passar chaves ou senhas em argumentos, arquivos do projeto ou logs. Verificar primeiro o hash e a versão do objeto cifrado. Decriptar offline em destino novo cifrado e temporário, isolar toda saída até validar código de retorno, tag, hash do claro e consistência lógica. Falha não pode publicar uma saída parcial. Sem cópia independente comprovada, preservar todas as anteriores. Manter as chaves e leitores legados enquanto houver arquivos que dependam deles.

O controle retention.ts só avalia um inventário offline. Não faz upload, rotação, exclusão ou mudança de retenção. O bucket de Staging não está aprovado para dados reais. Mantenha a proteção de objetos inalterada, sem regra automática, sem credencial de exclusão e com cópia offline independente. A autorização financeira permanece zero.
