# Conferência empresarial e recuperação isolada

Este roteiro complementa PRESERVACAO-2.3E.2.4.md e CUSTODIA-2.3E.2.5.md. O estado inicial é bloqueado para produção. A CI e o ensaio local não autorizam publicação em Staging, restauração, movimentação financeira ou transferência de arquivos.

## Origem, sigilo e prova

A cópia atual pertence ao perfil e à origem que registraram os últimos atos da empresa. A aplicação da PR #34 inclui a cópia para conferência. A produção 9715a10 não inclui esse painel. Um Preview, uma nova instalação ou outro navegador não veem o IndexedDB original. Não abra ferramentas de importação nesse perfil. Preserve o dispositivo. Não limpe dados, não sincronize pastas e não force atualização.

1. Resolva envios incertos por consulta dos recibos. Não repita uma operação. Suspenda outros escritores. Antes de mudar a aplicação, o titular deve aprovar e proteger uma cópia fria do perfil completo no dispositivo original com o navegador fechado. Cookies e chaves do sistema exigem guarda restrita. Não transfira esse perfil.
2. Somente em versão compatível, após conferir origem, empresa e permissões, o titular inicia Configurações → Backup → Cópia para conferência → Conferir sem alterar. Revise os 36 componentes. Ausência de histórico aparece como desconhecida. Um zero observado é diferente de um histórico ausente. Confirme e salve apenas em armazenamento local cifrado e verificado. Nenhum perfil real é necessário para testar a ferramenta.
3. Preserve o hash exibido, a geração e a revisão em um registro independente. Verifique o arquivo no destino. Descarte a hipótese de completude em caso de mudança concorrente, revisão ausente, recibo pendente, moeda desconhecida ou falha de leitura. Preserve a evidência. Não restaure a cópia antiga.
4. O arquivo cobre o Store confirmado e comprovantes pendentes no escopo atual. Não inclui outras empresas, anexos externos, chaves, cookies ou todas as conversas do navegador. Um escopo local identifica a origem do arquivo. A vinculação à empresa hospedada depende de revisão e identidade ERP comprovada.
5. Compare apenas offline com a referência anterior autorizada, pelo procedimento em CUSTODIA. Exija continuidade dos identificadores, eventos, datas, valores inteiros por moeda, períodos, referências bancárias e matérias pendentes. Mantenha comprovantes de envio em quarentena, sem reexecução.

## Cifra e verificação por segundo responsável

Somente mediante autorização, use uma estação Linux local confiável e desconectada, sem gravação de terminal ou envio de diagnósticos. Confira as assinaturas do sistema e a procedência dos binários e bibliotecas. Exija mídia cifrada verificada, suporte a O_TMPFILE e links locais sem substituição, pastas novas 0700 e arquivos 0600. A preparação e o ensaio precisam de destinos separados. Não use /data, o repositório, pastas sincronizadas ou armazenamento de produção.

O titular mantém a identidade fora do host, em duas mídias cifradas de custódias separadas. Use geração offline pelo próprio titular com OpenSSL verificado, RSA de pelo menos 3072 bits, expoente 65537 e PKCS#8 cifrado com senha longa por terminal protegido. Não use senha em argumento, variável, arquivo ou log. Confira por canal independente o DER do certificado e a chave pública correspondente antes de cifrar. O destinatário público dos testes é rejeitado pelo programa operacional. Não há geração de identidade ou alteração dos controles age, Sigsum e VeraCrypt neste procedimento.

Use seal e recover conforme o documento da 2.3E.2.5. A cifra v1 permanece compatível. Autenticação GCM comprova integridade com a chave de conteúdo. Qualquer detentor do certificado público pode produzir outro envelope. O registro independente assinado ou conferido por duas pessoas deve vincular origem, empresa, revisão, data, impressão digital do certificado, hashes da fonte, manifesto e recibo. Registre também o scopeSHA256 do manifesto privado na estação de origem após verificar a empresa. Não derive os valores esperados do pacote recebido.

Em uma segunda estação autorizada, após recuperar para pasta inédita, faça a conferência local abaixo. Cada argumento em maiúsculas é uma referência externa previamente conferida. O modo audit não abre identidade nem escreve na recuperação.

```sh
python3 -IBS /KIT/infra/real-recovery/custodia.py --offline-reviewed audit browser SHA_BINARIO /MIDIA/cert.pem SHA_CERT_DER /ENTRADA/sealed /ENSAIO/isolated SHA_FONTE SHA_MANIFESTO SHA_RECIBO SHA_ESCOPO
```

Para o SQLite de Staging use staging no lugar de browser. O modo audit recalcula provas e verifica o resultado depois da descriptografia. A verificação da tag acontece no recover. O código 1 exige parar, o 2 indica pendência e o 0 confirma as correspondências técnicas. Nenhum resultado dispensa conciliação independente. Uma pasta interrompida fica isolada mesmo que haja um arquivo inteiro. Nunca reutilize o destino. Só autorize o descarte supervisionado de uma cópia depois de recuperar a substituta.

A captura do SQLite requer snapshot consistente que incorpore o WAL. O CMS offline aceita somente cópia destacada e fechada. Não copie o arquivo vivo, não faça checkpoint manual e não transfira um banco em claro. Sem cifra aprovada ainda na origem, suspenda qualquer extração do Render. O restauro lógico subsequente precisa de outro caminho vazio e remoção das sessões na cópia. Exija igualdade do hash financeiro, migrações 1 a 9, referências, totais e recibos. A evidência original permanece em quarentena.

B2 fica sem transferências. Antes de nova decisão confirme o bucket privado, prefixo exclusivo, versões, uploads inacabados, Object Lock desligado, ciclo de vida sem exclusão, limites de conta e custo marginal zero. Separe gravação, inventário e recuperação, sem apagar versões. Somente o arquivo cifrado poderá sair com autorização. A política local mantém sete diárias e quatro semanais, um espaço de rotação, 100 MB por arquivo e 1,2 GB no total. Conte todas as versões. O manifesto e os recibos são privados.

## Par de releases para Staging

A PR #34 e a versão da #31 são conferidas por check_pair.py com os hashes previamente fixados. A fase 2.3E.2.6 muda somente ferramentas e validação. O arquivo render.yaml herdado cita a #32. Não aplique esse blueprint nem execute primeira inicialização. A função de inspeção desta revisão permite leitura da #34 no serviço de Staging identificado. Use apenas o código revisado e autorizado na sessão administrativa correta. Verifique em separado o identificador administrativo do disco. Uma resposta de saúde não mede a consistência do WAL.

Após autorização e recuperação independente, pause gravações. Fixe o SHA da #34 no serviço existente e em GBOS_RELEASE. Use serve, porta da plataforma, uma instância e o volume atual. Valide a saúde direta antes do Preview rc com o mesmo SHA. Divergências de versão devem fechar a ponte. Verifique login ERP, renovação, CSRF, permissões, logout, doze especialistas e ausência de gasto antes de liberar escrita. Faça ensaios de interrupção apenas com dados de teste autorizados e sem pagamentos.

Para voltar, mantenha a pausa, reconcilie recibos incertos, confirme a compatibilidade do estado mais recente, retorne o serviço ao SHA da #31 e republique o pacote correspondente em rc. Não aplique SQL, não restaure estado antigo e não reverta IndexedDB. A #31 não oferece o login inicial da #32. Em caso de incompatibilidade, mantenha o bloqueio de gravações e prepare uma correção para frente. Zero ativação de produção por este fluxo.
