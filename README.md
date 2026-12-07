# eStockMerge

**The Onchain Business Operating System**

Unified Business. Intelligent Finance. Global Operations.

Powered by Arc & Circle Gateway.

eStockMerge is an integrated enterprise platform connecting business operations, global treasury, payroll, inventory, logistics and automated accounting through Arc and Circle Gateway. A merchant can follow a sale from checkout to an independently evidenced Gateway credit, then trace its allocation to the receivable and journal. Buyers can follow a supplier payment separately from the warehouse receipt.

**Demonstration scope.** The browser workspace supports inventory, logistics, the ledger, reconciliation and reports in English and Portuguese. Light and dark themes support desktop and mobile. Hosted checkout, authenticated server APIs and monitoring with the browser closed require an HTTPS Bun service with a persistent SQLite volume. The Pages frontend alone does not provide those services.

The official application is [estockmerge.com](https://estockmerge.com/). The [previous Pages address](https://global-business-os-746.pages.dev/) remains available for users who need to export records saved in that browser origin. Follow the [domain and backup transfer guide](docs/DOMAIN-VALIDATION.md) before restoring data.

## Run locally

Use Bun with the checked-in lockfile. The grant validation suite was run with Bun 1.4.5.

```sh
bun install --frozen-lockfile
bun run dev
```

```sh
bun run test
bun run typecheck
bun run typecheck:server
bun run lint
bun run build
```

The production frontend is written to `dist/`. Serve it over HTTP to test routing and refresh. For the optional backend, configure its own database, deployment scope, depositor, allowed origin and server-only secrets. [Backend deployment guide](docs/deploy-backend.md)

## Financial model

- Arc Mainnet is the primary chain (5042). The configured GatewayWallet is `0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE`. Treasury balances belong to a specified depositor.
- USDC settlement uses six decimal places. Reports keep original currencies and dated exchange rates. French, Brazilian or US accounting policy can require additional configuration and independent review.
- A commercial settlement, an on-chain transfer, a warehouse receipt and a journal posting each have their own evidence. Reversals preserve the original journal.
- The portable browser workspace and the server database have separate persistence boundaries. Use a disposable browser profile and fictional records for a demonstration.

## For reviewers

- [Circle grant overview](docs/CIRCLE-GRANT-OVERVIEW.md)
- [System architecture](docs/ARCHITECTURE.md)
- [Four-minute demonstration](docs/DEMO-GUIDE.md)
- [Security and financial integrity](docs/SECURITY-AND-FINANCIAL-INTEGRITY.md)
- [Roadmap and operational gates](docs/ROADMAP.md)
