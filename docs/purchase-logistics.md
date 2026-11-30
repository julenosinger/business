# Automação de compras + Logística Global

Integração do fluxo de compras com a Logística Global e correção do "Pago agora".

## O que mudou

### 1. "Aguardar recebimento" cria remessa na Logística Global

Ao registrar uma compra marcando **"Aguardar recebimento da mercadoria"**:

- A compra é criada com `stockPosted: false` (estoque ainda não muda), como antes.
- Uma **remessa de entrada** é criada automaticamente na Logística Global, ligada à compra
  (`orderRef.kind = 'purchase'`), com status **`ready`** (aguardando recebimento) e os itens da compra.
- O estoque **só** muda ao confirmar o recebimento.

### 2. "Marcar como recebido" na Logística

Na remessa de entrada ligada a uma compra, o painel de recebimento ("Conferir e receber") agora
pode ser usado direto do status `ready` (antes exigia `delivered`). Ao confirmar:

- O estoque aumenta pelas quantidades aceitas.
- O custo médio ponderado é recalculado (`receiveGoods`).
- A compra é marcada como `stockPosted: true`.
- A contabilidade é lançada automaticamente quando o adaptador `purchases` está ligado
  (`autoPost` → evento `purchase.recorded`).

### 3. "Pago agora" não liquida sem evidência

Ao registrar com **"Pago agora"**, a compra **não** é mais liquidada automaticamente:

- Antes: criava uma saída no Livro-Caixa (já "paga").
- Agora: cria uma **conta a pagar (aberta)** com vencimento hoje, que só é baixada quando houver
  liquidação real (tesouraria ou registro de pagamento).

### 4. Compra sem "Aguardar recebimento"

Continua somando estoque + custo médio imediatamente (sem remessa), e a obrigação vira conta a pagar
até ser liquidada.

## PURCHASE-LOGISTICS 1.1 — recebimentos parciais e excedentes

### Recebimento parcial

Na remessa de entrada ligada a uma compra, o usuário pode receber **menos** do que a quantidade pedida:

- Estoque e custo médio sobem **apenas pela quantidade aceita** (nunca a pedida inteira).
- A compra fica **parcialmente recebida** (`receivedQty` < total); a remessa permanece aberta.
- O painel mostra "Já recebido X de Y" e permite receber o restante depois (o campo "Recebido" já vem
  preenchido com o que falta).
- A contabilidade lança apenas o valor correspondente à quantidade aceita em cada recebimento
  (`purchase.recorded` entra na primeira baixa; os recebimentos seguintes somam estoque sem relançar).

### Excedente

Receber **mais** do que o pedido exige **confirmação explícita** (checkbox "Receber excedente"):

- Sem confirmação → rejeitado com `excess_not_confirmed` (estoque não muda).
- Com confirmação → o estoque e o custo médio sobem pela quantidade real; o excedente é valorizado pelo
  custo atual do produto e registrado no evento da remessa (`fields` inclui `excess`), mantendo rastro.

### Integridade do estoque

- Recebimento de remessa totalmente recebida é bloqueado (`already_received`) — idempotência.
- Quantidade/valores inválidos e itens fora da remessa são rejeitados (`invalid_receipt`/`unknown_product`).
- Divergência (falta, sobra, danificado) exige nota (`receipt_note_required`).
- Remessa sem compra continua recebendo **uma única vez**, como antes.

## Arquivos

| Arquivo | Mudança |
|---|---|
| `src/lib/store.tsx` | `recordPurchase`: "Pago agora" vira conta a pagar; "aguardar" cria remessa automática. |
| `src/lib/receiving.ts` | `awaitingReceiptShipment`; `receiveGoods` com parciais/excedentes e integridade. |
| `src/components/logistics/ReceivingPanel.tsx` | Recebimento parcial + confirmação de excedente. |
| `src/lib/logistics.ts` / `labels.tsx` | Novo erro `excess_not_confirmed` + mensagem. |
| `src/pages/Purchases.tsx` | Textos/toasts atualizados para a nova semântica. |
| `tests/purchase-logistics.test.ts` / `fulfillment.test.ts` | Testes de parcial, excedente e rejeições. |

## Regressões

- Compras antigas (`PUR-0001`, etc.) continuam funcionando: nenhum campo existente mudou de tipo nem
  foi removido; `shipments`, `receipts`, `receiving` mantêm o comportamento para `delivered`.
- Recebimento total (quantidade = pedida) permanece idêntico ao comportamento anterior.
- Suíte completa, typecheck (app + servidor), lint e build de produção verdes.

## Rollback

`git revert` dos commits desta integração.
