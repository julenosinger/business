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
