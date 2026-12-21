# Ordens, sinais e recebimentos administrativos

A ordem e o catálogo continuam em Serviços. A aprovação fixa as condições comerciais da ordem e o histórico conserva as transições com data. A edição do catálogo não altera a ordem aprovada. O orçamento inicial aparece quando há registro do valor original. O trabalho pode estar concluído e ainda ter saldo em aberto.

## Uso no Preview

1. Em Serviços → Ordens de serviço, crie o orçamento e escolha o cliente, os serviços, produtos e descontos. Registre a aprovação. Se houve sinal, use **Aprovar com sinal** ou **Registrar sinal** e confira o documento, valor, forma e data.
2. Inicie e conclua a execução. Para uma venda avulsa com os mesmos itens identificados e condições, **Conferir vínculo** exige uma decisão explícita acompanhada da referência e justificativa. Se faltarem provas, deixe pendente. O vínculo mantém o cliente original do PDV e não altera os livros. Não pague nem fature novamente uma venda existente.
3. Escolha **Faturar a prazo** ou **Cobrar no PDV**. Confira cliente, ordem, preços, saldo e parcelas. Uma entrada registrada neste momento corresponde a valor efetivamente recebido. Voltar às ordens antes de confirmar não gera venda.
4. Registre baixas posteriores na ordem ou em **Contas a pagar e receber**. A referência deve identificar o comprovante na mesma ordem e título. Em caso de dúvida depois de uma interrupção, confira o histórico e o saldo antes de tentar novamente. Nunca repita uma transferência.
5. Abra **Contabilidade → Livro-Caixa**. As seções por data da venda ou compra permitem consultar títulos ainda em aberto. A tabela segue a data efetiva de caixa. Expanda os detalhes de um pagamento para consultar estoque, fornecedor, conta, eventos e razão. Vínculos ausentes não são deduzidos por semelhança de nome, valor ou data.

## Controles e conciliação

| Ato administrativo | Débito | Crédito |
| --- | --- | --- |
| Sinal confirmado antes da fatura | Caixa | Adiantamento de cliente |
| Faturamento a prazo | Clientes | Receitas de serviços e/ou vendas |
| Aplicação de sinal | Adiantamento de cliente | Clientes |
| Baixa posterior | Caixa | Clientes |
| Produto vendido com custo documentado | CMV | Estoques |

O sinal utiliza o subtipo `customer_advance`. Em plano antigo, o código 2320 só é acrescentado no primeiro sinal confirmado se estiver livre. Uma colisão sem o subtipo impede a gravação. Cancelar a execução não devolve o sinal. O passivo permanece aberto para conferência e devolução autorizada. Uma baixa administrativa não certifica liquidação externa.

As parcelas dividem o saldo de um único título, em unidades mínimas. Sobrando unidades na divisão, as primeiras parcelas recebem uma unidade a mais. O título vence na primeira parcela ainda em aberto. Referência normalizada, saldo esperado, sequência por conta, chaves de evento e atualização condicional da revisão do Store protegem o reenvio. Venda, movimentos, registros auxiliares e contabilidade são confirmados juntos. A garantia de concorrência se aplica às abas do mesmo perfil e origem. Não existe sincronização automática de bases entre dispositivos.

## Compatibilidade e recuperação

Os campos novos são opcionais. O exportador mantém as coleções existentes. Não há migração de SQLite, D1 ou de contratos. Antes de atualizar, feche abas antigas após concluir os registros. Não mantenha duas versões escrevendo no mesmo perfil. O titular preserva uma cópia de verificação no próprio ambiente protegido e confirma o manifesto em um destino de recuperação independente. Nunca importe sobre dados mais recentes.

Se a validação do Preview falhar, interrompa os lançamentos e registre o último identificador confirmado. Compare o manifesto do pacote anterior, o destino de Preview e os vínculos. Se a versão nova já registrou sinais ou parcelas, mantenha os clientes sem escrita e priorize corrigir a versão nova. A versão anterior desconhece o passivo e as aplicações. Só reenvie o pacote anterior em `rc` após comprovar compatibilidade dos dados em cópia separada. Não reverta saldos, recibos ou reservas. Confira hashes, cabeçalhos das APIs, lançamentos e saldos, sem reexecutar operações.

Para repetir os testes de interface, use somente perfis novos e descartáveis. Sirva o build pelo Vite Preview em 127.0.0.1 nas portas 4179 para `administration.py` e 4180 para `service_cycle.py`. Execute os scripts de `tests/browser/persistence` com a variável CHROMIUM e a opção `--shots` apontando para um diretório de evidências. O modo hospedado destes testes só aceita a origem de Preview autorizada e bloqueia gravações HTTP.
