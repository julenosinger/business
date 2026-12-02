# eStockMerge for Circle technical reviewers

**The Onchain Business Operating System**

Unified Business. Intelligent Finance. Global Operations.

Powered by Arc & Circle Gateway.

A merchant receiving USDC has to answer two distinct questions. Did the funds reach the company's Gateway identity? Which sale, receivable or salary does the transfer settle? A bank-style transaction list cannot answer the second question by itself.

eStockMerge is an integrated enterprise platform connecting business operations, global treasury, payroll, inventory, logistics and automated accounting through Arc and Circle Gateway. It links an invoice, obligation, stock movement, payment evidence and balanced journal entry. Staff can inspect the remaining obligation and the original posting after refresh. A shortage at receiving can leave a supplier advance open even after the transfer is final. This makes the product relevant to merchants that collect in one currency, purchase across borders and report in a local accounting currency.

| Workflow | What a reviewer can inspect |
| --- | --- |
| Commercial receipt | The quote, exact amount requested, payment tag, beneficiary deposit and allocation to a receivable. |
| Supplier purchase | A verified principal payment, the remaining supplier advance, accepted delivery and the corresponding inventory journal. |
| Payroll | Separate salary accrual and settlement, exact six-decimal authorization and a named beneficiary on the obligation. An excess stays in review. |
| Treasury | Gateway balances by depositor, confirmed versus pending movements, verified fees and transfers across supported networks. |
| Accounting | Cost of goods sold, open periods, linked reversals, per-currency cash and the income statement. |
| Warehouse | The shipment, accepted quantities, physical receipt and cost basis. An authorized opening balance posts without creating another physical movement. |

## Evidence and scope

The implemented browser workflows, ledger engine and offline regression harness can be evaluated independently. The Bun server provides a separate SQLite transaction boundary and worker. Hosted restart, durable checkout and unattended reconciliation must be demonstrated on the deployed backend before an operator relies on them. The Cloudflare-native storage exercise is experimental. Production migration and audited adoption measurements remain future work.

The walkthrough uses fictional or anonymized records. No adoption, transaction-volume or partnership claims accompany this application material. Funding decisions and the submission of an application belong to the project owner. [Demonstration guide](DEMO-GUIDE.md)
