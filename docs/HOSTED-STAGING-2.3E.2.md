# Enterprise staging 2.3E.2

**Offline preparation only.** These first-start steps supersede 2.3E.1. Approval must name the accounts, service, disk, Pages project, metering database, release, charge ceiling and backup destination. Never apply to the pilot, to production or to an existing volume.

## Decision

- Run one Render Docker service supervised by the provider. Use Bun 1.4.5 with a persistent SSD mounted on /data for SQLite, WAL and SHM together. Expect restart downtime. No second replica, network share, checkout monitor or scheduled settlement.
- The proposed 0.5 CPU, 512 MB and 1 GB disk are initial synthetic test allocations. Check load, CPU, peak RSS, latency, WAL, backup space and monitoring before acceptance. [Render](https://render.com/pricing) estimates USD 7/month compute plus USD 0.25/GB-month disk. [Billing](https://render.com/docs/billing) prorates compute. Confirm plan, tax, build and outbound overages and independent backup costs before purchase. Free services cannot attach this disk. [Daily snapshots](https://render.com/docs/disks) last seven days in the same region. Never use them to replace a live ledger.
- Railway with a volume requires a reviewed change to the host and mount verification. Its Hobby minimum of USD 5 does not bound resource usage. No existing durable Linux host was verified. [Workers VFS](https://developers.cloudflare.com/workers/runtime-apis/nodejs/fs/) provides request-local writes. Moving the ledger to D1 would require changes to the transaction and scheduling model. Verify account-specific Pages and [D1](https://developers.cloudflare.com/d1/platform/pricing/) quotas before activation.
- On production main the five HTTP 503 responses occur when Pages rejects an absent or invalid backend origin before forwarding. The response alone cannot distinguish malformed from absent. That release lacks the native Copilot route. Setting a Bun origin alone would not provide it.

## Release preparation

Use a clean Linux checkout including history through 4332f0b5c23e57059b283783679fa147570f2d9f. Follow the pinned CI tools and full validation workflow. Run the following offline checks with disposable synthetic data.

```sh
bun infra/erp-staging/rehearse.ts
node scripts/validate-staging.ts
bash infra/erp-staging/package.sh /absolute/new-release
(cd /absolute/new-release && sha256sum -c SHA256SUMS)
```

Verify the Git commit, parent, tree, assets, Functions module, sources, SQL and manifests against an independently held checksum. Never package secrets, a profile or a live database.

## Conditional hosted procedure

1. Use the approved isolated Render workspace and infra/erp-staging/render.yaml for estockmerge-bun-staging with estockmerge-erp-staging-sqlite. Confirm estockmerge-bun-staging.onrender.com, trusted TLS, disk identity and mount. Keep auto deploy off. Match GBOS_RELEASE and RENDER_GIT_COMMIT to the approved full SHA. A Linux mount check alone cannot prove storage durability.
2. Use the manifest's organization, secure cookies, time zone and HTTPS origin. Set independent GBOS_API_TOKEN and GBOS_STAGING_KEY values via the secret manager, each 32 random bytes encoded as unpadded base64url. Supply GBOS_LOGIN_USERS only for synthetic ERP identities with distinct credentials, chat:write and selected ai:read and ai:approve grants. No owner credential, payments grant, depositor or provider. For lost access verify identity out of band, rotate the credential in this roster, redeploy the same release and verify revocation. A roster change invalidates the staging session scope for everyone.
3. **First mount only**, before any Pages binding, override the service command to `bun server/staging-host.ts commission` and health path to `/commission` on initial creation. This listener serves no ERP data and returns 503 on ERP health. Build and pre-deploy jobs lack access to the disk. Inspect the live instance through the provider shell. Only after matching an empty, newly provisioned disk run `bun server/staging-host.ts init` there once. Creation is exclusive. Quarantine any failed initialization. Never retry by deleting files. Switch to the checked-in serve command and /api/health for normal deployments. Never schedule initialization on restart. SIGTERM drains for up to 25 seconds within the default 30 seconds.
4. Use only a separate Cloudflare Direct Upload project estockmerge-erp-staging as in pages.json, with inert production branch and no production bindings. Create a separate estockmerge-erp-staging-metering D1. Confirm its new UUID, account and empty schema independently. Reject the pilot UUID. Apply the checked-in schemas in order from infra/ai-preview/001-copilot.sql, infra/ai-preview/002-proposals.sql, infra/ai-enterprise/001-realm.sql and infra/erp-staging/003-stage.sql. Never copy previous rows. Record hashes. Run observe.sql before and after verification. Stop for any alarm, unavailable evidence or reservation. Keep unknown outcomes for reconciliation.
5. Bind only this database as AI_ENTERPRISE_DB on Preview. Add GBOS_STAGING_KEY as encrypted Preview secret shared only with the Bun service. Set AI_ENTERPRISE_ORIGIN and GBOS_STAGING_BACKEND_ORIGIN exactly as in pages.json. No AI_DB, GBOS_BACKEND_ORIGIN, AI_PILOT variables, policy, provider key or production bindings. Existing enterprise admission logic has user and tenant limits, cumulative, daily and monthly reservations and uncertain outcomes. Staging has ceiling zero and no active policy. Synthetic inference runs offline only.
6. With separate authorization publish verified dist and matching Functions from the release source to the rc alias with the exact commit metadata. Check CF_PAGES_BRANCH and CF_PAGES_COMMIT_SHA at runtime. Only https://rc.estockmerge-erp-staging.pages.dev is accepted. Verify release headers, deployed asset SHA-256, Functions routes and backend health together. Stop on mismatch. This alias is proposed.

## Hosted acceptance and rollback

Test HTTP JSON anonymously and with a synthetic ERP session. Expect health 200 with matching file-backed release, chat status 200 with null provider, ledger and operations 401 anonymously and 403 for ordinary signed-in browser users, Copilot 200 with authentication_required then policy_required. Internal diagnostic reads require the service bridge and administrator bearer. Keep them out of the browser. Verify cookie, CSRF, renewal, logout, permission loss, invalid tenant, all twelve templates and refusal of model dispatch. No extra Copilot credential. Confirm no wallet or payment execution or metered usage.

Freeze synthetic writes and capture release IDs, per-currency journal totals, event, receipt and inventory IDs, session scope, browser head and meter totals. Create an application-consistent backup in a fresh private directory. Hold its SHA independently. Encrypt before leaving the host. Restore an independently decrypted copy in a private directory with only the original filename and mode 0600.

```sh
bun server/staging-copy.ts backup /data/staging.sqlite /data/private-new-copy
bun server/staging-copy.ts restore /private/verified-copy/staging.sqlite /private/new-drill "$TRUSTED_SHA256"
```

The restoration creates a quarantine copy and invalidates web sessions. Stop on missing manifest, hash mismatch, failed copy, partial migration or newer confirmed writes. Preserve originals. Compare logical hashes, IDs and counts, schema 1–9, debit/credit, currency, closed periods, pending operations and inventory. Recheck after restart, actual redeployment and lost acknowledgement with the original request ID.

On failure stop admission, keep disk and WAL, preserve usage, revoke compromised sessions, inspect sanitized logs and freeze writes. Republish only an approved and previously certified matching Pages/Bun pair on the same origin and database. The first hosted release has no certified prior pair. Quarantine and correct forward if none is compatible. The local #29 rehearsal uses the unchanged dependencies and cannot certify a hosted rollback. Never downgrade to main, reset D1 history, restore stale localStorage over IndexedDB or replay a payment. Repeat all probes, browser backup, account balances and permissions before resuming.

SQLite owns its server ledger, event IDs, tool receipts and ERP sessions. IndexedDB owns the committed browser ERP head, inventory and review receipts. Legacy gbos:v1 is migration input only. Conversation storage stays scoped to the profile. Session storage and attachments remain local. D1 owns independent policy and metering. No multi-device Store synchronization or silent import into an enterprise ledger.
