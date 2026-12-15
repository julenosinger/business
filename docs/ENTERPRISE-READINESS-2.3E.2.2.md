# Enterprise login and recoverability • 2.3E.2.2

This candidate extends PR #31, commit `fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3`. It contains no change to a database schema, D1 policy, secrets, DNS, payment flow, wallet, pilot activation, or hosted deployment. Separate approval is required for the backup destination and for each hosted release. No use of a production identity or pilot API key is appropriate for staging.

## One ERP session

The previous client could read the enterprise session but could not establish the first one from the ERP. On the exact rc staging origin and the eventual official enterprise origin the ERP header now exposes sign-in and sign-out. Enter the existing ERP password once, never in a Copilot field. Public checkout routes and the independent June pilot do not mount this control. A network failure offers a session recheck. A valid session with spending disabled shows the actual policy state. No free-form request becomes a local report on failure.

An initial check, credentials POST to the same origin and a second workspace read establish the UI state. Credentials are read from the password input, cleared at submit and never written to persistent client state. The server resolves identity and permissions from its own users. The browser never sends a user ID or chooses workspace membership during login. The staging edge accepts only the approved origin, branch, release and authenticated backend bridge. It checks the zero-budget realm and rate-limits sign-ins. Require Secure, HttpOnly, SameSite=Lax, host-only cookies, origin and CSRF checks. The header verifies session state on visibility, focus and every minute while visible. A near-expiry session with chat permission can renew under the server's existing sliding expiry and absolute 24-hour maximum. Failed renewal triggers a fresh read. Revocation cannot be undone by renewal. Browser locks coordinate changes where supported. Cross-tab messages only invalidate the view. No broadcast or local profile grants access.

A verified enterprise conversation from a browser-local profile has its own owner-specific history and no automatically transferred local balances, uploaded files, custom instructions or proposal authority. Local reviewed actions retain their previous Store rules. Verified reports use the server tools. Never infer synchronization from a successful ERP sign-in. Device-local records and conversations still require separate device protection and a verified user-controlled export. SQLite does not contain an inventory of every browser. The pilot remains independent. Staging has no paid provider and no June key.

## Rehearsal

Use a disposable Linux checkout with Bun 1.4.5, Node 24, the pinned runtime and Playwright from the workflow. Use a full Git history. Run the complete CI workflow commands. The following exercise the session and recovery paths with synthetic data.

```sh
bun install --frozen-lockfile
bun run test
bun run lint
bun run typecheck
bun run typecheck:server
bun run build
bun infra/erp-staging/rehearse.ts
bun infra/erp-staging/check-archive.ts "$CHECKED_AGE_TOOLS"
node scripts/validate-june-runtime.ts
node scripts/validate-enterprise-runtime.ts
node scripts/validate-staging.ts
```

The new clean-profile browser test uses a loopback HTTP adapter to disposable workerd, D1 and Bun. It exercises the actual form and the browser-managed cookie, protected accounting report, explicit provider-unavailable state and remote tab logout. Screenshots are optional with ERP_EVIDENCE_DIR. No user secret, hosted write or provider request is required. The synthetic provider in the separate conversation tests is not a live June response.

## External storage proposal awaiting approval

Prefer an independent private Backblaze B2 bucket with a unique approved name based on `estockmerge-erp-staging-vault`. An alternative is an independent private R2 Standard bucket on Cloudflare. Check region, retention obligations, quota already used and actual outbound allowance first. Do not create or lock any bucket without explicit approval. For B2, enabling Object Lock is irreversible on that bucket. Prefer a separate account with MFA, an isolated upload-only role without deletion or bypass rights, a separate read-only recovery role and an offline custodian. Verify actual policy enforcement using an expendable object before accepting the destination. Keep a second encrypted copy on disconnected media under separate custody. The second local directory in CI is only a failure simulation.

