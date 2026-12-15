# eStockMerge • Guarda da chave pós-quântica no Windows x64

Use este procedimento exclusivamente em um computador confiável do proprietário, fora da rede. A identidade protege o acesso a todas as cópias cifradas com o mesmo destinatário. Guarde as identidades anteriores e os arquivos originais. A pasta nova tem um nome diferente.

## 1. Preparar os programas

Em outra máquina conectada, confira por uma segunda fonte confiável o hash do kit e o código de `infra/erp-certification/owner.py` na revisão aprovada da PR #33. A lista de hashes que acompanha o kit ajuda a detectar dano de transporte. Sozinha, ela não autentica o kit. Se os valores não coincidirem, pare.

Use o [ZIP oficial do age 1.4.0](https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-windows-amd64.zip) fechado e a [prova do autor](https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-windows-amd64.zip.proof). Confira a [release](https://github.com/FiloSottile/age/releases/tag/v1.4.0) e os dois signatários no [procedimento Sigsum](https://github.com/FiloSottile/age/blob/v1.4.0/SIGSUM.md). O kit já contém as duas distribuições necessárias para Windows, o age e o verificador. Não use um binário da variável PATH.

| Arquivo | SHA-256 |
|---|---|
| age-v1.4.0-windows-amd64.zip | `127128b0b996b289f83515cf623665c720260cbfbb3546fbf5954e5f50b7b45f` |
| age-v1.4.0-windows-amd64.zip.proof | `b126e9c46afc129590843203abe6774d81a4e973fc4d46bc835a1b00f6a68737` |
| sigsum-verify.exe | `b6b7ad757dcb03e83e32fc4250acf6012b38bfe6ae202e16bd078697c471d4f2` |

O verificador é uma compilação reproduzível para Windows do código oficial Sigsum v0.13.1, sem modificações e sem assinatura Authenticode própria. Para conferência independente, em Linux amd64 com Go 1.26.5 autenticado e módulos públicos verificados por `sum.golang.org`, execute em uma pasta limpa, fora da máquina que receberá a identidade.

```bash
export GOENV=off GOWORK=off GOPATH="$(mktemp -d)" GOOS=windows GOARCH=amd64 CGO_ENABLED=0
export GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org GONOSUMDB='' GOPRIVATE=''
unset GOBIN
go install -trimpath -buildvcs=false sigsum.org/sigsum-go/cmd/sigsum-verify@v0.13.1
sha256sum "$GOPATH/bin/windows_amd64/sigsum-verify.exe"
```

Não desative proteções do Windows. Se houver bloqueio ou divergência, não continue. Leve os programas conferidos em mídia separada para a estação offline. Extraia somente o kit externo em `C:\AuditoriaPQ`, mantendo o ZIP oficial interno intacto. Use Python 3.11 ou mais recente já instalado e verificado.

## 2. Criar uma única vez

Desconecte a rede física e o Wi-Fi. Desative gravação de tela e sincronização. Confirme que `E:\` é sua unidade local privada com BitLocker ativo e desbloqueado. Troque a letra se necessário. Essa proteção e o isolamento físico dependem da conferência do proprietário. Confira a impressão digital do script por canal independente antes de executá-lo.

```powershell
Set-Location -LiteralPath 'C:\AuditoriaPQ'
Get-FileHash -Algorithm SHA256 -LiteralPath '.\owner.py','.\age-v1.4.0-windows-amd64.zip','.\age-v1.4.0-windows-amd64.zip.proof','.\sigsum-verify.exe'
py -3 -I -B .\owner.py create 'C:\AuditoriaPQ\age-v1.4.0-windows-amd64.zip' 'E:\'
```

Digite `OFFLINE` somente após verificar as condições. O programa verifica os três hashes e a prova Sigsum antes de executar os binários age. Usa `age-keygen -pq` para gerar a identidade híbrida nativa ML-KEM-768 + X25519. Confere a chave pública derivada, cifra um desafio aleatório, exige uma única entrada `mlkem768x25519` no age-inspect e confere o resultado decifrado. Exibe apenas `PQ_OK` e o SHA-256 público. Em caso de `PARE`, preserve a pasta, inclusive após interrupção. Não repita a criação sobre a mesma pasta.

## 3. Confirmar a recuperação em outra estação offline

A pasta `E:\eStockMerge-staging-PQ-v1` guarda `identity.txt` privado e `recipient.txt` público. Mantenha uma segunda cópia física cifrada sob custódia separada, com a chave de recuperação do BitLocker guardada à parte. Não coloque a identidade no repositório, em nuvem, Render, B2, Cloudflare, GitHub, ChatGPT, terminal, área de transferência ou capturas. Não abra a identidade para copiar o texto.

Na segunda estação offline e confiável, confira de novo os programas e execute sobre a segunda mídia.

```powershell
Set-Location -LiteralPath 'C:\AuditoriaPQ'
py -3 -I -B .\owner.py verify 'C:\AuditoriaPQ\age-v1.4.0-windows-amd64.zip' 'E:\'
```

Compare os 64 caracteres do SHA-256 público nos dois computadores. A impressão digital é dos 1.959 bytes ASCII do destinatário, sem quebra de linha. Somente `recipient.txt` pode sair da custódia offline, em mídia destinada ao arquivo público. Confira a impressão digital por um canal independente antes da cifragem. Nunca envie a pasta inteira. O destinatário deve começar por `age1pq1`.

Este teste local do par de chaves ainda exige uma recuperação real do SQLite em armazenamento independente antes de aceitar uma nova geração. Siga o procedimento de [recuperação](BACKUP-PQ-2.3E.2.3.md). Não exclua, substitua nem remova a proteção de nenhuma cópia anterior.
