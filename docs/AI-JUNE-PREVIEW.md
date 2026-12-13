# June Copilot on Cloudflare Pages

This Preview runs the existing twelve read-only specialties against the business-tool registry. The Pages Function handles only `/api/copilot/{status,login,logout,settings,chat}` on the AI 2.2 branch. Existing Bun chat, payment, checkout, login and ledger endpoints retain their own contracts and sessions.

## Preview configuration

Use the **Preview** environment of `global-business-os-746`. The authorized database name is `estockmerge-ai-preview`. Check the account plan and verify the database ID before binding it. Pages Preview bindings may be available to other Preview builds in this project. Only trusted branches should be built with a live key. Use a dedicated revocable June key with a provider-side spending limit where available. Never place it in build variables prefixed with VITE.

| Binding | Value or purpose |
| --- | --- |
| AI_DB | D1 binding to the dedicated Preview database |
| AI_PREVIEW_ORIGIN | Exact HTTPS origin of the validated Preview, preferably its stable branch alias, with no trailing slash |
| GBOS_AI_PROVIDER | june |
| JUNE_API_BASE_URL | https://api.blockchain.info/ai/api/v1 |
| JUNE_DEFAULT_MODEL | openai/gpt-mini-latest, subject to discovery and policy |
| JUNE_API_KEY | Encrypted server Secret |
| JUNE_MODEL_POLICY | JSON mapping each approved text model ID to the **maximum USD microdollars for one call**. Set only after checking current account pricing, context/output limits, privacy and possible reasoning charges. No tariffs are bundled. |
| JUNE_STREAMING | Enable with 1 only for a policy of models supporting the June-compatible SSE chat protocol. Otherwise completions use JSON. |
| GBOS_AI_AGENT_BINDINGS | Optional existing server-controlled assignments for custom agents, scoped to organization, workspace, specialty and capabilities |
| GBOS_AI22_PREVIEW_ORIGIN | Optional isolated HTTPS Bun backend for separately authorized ERP projections. Never use a production origin. |

Apply `infra/ai-preview/001-copilot.sql` to the new database. The schema contains AI memberships, sessions, policies, reservations and short-term conversation memory. It has no ERP financial tables. Enrol a synthetic user in `ai_members` from the administrative D1 interface. Generate an independent random login credential of at least 32 bytes using a local password manager. Store only its lowercase SHA-256 hex digest as login_digest. Set tenant to the approved workspace, org to its ledger organization, a unique user_id, capabilities to a JSON array of allowed registry capabilities, and admin to 0 or 1. For a local ledger the tenant is its tilde-prefixed stable workspace UUID. Verify ownership before assigning it. Deliver the credential directly to the operator through a secure channel. Remove the membership to revoke all associated sessions.

The administrator signs in through Copilot and sets the allowed default, routing and budgets in Settings. The initial budget is zero. A trusted administrator must review current account pricing before entering per-call ceilings. Keep the single shared pilot D1 for the entire USD 0.50 authorization. Replacing the database restarts its accounting and requires reconciling remaining authorization first.

## How a turn executes

1. Pages checks the branch, exact HTTPS origin, host-only session, CSRF header and D1 membership. The browser cannot grant business-data permissions.
2. The function fetches the authenticated June model catalogue and caches valid IDs for up to one minute per key. Text models available to the user are the intersection with the operator-approved policy. Capability claims, rates or credit balances are never inferred from a name. The default route uses the configured model. Economical routing can choose a lower reservation for routine specialties. Complex analysis retains the approved default. There are no automatic retries or upgrades to another provider.
3. The existing deterministic registry builds a scoped report. The edge verifies the schema, source, dates, agent and permissions. Only bounded aggregates and coverage metadata go downstream. References remain inspectable in the local receipt. A separate authenticated Bun session can supply independently queried server projections. Missing upstream data remains unavailable. Browser data can never assert server verification.
4. A single guarded D1 insert admits a turn for one user, tenant and conversation. It checks live membership, per-minute and concurrent limits, organization day/month limits in UTC and the nonrenewing pilot ceiling across every organization. A permanent ID prevents repeat dispatch. Holds are conservative upper bounds and remain reserved following ambiguous provider outcomes. They are not provider invoices.
5. The request contains the current question, the minimum report and at most three completed turns from that member, model, agent and conversation. The input envelope is bounded using encoded bytes plus a message allowance. Output is capped at 512 tokens. A 35-second deadline and browser cancellation stop reading the provider. A final receipt is emitted only after the completed response and provider-reported usage have been recorded. Interrupted streams do not become completed turns.
6. The full history remains in its existing browser workspace. Recent successful turns can be replayed for 24 hours; expired content is excluded immediately and cleaned on subsequent completed requests. Request IDs and budget reservations survive content expiry. A retry of an uncertain dispatch returns a reviewable conflict. No automatic re-billing occurs.

