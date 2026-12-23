# eStockMerge AI Intelligence 2.1

## Validation scope

This candidate builds on AI Intelligence 2.0 at `0f97a770504177c1e59db0daca956d04a9e0b8ed`. Its review branch is `work/ai-intelligence-2.1-verified-business-tools`. Review it against `work/ai-intelligence-2.0`. The payroll and backend activation candidate is the parent of that base. Neither parent requires a merge to test the frontend.

The previous workspace could submit a browser summary to a configured model. Its provider verification timestamp was shared across sessions of the same company, and generic local ledgers used a company name as their workspace key. This version adds explicit report execution without a model, per-session provider verification and a stable local workspace identifier.

## Registry and evidence

Each version-1 tool accepts an execution ID, organization, workspace, selection, reporting currency and inclusive date range of up to 366 days. Tools return typed metrics, source references, precision, an observation time and an execution receipt. Monetary values cross the execution boundary as signed integer strings in the stated currency. USDC has six decimals. Period movements, current positions and comparisons are labeled separately. Prior comparisons use the immediately preceding interval of equal length.

| Tool ID | Browser report | Bun and SQLite coverage |
| --- | --- | --- |
| finance | Journal cash inflow/outflow, open payables and receivables in reporting currency, overdue count, net receivables, other currencies | Posted journal cash flows |
| accounting | Period trial balance with account drilldown, entry imbalance, explicitly closed periods, reconciliation queue | Stored trial balance and period records |
| treasury | Evidence-matched principal movements, pending count and posted Gateway fees | Current checkout reservations by currency and posted Arc allocation count in period |
| sales | Sale revenue, volume, captured COGS, gross profit, margin and open customer obligations | Sales records unavailable |
| inventory | Current quantities for compatible units, ERP valuation, movements, low-stock source references | Product and movement records unavailable |
| logistics | Shipment positions, expected, received and accepted receipt-line quantities, discrepancies | Shipment and receipt records unavailable |
| payroll | Open salary principal, confirmed outgoing salary transfers, funding identity reviews and unallocated transfers | Payroll source records unavailable |
| procurement | Orders, open purchase obligations, posted advance position and receipt discrepancies | Posted supplier advances |
| risk | Material open reconciliation items, duplicate indicators, missing evidence and overdue obligations | Cross-module reconciliation requires the operational snapshot |
| intelligence | ERP revenue, cost, margins and net result, volume, current/prior revenue and journal inflows | Current journal cash inflow |
| tax | Effective tax rules, validation status and missing validation | Rules recorded with the organization ledger |
| executive | ERP result, sales, journal inflow/outflow, outstanding reconciliation priorities | Journal cash inflow/outflow |

The finance spread covers receivables less payables. It excludes other current assets and liabilities. Receipt-line expectations can repeat across partial deliveries and refer to receiving documents. Inventory quantity aggregation requires compatible units. The tax report exposes configured classifications. A documented taxable base and a legal compliance conclusion require additional fiscal records.

| Evidence state | Meaning |
| --- | --- |
| Browser snapshot | A projection of the active ERP profile. Browser records can be edited by someone with access to that profile. |
| Server verified | The session-authorized service read its own database. Business values returned from aggregation carry the more specific derived-from-verified-records classification. |
| On-chain verified | Reserved in the contract for an independent verifier. Reading a historical proof from local storage cannot confer this classification. |
| Incomplete | Known gaps include missing COGS or FX, unresolved payroll evidence, unknown obligation currency and mixed inventory units. |
| Stale | More than five minutes since the reported source observation. Browser observation time denotes when the snapshot was read. Ledger-backed reports use the stored ledger update time. |
| Unavailable | No supported evidence for this metric in this source. A live Gateway balance requires a balance read for the institutional depositor. A checkout reservation concerns a customer payment intent. |

The report includes up to eight record references per indicator and 50 detail rows, with the total shown. Use the source module for complete records. Dates follow the company's accounting zone. Reports use the existing trial balance, cash flow, treasury movement evidence, income statement, stock valuation, outstanding obligation and reconciliation projections. Primary source code is under `src/lib/business-*` and `src/lib/accounting/posted-cash-flow.ts`.

