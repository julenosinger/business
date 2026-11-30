# DOCUMENTS 1.1 — Comprovantes profissionais e integridade monetária

Melhoria dos comprovantes internos (não-fiscais) gerados por `src/lib/note.ts`, elevando o layout e
garantindo a **integridade monetária** — sem alterar o funcionamento do app.

## O que mudou

### Layout profissional

- Cabeçalho limpo: empresa, filial, proprietário e **data/hora de emissão**.
- Numeração clara (usa o ID existente — ex.: `PUR-0001`, `documentNumber` — com rótulo do tipo).
- Tabela de itens com descrição, quantidade, unitário e total.
- Resumo com **“Soma dos itens”** e **“Total”** em destaque.
- Rodapé com o aviso “Comprovante interno — não é documento fiscal”.
- CSS de impressão otimizado (`@page` com margens, `break-inside: avoid` nas linhas, botão oculto na impressão).

### Integridade monetária

- O **Total** exibido é sempre o valor **autoritativo** da operação (`sale.total` / `purchase.total` /
  `account.amount`) — nunca a soma dos itens.
- `noteIntegrity(total, items)` calcula a soma dos itens e compara com o total; quando há divergência
  acima da tolerância de arredondamento (`> 0.005`), um **aviso visível** é exibido com a diferença e a
  nota de que o valor da operação é o autoritativo.
- Valores sempre formatados com a **moeda do app** (`settings.currency`), nunca a moeda global do processo
  (`formatCurrency(value, settings.currency)`).

### Campos extras

- **Venda:** forma de pagamento + ambiente (Mainnet/Testnet).
- **Compra:** ambiente.
- **Conta:** vencimento, categoria e número do documento (quando existir) + ambiente.
- **Status claro:** Concluída / Cancelada / Recebida / Aguardando recebimento / Paga / Aberta / Parcial.

### UX

- Botão “Nota / PDF” permanece nos mesmos lugares (Vendas, Compras, Contas).
- Continua abrindo a janela de impressão (`window.print()`) para salvar como PDF.
- Sem dependência pesada de PDF (HTML + print).

## Arquivos

- `src/lib/note.ts` — layout, integridade (`noteIntegrity`), campos extras e formatação por `settings.currency`.
- `tests/note.test.ts` — 7 testes novos (integridade, divergência, campos extras, moeda).

## Zero regressão

- Suíte completa (`bun test tests --isolate`): **799 pass, 0 fail** (792 + 7 novos).
- typecheck app/servidor, lint e build de produção verdes.
- Nenhum dado (vendas, compras, contas, estoque, contabilidade, Gateway) é alterado; os botões continuam nos
  mesmos lugares e o comprovante continua não-fiscal.

## Rollback

`git revert` dos commits desta fase.
