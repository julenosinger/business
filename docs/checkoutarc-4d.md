# Vendas de homologação

A fase 4D substitui a página informativa do preview por um carrinho isolado.
O preview público permite montar a venda e conferir Varejo e Atacado.
O botão de geração permanece desabilitado. O catálogo fixa preços em USD
e não lê dados, credenciais ou saldos do PDV. A venda de teste fica na aba
até selecionar Nova venda ou fechar a aba. Fechar a aba não cancela o link.

## Teste local com o servidor 4C

1. Configure e inicie o servidor descrito em checkoutarc-4c.md em 127.0.0.1 na porta 3214.
2. Em outro terminal privado, use ARC_BRIDGE_MODE=arc_testnet e a mesma
   ARC_BRIDGE_ORIGIN HTTPS do servidor 4C. Defina ARC_SALES_TOKEN com o valor
   da credencial de uma única organização de teste em ARC_BRIDGE_TENANTS.
   Execute `bun server/checkoutarc/preview.ts` na raiz do projeto.
3. Abra http://127.0.0.1:3215 em uma máquina dedicada de homologação.
   O servidor local assume um operador confiável. Não publique, não use proxy
   externo e não compartilhe a máquina com usuários sem autorização.
4. Monte o carrinho e gere o link. Após a primeira tentativa o carrinho fica
   bloqueado. Repetir a solicitação usa o mesmo identificador. Se o servidor
   estiver indisponível, restaure a conexão e clique em Tentar novamente.
5. O painel lê o histórico local a cada 15 segundos enquanto acompanha a venda.
   Atualizar situação também consulta o CheckoutArc. Confirmação e reembolso
   dependem do servidor 4C e do webhook assinado ou de reconciliação manual.

O recebimento usa USDB na Arc Testnet. Nenhum lançamento é criado no ERP.
A integração com vendas reais requer validação da venda no backend autenticado,
sem reutilizar este catálogo ou expor o servidor local.
