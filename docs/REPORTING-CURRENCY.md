# Reporting currency and historical evidence

The company setting selects the output currency. New sales, purchases and cash-book entries retain their original denomination. For legacy transactions the projection consults the linked obligation and posted source event with its journal in the same ledger and financial environment. A missing or conflicting denomination leaves the affected total incomplete. Restoring a backup or running a report creates no journal or exchange-rate records.

Rates in the organization’s ledger quote units of the reporting currency per unit of the original currency. The projection selects the latest documented direct quote effective by the transaction’s civil business day (open positions use the valuation date). Day-only records use the closing quote for that day. A later business day, an inverse quote, an operator’s current checkout rate, or assumed USD/USDC parity cannot supply the rate. Conflicting latest quotes or an invalid documented rate require review.

The calculation uses integer minor units and the ledger’s rational FX arithmetic. Each original transaction is converted before summation. Rounding is half away from zero at the precision of the target currency. Ranked product lines distribute the rounded conversion in receipt order. BRL, USD and EUR retain two decimal places and USDC retains six.

Each projected line carries its original record, evidence references, denomination, financial date, original amount, converted amount and any applicable rate record. The result exposes a source-currency breakdown, a converted subtotal, and a complete total only when all required lines can be valued. A known subtotal of BRL 10 with USDC 10 outstanding does not establish total revenue. With a documented rate of 5 BRL/USDC the two sales give BRL 60.00.

Physical inventory units and the existing moving-average costing policy are independent of the reporting conversion. Posted cash movements and commercial cash-book activity retain their respective scopes. Browser reports are local snapshots. The integration Preview serves Copilot status and deterministic reports with paid execution disabled.
