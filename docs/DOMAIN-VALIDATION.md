# eStockMerge production domain validation

Audit recorded on December 2, 2026 against production release `erp-2.0.1a.4`, commit `de7451d70fa603c48ae9e18ec70f8e945075d6bc`. PR #8 integrated the approved identity. The Cloudflare Pages project remains `global-business-os-746`.

| Check | Observed result |
| --- | --- |
| Official address | `https://estockmerge.com/` serves eStockMerge. The public DNS lookup resolves to Cloudflare, and `/api/health` identifies the same Pages release as the previous address. |
| Certificates | HTTPS connected on both hosts. Certificate Transparency lists current certificates for the apex and www. The public SSL Labs report returned grade A for completed apex endpoints during the sampled scan. The proxy in the validation environment limited direct certificate chain inspection. |
| HTTP and aliases | HTTP redirects to HTTPS with the same host, path and query. Both `https://www.estockmerge.com/` and `https://global-business-os-746.pages.dev/` serve the workspace directly. Use the apex in new links. |
| Application assets | JavaScript, CSS and favicon match the tagged build. The apex and www HTML include a Cloudflare Web Analytics script with subresource integrity. Application HTML matches the build after removing that externally injected script for comparison. |
| Hosted APIs | `/api/health`, `/api/chat/status`, `/api/ledger` and `/api/operations/status` return JSON HTTP 503 with `backend_not_configured` and `Cache-Control: no-store`. The same result was observed on the previous address. The full gate remains blocked. Production login, hosted checkout, backend jobs and database connectivity remain unverified. |
| Headers | Public assets include `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` on the observed HTML responses. The public HTML included wildcard CORS, with no credential permission observed. The 503 API responses exposed neither a session cookie nor a CORS allowance. CSP and HSTS were absent on the sampled HTML. |
| Build and tests | The lockfile and CI use Bun 1.4.5. `npm ci` returned EUSAGE because the repository has no npm lockfile. `bun install --frozen-lockfile`, both strict typechecks, Oxlint, build and all 875 tests passed. |

The API proxy checks the HTTP Origin of browser writes, forwards the session cookie and calls an HTTPS upstream only when configured. The Bun application defines host-only, HttpOnly, SameSite=Lax cookies and sets Secure for hosted sessions. A browser-origin change requires a fresh login when the hosted service is available. The audit used disposable browser profiles and generated records. Wallet and Gateway behavior was checked through the regression suite and the wallet selector in the live UI. The audit sent no transactions or actual wallet credentials.

## Transfer browser records to the official domain

The workspace, preferences and browser sessions belong to the origin where they were created. The apex, www and pages.dev are separate browser origins. The JSON backup copies supported business records and company settings. Set language and theme on the new origin and reconnect the wallet separately when needed.

1. Open the exact old address and browser profile that contains your company. Use **Settings → Export backup** (**Configurações → Exportar backup**). Save the JSON privately. It may contain payroll and financial records.
2. Open [estockmerge.com](https://estockmerge.com/) and inspect the destination company, inventory, open items and ledger. If the destination already has entries, export a separate destination backup and stop. Review both copies and decide which dataset is authoritative before any replacement. The current restore action replaces the destination workspace as a whole.
3. When the destination is empty, or you have expressly approved replacement of the destination, use **Settings → Restore backup** (**Configurações → Restaurar backup**). Check the preview counts before accepting. Cancelling preserves the target workspace.
4. Reload and compare company, inventory, customers and suppliers, payroll, open accounts, sales, purchases, cash entries and the General Ledger with the source. Keep both exports and use the official domain as the single working copy after reconciliation. Leave the old origin intact until the review is complete.

The synthetic verification exercised export on pages.dev, cancellation on the apex, explicit restore, a repeated import and reload. The repeated restore produced identical state and no duplicate records. The legacy workspace stayed accessible. A test IndexedDB database and a simulated host-only cookie also stayed isolated by origin. Browser backups do not include those items.

## Review and rollback

- Open the isolated Preview in a disposable profile and repeat the Settings export/restore check with synthetic data.
- On the official domain, refresh Dashboard, Stock, Finance, Accounting and Treasury directly. Switch PT/EN and Light/Dark. Open the wallet selector and review payment routes without submitting a transaction.
- Before changing alias redirects, account for existing browser data on each alias. Before enabling hosted APIs, verify the authorized HTTPS upstream, its persistent SQLite database, cookie issuance and origin policy in an isolated environment. During a separate security review, check HSTS, CSP and the analytics policy for checkout routes with private links.
- Production is pinned to the audited release for this phase. If a later deployment fails, select the previous verified Pages production deployment or revert the affected code through Git. Preserve the database and browser storage during a code rollback.

[Cloudflare Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/) · [Cloudflare Web Analytics on Pages](https://developers.cloudflare.com/pages/how-to/web-analytics/) · [Browser storage by origin](https://developer.mozilla.org/en-US/docs/Web/API/Web_Storage_API) · [Public certificate scan](https://www.ssllabs.com/ssltest/analyze.html?d=estockmerge.com) · [Previous production release](https://github.com/julenosinger/business/releases/tag/erp-2.0.1a.4)
