# eStockMerge • Custódia da chave de recuperação no Windows x64

Esta etapa pertence ao proprietário. Nenhum acesso remoto ou entrada de credencial é necessário. Não use GitHub, Render, Cloudflare, ChatGPT, área sincronizada, gravação de tela ou outra estação conectada para criar ou guardar a identidade. O programa não cria contas, não configura B2, não instala software e não envia dados.

1. Use uma estação Windows x64 confiável, com Python 3.11 ou posterior instalado. Obtenha o [ZIP oficial do age 1.4.0](https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-windows-amd64.zip) e confira a [publicação do autor](https://github.com/FiloSottile/age/releases/tag/v1.4.0) por canal independente. Copie o ZIP sem extrair e o arquivo `infra/erp-certification/owner.py` revisado para C:\Auditoria. Confira os hashes em uma segunda origem confiável. O SHA-256 esperado do ZIP é `127128b0b996b289f83515cf623665c720260cbfbb3546fbf5954e5f50b7b45f`.
2. Desconecte a rede. Conecte uma unidade removível cifrada com BitLocker, privada e sem sincronização. Confira que o BitLocker está ativo e que a unidade está desbloqueada. Neste exemplo a letra é E. Se a letra for diferente, ajuste apenas esse caminho. O programa depende de sua confirmação da proteção física e da criptografia da unidade.
3. Execute em PowerShell somente na estação offline. Confira o hash, a unidade e a ausência de gravação de tela antes de digitar OFFLINE.

```powershell
Set-Location -LiteralPath 'C:\Auditoria'
Get-FileHash -Algorithm SHA256 -LiteralPath '.\age-v1.4.0-windows-amd64.zip'
py -3 -I -B .\owner.py create 'C:\Auditoria\age-v1.4.0-windows-amd64.zip' 'E:\'
```

O modo create recusa um diretório existente. Usa age-keygen com -pq=false para produzir X25519, compatível com a release atual. Cifra e decifra um desafio aleatório. Apenas a impressão digital SHA-256 do destinatário público aparece. Se aparecer PARE, preserve a pasta existente e investigue antes de tentar novamente. Não substitua uma chave que já possa proteger cópias.

4. A pasta eStockMerge-staging-X25519 da unidade contém `identity.txt` privado e `recipient.txt` público. Guarde uma duplicata controlada da identidade em uma segunda mídia cifrada, em outro local físico. Mantenha a recuperação do BitLocker separada. Nunca envie a pasta completa. Na outra estação confiável e offline, usando a segunda mídia e a letra correta, confira a recuperação.

```powershell
Set-Location -LiteralPath 'C:\Auditoria'
py -3 -I -B .\owner.py verify 'C:\Auditoria\age-v1.4.0-windows-amd64.zip' 'E:\'
```

5. Confira as duas impressões por um canal independente. Compare também o SHA-256 do texto ASCII do destinatário no ponto de cifragem, sem quebras de linha. Só o arquivo público recipient.txt pode seguir para a etapa de cifragem. A chave privada fica offline nas duas mídias. Documente data, guardião e impressão pública. Aplique a política de rotação mantendo a chave anterior até validar a recuperação e o fim da retenção de todas as gerações antigas.
6. O desafio local prova que a chave funciona. A certificação ainda exige exportação cifrada aprovada, gravação e leitura da versão no B2, validação do hash e recuperação em Linux isolado com a identidade privada protegida em modo 0600. Não restaure no serviço ativo. Não envie a chave, os arquivos de backup ou os dados do ERP a esta conversa.
