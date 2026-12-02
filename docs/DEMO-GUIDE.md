# eStockMerge demo guide

Open by introducing eStockMerge as **The Onchain Business Operating System**, powered by Arc and Circle Gateway. Use [estockmerge.com](https://estockmerge.com/) for the live workspace or an isolated Preview for a rehearsal. The [domain validation guide](DOMAIN-VALIDATION.md) documents origin-specific data and the hosted API limitation.

Use a fresh demonstration profile. Prepare a fictional merchant, two fictional counterparties, a product with an opening schedule, and a disposable set of previously verified or clearly labeled regression records. Leave the wallet disconnected during a public walkthrough. Keep private backups, staff names, personal addresses, secrets and real transfer identifiers out of the recording. When reviewing a recorded payment, identify it as recorded evidence. New transfers require a separate operator decision and signature.

| Time | Screen and action | Evidence to point out |
| --- | --- | --- |
| 0:00–0:25 | Products and inventory. Register a fictional product, or open the prepared item. | Show the original quantity, unit cost, currency and opening document. A documented opening debits 1200 and credits 3900. |
| 0:25–0:50 | Sales and POS. Open the USDC sale and its receivable. | Show when revenue and cost are recognized and which amount is still due. |
| 0:50–1:15 | Open its Gateway receipt. | Compare quoted principal, payment identifier and actual credited amount. Show depositor and allocation status using the anonymized view. |
| 1:15–1:40 | Purchases. Select the purchase and recorded supplier payment. | Separate supplier advance, principal, beneficiary and verified fee. |
| 1:40–2:00 | Global Logistics. Open the inbound shipment and its goods receipt. | Compare accepted and expected quantities. Show inventory recognized as the advance clears. |
| 2:00–2:25 | Employees and payroll. Select the prepared salary period. | Show the salary accrual, exact amount authorized, beneficiary verification and linked settlement. |
| 2:25–2:55 | Treasury. Inspect movement history and period chart. | Distinguish available balance for one depositor, confirmed principal, booked fees and pending payments. |
| 2:55–3:25 | Accounting and Reconciliation. Open the journal and the opening review. | Trace an immutable entry to its source. Demonstrate documentary recovery in a disposable copy and refresh to show a single journal entry. |
| 3:25–4:00 | Dashboard and Reports. Expand the cash reconciliation. | Compare gross profit, payroll, fees and net profit to the journal. Compare the commercial cash book, Gateway after fees and enterprise cash movements. Explain any remaining amount in clearing. |

## Reproduce a documentary recovery offline

Build the frontend and open Settings in a fresh local profile. Restore a **copy** of an authorized case. In Accounting → Reconciliation, select the opening discrepancy. Supply the original currency, unit cost and a document that supports an opening balance. Review the posting before authorizing it. Verify the stock quantity and income statement afterwards. Repeating the review must leave the journal count unchanged.

The command-line check reads one copy with a uniquely identifiable opening and writes an aggregate comparison to standard output. An example using a fictional unit cost follows.

```sh
bun scripts/check-opening-backup.ts /private/demo-copy.json 2.125 USDC
```

## Rehearse without funds or a private backup

Run the integration cases below in a checkout of the release. They construct fictional counterparties, operate the Store and exercise receipt validation using test evidence. The supplier and salary cases inspect amount, beneficiary and posting identity. They do not sign transactions. The documentary intake case registers four units at 2.125 USDC and checks an 8.500000 USDC opening entry.

```sh
bun test --isolate tests/erp-certification.test.ts tests/payroll-treasury-integrity.test.ts tests/grant-accounting-integrity.test.ts
```

## Hosted capability check

Read `/api/health` before demonstrating server features. Confirm JSON, the Bun release and file-backed database. Then verify an authenticated route with a disposable company session. A `503 backend_not_configured` limits that deployment to the browser walkthrough. The pages for Agents and Chatbot may still be opened, but live AI responses need the backend and an enabled provider.
