# Architecture

| Boundary | Writer or source | Durable evidence |
| --- | --- | --- |
| Browser workspace | The React Store applies business commands and the existing accounting adapters. | Browser storage contains operational records, journal, review decisions and links. Exported JSON can restore a disposable workspace. |
| Circle Gateway and Arc | Wallet signatures authorize transfers. The configured Circle balance service supplies absolute balances for a depositor. | Chain ID, finalized receipt, contract, token, recipient, amount, transaction and log identity. Spend uses destination mint evidence. A linked source burn can establish the attributable fee. |
| Accounting | The existing posting engine validates event identity, obligation capacity, currency and period. | Balanced immutable journal lines, audit trail, linked reversals and an idempotency key. |
| HTTPS backend | The Pages Function forwards same-origin API traffic to the configured Bun service. | SQLite holds durable sessions, checkout, reservations, verified settlement and job progress within that backend. |
| Reporting | Selectors read the operational store and posted journals. | Commercial cash book, evidence-backed Gateway movement and changes to enterprise cash accounts by currency. Internal cash transfers net to zero in the enterprise view. |

## A sale and its settlement

A commercial sale posts revenue and cost of goods sold. A pending Gateway payment leaves a receivable. Once credit is evidenced at the institutional depositor, the allocation debits Gateway and credits the receivable. A documented payment tag is included in the amount received and can remain in clearing account 2300. The ledger retains the original revenue and cost.

## Scope of atomicity

Bun uses SQLite transactions on one persistent volume for server-owned effects. Browser recovery uses stored operation identities and local coordination. A browser backup does not enroll a company in hosted services or synchronize separate devices. The company time zone determines posting dates. Technical timestamps remain UTC.

## Deployment

Pages serves the frontend. The same-origin proxy accepts a dedicated `GBOS_A33_PREVIEW_ORIGIN` for the grant branch and `GBOS_BACKEND_ORIGIN` for the primary deployment. An unavailable origin returns a JSON error. Never direct a demonstration at a production financial database. A custom domain can be attached before or after provisioning the Bun service. It does not provide a filesystem or an application process.

The secondary Vercel frontend reserves the /api namespace. Without an API deployment there, these URLs remain unavailable. Cloudflare Pages is the documented demonstration origin.

A future design may put one financial writer per company inside a SQLite-backed Durable Object, publish read projections to D1 and use Queues or Cron for retries. It requires migration, backup and replay testing against the existing design before any change to financial ownership.