## Authorization, storage and recovery

The same-origin endpoint is `POST /api/ai/tools/run`. The handler requires a live cookie session, the existing CSRF header, an allowed origin and JSON input under 2 KiB. Server-side permissions require chat access and the tool's registered data capabilities, or the existing owner role. The server selects the tenant from its own configured organization and authenticated session, then compares the request scope. Date, currency, payload fields and tool identity are validated before executing fixed queries.

General and built-in template selections use the server registry. An administrator can authorize a browser-configured agent through the optional server-only `GBOS_AI_TOOL_AGENTS` JSON list. Each entry identifies the exact `org`, `workspace`, `agent`, `tool`, `enabled` state and `capabilities`. The normal browser configuration can narrow this list. For a generic `local` organization, explicitly set the server-only `GBOS_AI_WORKSPACE_ID` to the authorized workspace string (a tilde followed by its UUID). A server binding represents an administrative association with the tenant. The browser UUID is not a credential. No server setup is needed for the local report mode.

SQLite keeps the report receipt under a unique organization, user and execution ID. Repeating the request returns the recorded report. Reusing the same ID with different inputs returns HTTP 409. The audit receipt is the only persistent effect of tool execution. The query reads at most 2 MiB of ledger JSON or 1,000 relevant reservation/allocation rows per collection and rejects oversized requests. It uses indexes and an elapsed-time budget around synchronous SQLite execution. SQLite lock contention remains subject to the existing database busy timeout. The browser cancels discarded requests and stores only scoped execution metadata for the activity view. Chat messages and deterministic receipts keep distinct formats.

Existing organizations with a canonical ledger ID keep their existing namespace. Generic local companies get an optional UUID in their ERP settings, carried in subsequent backups. Restoring an unidentified archive creates a fresh scope. To associate the previous named workspace, select **Agents → Settings → Link previous company workspace** after confirming ownership. The locked copy preserves agent configs, chats, routing, import markers and the active conversation for the current tab. A durable source claim prevents a second identically named company from importing the same history. Conflicting records block the copy, and a previously interrupted copy can be retried. Originals remain available for rollback. Local storage and local migration are bounded to a browser origin. An ERP backup carries the profile ID but does not by itself transport AI conversations or configurations between devices.

## Manual validation

1. Open the isolated Preview in a disposable profile. Go to **Agents**, open a template, and choose **Deterministic report**. The matching specialty should be selected.
2. Select the browser source, choose a reporting interval, and run. Check the currency, time, receipt and referenced records against the source module. Open **Activity** to inspect the recorded execution. Opening a card alone creates no receipt.
3. In Copilot, select the General Assistant and compare Sales, Inventory, Payroll, BI and Executive reports. Check a receipt period separately from a current stock or obligation position. Try an interval without sales and a non-comparable stock unit.
4. Test **Server records** from the Preview. With no isolated Bun origin the Pages proxy returns HTTP 503. A hosted service requires independent Preview credentials, a persistent volume and an explicit tenant binding. A local file-backed Bun instance can verify the HTTP flow using the committed integration tests.
5. Switch PT/EN and Light/Dark, test a narrow viewport, return to a conversation and reload. For an authorized legacy import, use a disposable profile and synthetic data. Compare two same-name companies, each with its own UUID.

## Rollback and next phase

Close the draft PR or repoint the isolated Preview to the phase 2.0 SHA above. The previous binary ignores the additive SQLite receipt table, its indexes and the optional profile setting. Keep the current workspace, historical storage keys and database intact. Newly created 2.1 AI records in a UUID workspace become visible again when 2.1 resumes. Reverting the frontend does not require a financial backup restore.

Phase 2.2 can add authorized LLM interpretation of the validated, minimized result envelope after a tenant-isolated Bun deployment and separate approval for provider calls. Validate session revocation, replay after a hosted restart and provider receipts there. Dedicated sources would be required for authoritative external balances, statutory reporting and cross-device operational data.
