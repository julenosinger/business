# Comunicação de homologação 4C

O servidor Bun separado atende em 127.0.0.1 na porta 3214. Execute
`bun server/checkoutarc/index.ts` na raiz em ambiente de teste exclusivo.
Preserve o arquivo checkoutarc-4c.sqlite entre reinícios. Ele contém o vínculo
entre venda e identificador aleatório e deve ter acesso restrito. Após perda
da base, restaure o backup antes de repetir qualquer pedido.

## Configuração privada

Nos dois servidores use ARC_BRIDGE_MODE=arc_testnet, ARC_BRIDGE_KEY e
ARC_BRIDGE_SIGNING. Gere cada segredo separadamente com 32 bytes aleatórios
em hexadecimal minúsculo. Nunca exponha ao navegador. No ERP configure
ARC_BRIDGE_ORIGIN com a origem HTTPS do checkout de testes sem barra final,
e ARC_BRIDGE_TENANTS com objeto JSON de organização para segredo exclusivo
do servidor chamador. Cada organização tem seu próprio espaço de vendas.
Todas compartilham uma única carteira de homologação. Não há liquidação
individual por lojista.

No CheckoutArc use BlindPay Development, USDB, ARC_BRIDGE_TEST_INSTANCE
com o ID da instância de desenvolvimento verificada e ARC_BRIDGE_CALLBACK
com a URL HTTPS do receptor /api/checkoutarc/webhook. Publique somente
essa rota no proxy reverso de homologação. A conferência de ID é local,
sem consulta externa ao tipo da instância. O preview 4B segue estático.

## Operação

O backend de confiança envia POST /api/checkoutarc/session com Bearer
da organização e dados de uma venda de teste validados no servidor.

```json
{"sale":"TEST-10","amount_cents":5000,"currency":"USD","settlement_token":"USDB","environment":"arc_testnet"}
```

Repita a mesma chamada para reconciliar após falha. Use um novo ID apenas
para outra venda. POST /api/checkoutarc/status recebe apenas sale com o
mesmo Bearer e lê o histórico local. Callbacks usam HMAC SHA-256 sobre
timestamp, ponto e corpo original com tolerância de cinco minutos.
O webhook da BlindPay permanece no CheckoutArc.

## Testes

Execute `bun run test` e `bun integration/checkoutarc-4c.mjs` com o CheckoutArc
ao lado ou CHECKOUTARC_DIR absoluto. O último usa SQLite em memória,
simula a transição do provedor e encaminha chamadas entre os handlers sem rede.
