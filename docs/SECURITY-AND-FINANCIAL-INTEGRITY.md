# eStockMerge security and financial integrity

eStockMerge uses the existing application storage, session and settlement identifiers. Historical exports use the `global-business-os` backup marker. The commercial name is independent of those compatibility identifiers.

## Trust boundaries

Wallet control authorizes a signature. Company membership, the authorized operator, the economic beneficiary and the credited depositor are separate facts. The server authorizes access to company records and checks session permissions. Public checkout URLs intentionally expose limited invoice information. Treat the browser as a device holding sensitive financial data and use controlled profiles for demonstrations.

| Control | What is verified |
| --- | --- |
| Amount and allocation | USDC uses six-decimal atomic units. Salary authorization checks the remaining obligation, beneficiary and in-flight operation. Partial payments can consume only the outstanding balance. |
| Evidence | Gateway credit or mint evidence checks the chain, contract, token, identity, amount and event. Reuse, incomplete evidence and unresolved beneficiary ownership remain reviewable. |
| Fees and tags | Protocol fees and company-paid gas require separate evidence. Payment tags are part of the requested amount and stay in clearing until an authorized classification. |
| Historical recovery | A source document, original currency, unit cost, permission and open period precede the inventory posting. Original journal entries and physical movements survive the correction. |
| Access | Bun persists expiring and revocable sessions in SQLite. Requests check authorization and origin. The Pages proxy forwards an explicit header allowlist and the application session cookie. |
| Availability | Gateway connection failures and missing backend configuration stay visible. The hosted health endpoint must identify an actual database and release. |

## Release audit and remaining controls

The dependency scan covers the locked workspace, including build and server tooling. The December 2026 scan identified 40 advisories (19 high, 15 moderate, 6 low). A Vite module inventory found Zod and UUID from that list retained in browser chunks. Circle App Kit pins Zod 3.25.67. The affected Zod behavior concerns large constrained collections. The UUID advisory concerns v3/v5/v6 calls with a caller-supplied buffer. Keep public demonstrations on controlled inputs. A compatibility-tested SDK update and a fresh advisory scan are prerequisites for unrestricted operational certification. [Zod advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) · [UUID advisory](https://github.com/advisories/GHSA-w5hq-g745-h8pq)

Server secrets belong in the host secret store. Supply a strong login secret, secure cookies, an explicit tenant, per-user permissions and an allowed HTTPS origin. Apply an edge login rate limit on a trusted client identity before exposing login publicly. The chat handler also has a per-session limiter. Restrict direct access to the upstream, encrypt the durable volume and backups at the host, and monitor authorization failures without recording credentials or payment payloads.

## Backup and rollback

1. For a browser workspace, export a private backup through Settings. Restore a copy in another profile. Confirm the organization, journal counts, stock movements, period state and balances before any operator-approved recovery.
2. For Bun, use `bun server/snapshot.ts backup SOURCE NEW_DESTINATION` and restore to a fresh destination with `bun server/snapshot.ts restore SOURCE NEW_DESTINATION`. The helper checks SQLite integrity and foreign keys and refuses to overwrite an existing destination. Keep restricted copies outside Git and the web root.
3. Before promoting a release, record the current main SHA in a rollback ref and retain the preceding deployment. For a merge commit, prepare a new branch and use `git revert -m 1 MERGE_SHA`. Validate the revert and publish through review. Keep valid financial records independently of the deployed frontend version.
4. A code rollback does not reverse a blockchain transaction. Correct a historical accounting entry through a linked authorized reversal, subject to period closure. Compare the original and resulting journals before re-enabling jobs.

## Public material

Private case-specific replay tools verify the input SHA-256 against `GBOS_PRIVATE_FIXTURE_SHA256`. Set it from the operator's independently preserved manifest for that case. A missing or incorrect fingerprint fails the assertion. Keep the manifest and the backup under separate access controls.

Use fictional counterparties, amounts and identifiers in examples. Keep production backups, operator identities, employee data, transfer IDs and secrets outside the repository and deployment bundle. The security review documents the scope of checks performed and their operational limits.