## Verification

Use only a synthetic, explicitly enrolled Preview workspace. Inspect the anonymous status endpoint for binding-presence flags and the release header. Confirm that access to chat without a session is denied. Sign in, inspect catalogue eligibility in Settings, authorize the budget, then test a short turn before multi-turn, cancellation and specialist analysis. Compare each result to the deterministic Reports view. Check two distinct organizations and verify that the original Bun health endpoint retains its independent status.

The repository test suite exercises the adapter with synthetic responses. `scripts/validate-june-runtime.ts` executes the actual Pages handler in local workerd/D1 and restarts it with the same disposable storage. Set MINIFLARE_MODULE to the installed Miniflare entry point when running outside CI. Local fixtures provide no evidence of a live model or available June credits.

## Privacy and rollback

June documents Bearer authentication and a stateless chat API. It describes proprietary models as processed by their respective downstream providers under their own privacy policies, with contractual exclusion from training. Check the selected model's policy before allowing confidential text. Automatic filtering can recognize common credentials and identifiers but cannot recognize every sensitive item in free-form questions. The pilot is for synthetic records.

[API overview](https://askjune.ai/docs/overview) · [Quickstart](https://askjune.ai/docs/quickstart) · [Available models](https://askjune.ai/docs/models) · [Conversations](https://askjune.ai/docs/conversations) · [API keys and usage](https://askjune.ai/docs/api-keys)

To stop execution, set daily and monthly budgets to zero or revoke the Preview key. Revoke sessions if necessary. Restore the preceding Preview or revert this branch through Git. Retain D1 reservations, ERP browser storage and conversations. Production bindings and financial records are independent.

## Phase 2.3D operator runbook

The shared project `global-business-os-746` serves the 2.3D frontend and offline workflows. The 2.3D provider path runs only on its development branch at a subdomain of a separate Preview project, `estockmerge-ai-preview.pages.dev`, and only at the exact configured HTTPS origin. This avoids exposing a usable key and the D1 binding to sibling builds of the existing ERP. The dedicated project and D1 require Cloudflare administrator setup. Its root pages.dev hostname is excluded. The ERP Bun proxy stays unavailable at the dedicated origin.

1. Verify the account is on an eligible free plan and the isolated project and D1 allocations are available without a charge. Limit the dedicated project to the reviewed 2.3D branch, trusted code and administrators. Select a distinct inert production branch and keep its production bindings empty. Do not attach a custom domain. If isolation cannot be guaranteed, stop here.
2. Use a secure administrative session or an expiring Cloudflare API token restricted to the intended account, with **Cloudflare Pages Edit** and **D1 Edit**. These account permissions can affect other projects. Do not share the token in chat, source, CI logs or the browser bundle. Verify the exact project, database name and database UUID before modifying them. Never copy the ERP project's production configuration.
3. Create or verify the isolated D1 named `estockmerge-ai-preview`. Preserve existing AI runs and reservations. Back up an existing Preview database first. Apply `001-copilot.sql` and `002-proposals.sql` in order to its verified ID. Bind only this database as `AI_DB` in the dedicated project's Preview environment. Install a distinct encrypted `JUNE_API_KEY` and the June bindings listed above only there. Bind `AI_PREVIEW_ORIGIN` to the exact HTTPS branch alias used for login. Redeploy the isolated branch after binding changes.
4. Enrol a verified Preview operator in `ai_members`. Match the exact browser workspace to its authorized organization. Deliver a high-entropy secret through a password manager and store only its digest in D1. Add an `ai_action_grants` row for each authorized kind (customer, supplier, sale, purchase or map_sheet). The equivalent sales, purchasing or inventory capability is also required. Reader or administrator status alone cannot execute a proposal.
5. Set `AI_PILOT_MAX_MICRO_USD=0` and `AI_PILOT_MAX_REQUESTS=0` initially. Both gates are server-configured and independent of settings editable by workspace administrators. Reconcile prior usage, outstanding reservations and other clients of the key before approving a positive ceiling. On a new D1, deduct **all** prior exposure from any signed cumulative authorization before setting the available amount. Do not reset or rotate D1 to replenish limits. A positive configuration requires separate authorization for this phase.
6. Before requesting a pilot, verify the account's catalogue, rates, maximum input (12,000 aggregate UTF-8 bytes including an allowance), output (512 tokens), overhead, reasoning charges, privacy and stream support. Set AI_CATALOGUE_FREE=1 for authenticated discovery with zero completion budget only after verifying metadata retrieval is free. If unknown, leave the pilot closed. For each explicitly approved model, calculate the worst-case per-request cost in USD microdollars, round upwards, and enter it in `JUNE_MODEL_POLICY`. The cumulative, organization daily/monthly and request-count limits are checked in D1 before dispatch. Holds remain conservative even after completion. Token counts are provider metadata. Actual charges must be reconciled with June's Usage page. No automatic retries on uncertain outcomes.
7. Use only synthetic data. Check unauthenticated status, log in, review models and grants, test expiration/revocation and denied requests first. After budget approval, send the minimum authorized test. Exercise document consent, manual spreadsheet mapping, product review, explicit confirmation and recovery in the same browser profile. Record release SHA, receipt IDs, token counts and provider charges privately.

Provider proposals use strict versioned JSON from a finished completion. Native model-specific tool calling and streaming require separate verification against the actual account. The operator opts into proposal generation for each question. The browser attaches the current Store revision. D1 ties the completion to the session, tenant, actor, selected agent, revision and proposal digest for ten minutes. The Store checks the current revision again at commit. Repeated confirmation uses a stable intent ID. For imports the provider receives only an excerpt explicitly reviewed by the user, typically the header and a file reference. The operator reviews the locally parsed file, selected rows and actual values. No spreadsheet rows are required in the model's proposal. The local transaction receipt records the actual committed IDs and operator.

For rollback set both pilot gates to zero, revoke the Preview sessions or key, and serve the validated 2.3C frontend. Preserve D1 runs and holds, receipts, IndexedDB data, document storage and conversation history. Do not roll back business data. Browser Store commits and D1 AI authorization are independent durability boundaries. Cross-device ERP serialization remains outside this validation.

## 2.3D.2.1 — OpenCode handoff for the isolated pilot

This section supersedes the enrollment instructions above for the synthetic pilot. The person opening Chatbot has no setup steps. Existing authenticated sessions retain their own grants. A local ledger or public wallet is not proof of ownership. Without a verified session, only a time-limited sandbox on the exact Preview origin can start. The server chooses a fresh tenant and stores a one-hour maximum, revocable HttpOnly session. The browser profile routes local results only. No production data or identity may be used in this pilot.

### Preflight for the authorized deployment operator

1. Use the existing OpenCode Wrangler OAuth session. Check the current Preview deployment and save its ID for rollback. Check out the published SHA of `work/ai-intelligence-2.3d.2.1-open-copilot`, verify the reported tree and build from a clean checkout using Bun 1.4.5 and the frozen lockfile. Use only the existing dedicated Pages project `estockmerge-ai-preview` and its Preview environment. Verify the inert production branch, the existing alias, and the Preview binding AI_DB against the previously approved database UUID privately. No create, reset, migration, new provider or production operation is required.
2. Reconcile **all** historical holds, including uncertain and rejected attempts, with June usage, outstanding exposure and pricing. Use the existing D1, never a fresh database. Check the aggregate below and inspect counts by state separately. Stop if charges are unknown, pending requests are unresolved, June has other unaccounted usage, or the approved one-cent reservation does not bound the full request including reasoning and overhead. Avoid disclosing cookies, network identifiers, prompts or credentials.

```sql
SELECT COUNT(*) AS previousRequests, COALESCE(SUM(reserved),0) AS previousMicroUsd,
       SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens
FROM ai_runs;
SELECT state, COUNT(*) AS requests, SUM(reserved) AS held FROM ai_runs GROUP BY state;
```

3. Verify the existing June secret by presence only. Confirm catalogue access is free before retaining AI_CATALOGUE_FREE=1. Check availability of `openai/gpt-6-luna`, the matching JUNE_DEFAULT_MODEL and the JUNE_MODEL_POLICY entry of 10000 micro-USD. There is no fallback to another paid model. Preserve the original cumulative limits, at most 500000 micro-USD and 50 requests. Never raise either limit. Reserve capacity for the owner's manual tests.
4. Only once reconciled, set the dedicated Preview-only text binding `AI_PILOT_WINDOW` to a JSON object with integer fields below. Preserve every existing binding and secret. The alias is reachable publicly. During this window visitors on the alias can use the bounded synthetic quota. Use a short supervised interval and the smallest practical quota including manual testing. Do not publish or distribute the alias to others. This mode is unsuitable for private ERP access. If exclusive network access is required, keep it closed until protected by a trusted edge policy.

| Field | Meaning |
| --- | --- |
| opens, expires | UTC epoch milliseconds, beginning after reconciliation and lasting no more than seven days. Keep opens fixed during the window. |
| previousRequests, previousMicroUsd | Exact cumulative D1 count and sum of reservations before opens, checked on bootstrap. |
| requests | Additional window cap including manual tests, within both remaining limits. |
| perNetwork | Smaller or equal cap per Cloudflare connecting IP across cookies. This limits usage and proves no identity. |

5. Upload the verified build including Pages Functions to the dedicated **Preview** only. Preserve the existing Pages deployment branch label `work/ai-intelligence-2.3d-june-cloudflare` that owns the authorized alias, passing the actual new Git SHA as commit metadata. This is a Pages label only. Do not push to or update that Git branch. Verify the exact origin `https://work-ai-intelligence-2-3d-ju.estockmerge-ai-preview.pages.dev`, environment, deployment ID, release header and asset hashes. Stop if the label cannot preserve that alias. No change to DNS, custom domains, the ERP Pages project, main or PR #24.
6. Check GET /api/copilot/status for JSON and automaticSession. A fresh browser should create a single same-origin POST /api/copilot/session without credentials from the operator. Catalogue connectivity alone does not demonstrate a paid completion. Return the deployment ID, SHA, sanitized D1/June reconciliation and remaining limits before further real turns. No automated paid retries. The browser test in tests/browser/enterprise/seamless.py uses a synthetic model exclusively.

### Safety and rollback

Only typed text, approved excerpts, bounded conversation memory and minimal nonfinancial context reach the pilot model. No ERP snapshot, server tool read or account lookup is authorized. Local reports stay available. A proposal needs user opt-in, review, confirmation and valid server grants plus the current Store revision. The model cannot commit. Session expiry preserves local history but a new synthetic tenant cannot retrieve the old server memory or authorize a stale proposal.

To close new pilot admissions, remove the window from Preview and redeploy the reviewed Preview build with that binding absent. Verify automaticSession is absent and trial calls are refused. In an emergency revoke trial sessions on the dedicated D1 under operator control. Roll back by restoring the previously recorded dedicated Preview deployment after checking its limits. Keep all usage, reservations, history, local data, migrations and the rest of Cloudflare untouched.

## Continuous access on the isolated Preview (2.3D.3.1)

This change ships disabled. A code push or a renewed cookie confers no new
spending authority. Keep the previous deployment and its configuration until
the operator approves a Preview cutover. Never use these settings in production.

1. Retain the existing AI_PILOT_WINDOW verbatim as the immutable accounting
   epoch. Its opening time anchors network keys and all post-opening counts.
   With no new bindings the original window and expiry remain enforced.
2. Only on the exact approved origin, AI_PILOT_ACCESS set to continuous-v1
   permits a one-hour renewable synthetic session independently of the old
   end time. Set it to revoked to suspend continuous access. A changed network
   or expired session starts a fresh sandbox without inheriting server memory.
   Renewal checks the current cookie, scope, network, origin, CSRF and D1
   session. Logout deletes that session. A new anonymous session cannot
   reinstate its predecessor's privileges. Admission still has minute,
   rolling 24-hour and active-session limits. Enterprise data requires
   separate verified ERP identity. Reviewed actions retain their grants.
3. Without AI_PILOT_SPEND, or with its value set to revoked, no paid turns
   are permitted in continuous mode. Keep it closed until invoice, pricing,
   worst-case request cost and D1 exposure have been reconciled and approved.
   If either new setting is present, inconsistent opt-in fails closed.
4. The server-only spending grant is JSON with exactly five fields.
   anchor is the original opening instant, asOf is a reviewed UTC millisecond
   cutoff, requests and reservedMicroUsd are the exact count and sum of
   **all** ai_runs before that cutoff, and until is either an exclusive UTC
   millisecond deadline or the explicit string until_revoked. Only approve
   indefinite duration by separate decision. This never lifts financial
   limits. Keep the original global budget, request count, model policy,
   per-network and epoch caps. Do not change the anchor to recover capacity.
5. Both history snapshots are checked again inside the atomic reservation.
   All outcomes count, including uncertain dispatches. Never automatically
   retry a paid request. Checkpoint drift requires review. Reservation totals
   do not substitute for provider billing. Do not release historical holds.
6. If verification fails, suspend spending, verify denial and preserve the
   ledger. Republish the verified previous complete Preview package and its
   original configuration only under separate approval. Do not restore D1
   from a snapshot. Do not rely on a native Pages Preview rollback.