Use one encrypted daily snapshot and one weekly retained version, with seven daily and four weekly restore points. Set protection for 7 and 28 days respectively. Use a unique object key such as `daily/<UTC>/<release>/<ciphertext-sha256>/staging.sqlite.age`. A weekly version may reuse a single encrypted export. Never replace an existing object. Plan for transient versions during rotation. Track age of the last verified export (alert after 24 hours), size trends, disk space, egress, failed uploads, retention and successful recovery tests. The initial targets are a 24-hour RPO and a four-hour RTO. Measure both against the actual providers before accepting. Thirty exports of 100 MB imply roughly 3 GB of Render outbound traffic per month and 1.1 GB of steady storage for eleven objects. Account quotas, taxes, extra operations and retries can change cost. Do not assume a zero bill.

### Recovery procedure

1. The owner validates the public age X25519 recipient by a challenge and test decryption offline. Only the public recipient may reach Render. Keep private material offline under separate controlled custody. Keep the previous recovery key available until all associated snapshots expire.
2. Check the approved release, disk identity, mount, free space, database mode 0600, WAL, schema 9 and integrity. Follow [the existing archive procedure](HYBRID-STAGING-2.3E.2.1.md). Use the pinned age tool. Use a fresh directory on a protected filesystem. The seal operation uses a consistent SQLite snapshot including committed WAL frames. Never concatenate, delete or independently transfer live WAL and SHM files. Preserve source and snapshot evidence separately.
3. Upload only the sealed archive to the approved private prefix. Preserve release, UTC, schema, logical ledger digest, entry, event and receipt counts, plaintext snapshot and ciphertext SHA-256 in a separately authenticated restricted manifest. Confirm both downloadable copies against that trusted manifest. Plaintext, private keys and ERP credentials must stay out of hosted object storage.
4. Download to two independent isolated encrypted recovery volumes and verify the trusted ciphertext hash. Recover offline into new empty directories with the approved key. Recovery validates the plaintext snapshot hash before clearing recovered sessions. The restored database can have a different byte hash. Check integrity, foreign keys, organization, period states, receipt identities, totals, debit and credit equality, no restored active sessions and no duplicate event on retry. Compare separately exported browser inventory and ownership. Measure duration and record evidence without payloads.
5. Leave the live database in place. Stop if there are newer commits, unexpected identities or uncertain payment outcomes. Reconcile those with the owner before any promotion. Do not reset D1, replay a payment, reattach a browser profile by default or serve from an unchecked snapshot.

## Deployment decision and rollback

Keep the current pair online until a matching hosted release is approved. Record exact SHA, tree, parent, checksum manifest, current deployment, disk identity, latest backup proof and D1 aggregates. The package generator emits only a serving plan. Do not apply the provisioning blueprint as a new service or reapply SQL. No schema or financial migration is planned.

1. With explicit approval, drain the isolated service and deploy the approved SHA on the existing Render service in serve mode with matching GBOS_RELEASE and the same /data mount. Keep automatic deployment off. Check direct health. Expect protected APIs to fail closed during a release mismatch.
2. Only with separate approval publish matching static assets and complete Functions to the existing rc alias. Keep the encrypted bridge key, D1 binding and zero budget. Verify the release, health and status responses, anonymous denials, authenticated UI, cross-tenant denial and revocation. With the destination and tests approved, verify synthetic events and idempotent retries across process and deployment restarts. Compare hashes, inventory and balances. No live AI or settlement is needed.
3. On failure keep traffic isolated. Restore the previously approved compatible **code pair** on the same newest database. Reapply the #31 serve release and matching GBOS_RELEASE on Render, then republish the full #31 static and Functions package to rc. Use the verified previous assets and metadata, never the commissioning procedure. Do not rely on a one-click Pages Preview rollback. Recheck session state, denials, financial invariants, local Store revisions, provider disablement and D1 counters before reopening. For schema incompatibility stop and plan a forward repair. A code rollback does not restore database content.

A separate production decision still requires real identity enrollment under ERP controls, an independent production backend and metering realm, cost policy and review of the complete diff against main. Staging grants and pilot spending authorization do not carry forward.
