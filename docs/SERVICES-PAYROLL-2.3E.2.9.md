# Serviços, folha e rastreabilidade das vendas · 2.3E.2.9

## Uso no ERP

1. Em Serviços, crie ou edite o catálogo. Preço e duração pertencem ao serviço reutilizável. A moeda aparece ao lado do preço.
2. Em Ordens de serviço, procure um cliente ou use Novo cliente. Monte o orçamento com serviços e produtos. Informe o desconto em dinheiro por linha, uma vez por linha. Confira o total líquido na moeda da ordem. Anexos ficam no perfil local e devem ser protegidos nas cópias de segurança.
3. Abra a ordem após revisar o orçamento. A partir da abertura as condições comerciais ficam preservadas. Inicie e conclua o trabalho. Cancelamento e reabertura de ordens sem faturamento exigem motivo e preservam o histórico.
4. Para gerar a cobrança sem receber dinheiro, use Faturar a prazo e confirme o vencimento. É uma venda administrativa com título a receber. A emissão de documento fiscal depende do processo fiscal da empresa. O PDV permanece disponível. Use somente uma via por ordem.
5. Confira os itens em Vendas e em Contabilidade → Livro-Caixa. Os títulos vinculados aparecem separados do movimento de caixa. Um item sem evidência suficiente permanece sem detalhamento.
6. Em Funcionários e folha, confira cadastro, competência, seleção, moeda, salário e vencimento. Preparar e revisar permitem desistir antes da confirmação. A confirmação reconhece despesa e obrigação a pagar. Uma baixa administrativa por si só não comprova transferência. Correções de obrigações já reconhecidas exigem revisão contábil, sem recriar a competência.

## Contratos e recuperação

- Não há alteração de esquema de SQLite, D1 ou IndexedDB. Os campos novos são aditivos. Ordens salvas nesta versão recebem schema 1 e usam os estados existentes. A referência de venda e o histórico indicam o faturamento. A competência e a identidade do funcionário são verificadas novamente na confirmação sob o controle de concorrência do Store.
- A folha estruturada com competência usa o adaptador de contas a pagar quando habilitado. O adaptador específico de folha também permite o caminho legado. Não altere essas flags para reprocessar obrigações. Confirme o vínculo entre título, evento e lançamento antes de investigar uma divergência.
- As operações administrativas desta versão continuam no armazenamento do perfil e da origem do ERP. Para validar o Preview, use um perfil de teste independente. Não importe registros reais. Em caso de interrupção, verifique a ordem, a venda, o movimento, a obrigação e o diário antes de qualquer nova tentativa.
- Em uma falha, suspenda edições, preserve o estado atual de cada perfil e valide uma cópia independente. A versão anterior pode não interpretar descontos novos. Prefira corrigir para frente se já houver registros novos. Antes de voltar a uma versão anterior valide a leitura em ambiente separado. Não restaure dados antigos sobre novos e não repita pagamentos.
