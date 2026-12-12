# CheckoutArc · isolamento do preview

A branch `feature/checkoutarc-integration` e as demais com prefixo
`feature/checkoutarc-` ou `feature/checkoutarc/` geram uma página estática
de homologação. O preview é exclusivo da integração. Ele não inicializa
a aplicação financeira, o SDK da carteira, a sessão Bun ou o armazenamento do ERP.

O build identifica a branch pelas variáveis da Cloudflare, Vercel ou GitHub,
ou pelo Git local na ausência delas. Em checkout destacado ou sem metadados,
use explicitamente `bun run build --mode checkoutarc`. Não publique um build
sem confirmar a presença de `dist/_worker.js` e a ausência do bundle do ERP.
A main e as demais branches mantêm o build habitual. Nunca direcione a
homologação para o domínio de produção nem copie credenciais reais.

No Cloudflare Pages, o Worker gerado atende somente arquivos estáticos e
`GET /api/checkoutarc/health`. Essa rota descreve a política local, sem
consultar o CheckoutArc. As demais APIs retornam 503. O proxy de Pages
também recusa encaminhamento para as branches de integração. Em Vercel,
a página é estática e a API do Worker não está disponível.

Para validar, execute `bun run test`, `bun run build --mode checkoutarc`
e `bun run preview --mode checkoutarc`. Verifique `paymentsEnabled: false`,
`liveLedger: false` e status 503 em `/api/ledger`. Não há banco nem
cobranças nesta etapa. A próxima fase requer serviço de teste independente,
vinculação por organização e verificação de ambiente antes de aceitar eventos.
