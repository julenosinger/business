# eStockMerge AI Intelligence 2.0

## Review scope

The Operations Center at `/agents` manages configurations. The Business Copilot at `/chatbot` sends explicit questions through the existing Bun chat handler. Both use the same agent identity and read contract. This branch is based on payroll and backend candidate `0f3ad58aaf37c1c6c6fe562d8433f1dfc15c808b`. Production at the start of the review was `de7451d70fa603c48ae9e18ec70f8e945075d6bc`. The pull request targets the candidate so its diff can be reviewed independently of PR #10.

## What changed

| Previous behavior | Review behavior |
| --- | --- |
| Six template cards, a global configuration array and a fixed paused label | Twelve specialties, editable read scopes, template and custom configuration, pause/enable, duplication, confirmed deletion and organization-specific storage |
| Latest configuration shown as activity | Activity comes from conversation attempts. A completed task needs a successful response with a matching execution receipt. Pending reviews count failed responses retained in history |
| Enabling a configuration could be mistaken for a running service | An operational configuration requires a matching session organization, enabled state, compatible model and grants, and a successful provider response observed in that organization during the last five minutes. A failed provider call clears that observation |
| Unscoped chat history and a generic assistant | Agent selection persists with the conversation. Archived agent conversations remain readable. Templates work without creating a configuration |
| Browser data embedded in the system prompt | Static system instructions, a separate untrusted user-data message and a separate question. Browser snapshots contain only allowlisted aggregate fields |

The catalog includes Finance, Accounting, Treasury, Sales, Inventory, Logistics, Payroll, Procurement, Risk & Compliance, Business Intelligence, Tax and Executive. A template defines the maximum read scope. The editor can narrow it. Open Chat selects a conversation or prepares a new one. Run Analysis explicitly submits a read-only summary request when the runtime has recent verification. Opening a card, loading a page or changing the routing preference never calls a paid provider.

## Architecture and trust boundaries

| Layer | Responsibility |
| --- | --- |
| `src/lib/ai-contract.ts` | Specialty registry, metrics per capability, provider support, request and receipt validation. Execution contracts distinguish explicit routing, streaming, usage, memory and collaboration |
| `src/lib/agent-context.ts` | Projects requested ERP indicators using existing Mainnet selectors and the journal cash-flow projection. Cash values cross the boundary as original-currency integer strings. Gateway fees retain their USDC unit |
| `src/lib/agent-workspace.ts`, `ai-storage.ts`, `chat.ts` | Validate records, retain scoped conversations, detect stale configuration edits and bind an asynchronous response to its original conversation |
| `src/lib/ai-runtime.ts`, `chat-client.ts` | Discover server status, establish the existing session and send requests with credentials and the CSRF header |
| `server/handler.ts`, `chat.ts`, `login.ts` | Authenticate, rate-limit, authorize the organization and each scope, validate shape and size, and record execution metadata after a real provider response |
| `server/ai.ts` | Existing server-only OpenAI and Anthropic adapters. The deployed server selects its configured model |
| `functions/api/[[path]].ts` | Dedicated optional `GBOS_AI2_PREVIEW_ORIGIN`. The anonymous upstream probe requires a Preview Bun service with a file-backed database before forwarding credentials |

`GET /api/chat/status?workspace=2` returns organization, permitted capabilities and model information only for an authenticated session. The legacy status response keeps its original shape. Owner sessions with chat permission can use supported read scopes. Named members need `chat:write` and explicit grants such as `ai:read:inventory` for scoped data. A payments permission grants no AI data capability. Member permissions are configured on the server. Changing the selected agent never adds server privileges.

The model receives current-period aggregates and point-in-time counts with source, date and currency. Organization and agent identifiers remain in internal authorization and audit metadata. Product and employee names, payroll wallets, customer lists, transaction hashes and raw backups are excluded from the structured snapshot. Free-form questions and instructions are user content. Operators should omit confidential information. Recognizable credential patterns and backup markers are rejected before forwarding. HTML and external media in model output are rendered as inert text. Markdown supports headings, emphasis, lists and code.

Provider calls are single-turn. Previous conversations are available locally. Automatic routing is a stored preference for future support. Multi-agent execution, streaming, token accounting, model routing, DeepSeek and Gemini are planned. Provider keys, signing tools and financial mutation endpoints are outside the Copilot contract.

## Persistence and migration

Each new configuration and conversation has a separate version-2 record under `gbos:ai:v2:<organization>:`. Open-conversation navigation uses tab-scoped session storage. Reload preserves the selected agent. Distinct ledger organization IDs get distinct stores. For the legacy ledger identifier `local`, the namespace also includes the saved company name. Switching to another named local company opens its own AI workspace, and returning to the original name restores its history. Two backups with the same generic identifier and the same company name have no distinguishable tenant identity. Use distinct ERP organization IDs or separate browser profiles for those cases. Browser storage is accessible to the browser profile owner and is not a server-side tenant database.

Existing `gbos:agents` and `gbos:chat` arrays are retained byte-for-byte. On startup the app records the original ERP ledger organization when identifiable. **AI Operations Center → Settings** offers separate, confirmed copy operations for that organization. Import validates the entire list before copying, preserves IDs, detects conflicts and records completion. Retrying an import does not resurrect previously deleted records. Malformed or unattributed records remain available for owner review. A successful copy does not change the ERP backup format. Cross-device synchronization and transactional cross-tab editing are outside this local storage boundary.

## Reproduce the validation

Use the repository CI runtime, Bun 1.4.5.

```sh
bun install --frozen-lockfile
bun run test
bun run typecheck
bun run typecheck:server
bun run lint
bun run build
```

The starting suite produced 879 passes and 3,526 assertions. The candidate produced 893 passes and 3,627 assertions across 90 files, with zero failures. Both TypeScript checks, lint and the production build passed. The pre-existing large-chunk warning remains. The additional suite in `tests/ai-intelligence.test.tsx` checks all twelve templates, management, stale writes, legacy copying, isolation, retry, receipt matching, content rendering, grants, source filtering, prompts and provider unavailability. Controlled provider fixtures test the contract. They do not establish a hosted provider connection.

`scripts/validate-ai-workspace.py` runs Chromium with fresh synthetic profiles in English and Portuguese, light and dark, at 1440, 1024, 768, 390 and 320 px. Install Python Playwright and Chromium in the validation environment. Run against the isolated Preview with an output directory for screenshots:

```sh
python3 scripts/validate-ai-workspace.py "$PREVIEW_ORIGIN" ./validation-images
```

The runner permits same-origin GET requests, including the real status endpoint, and blocks external requests and writes. Its unavailable-runtime assertions target a Preview without a configured provider. The local equivalent uses the compiled frontend served by Bun with a disposable database and no AI credentials.

## Manual review

1. Open Agents and inspect the four counts in a fresh profile. Open the catalog and check each specialty's permissions.
2. Use the Inventory template, enable it, change its instructions and save it. Open My Agents, duplicate it, pause the copy and delete the copy with confirmation.
3. From the original, open Chat. Check the selector, refresh and verify that the specialty persists. Switch to General Assistant and inspect the context and connection information.
4. Open and collapse conversation history. Search an imported synthetic conversation. In Settings, import an identified legacy fixture twice and verify the retained original and unchanged counts.
5. Switch between PT/EN and Light/Dark. Check keyboard navigation, mobile history, the composer and the page width.
6. With no backend or provider, confirm that sending and analysis are unavailable. In a future authorized provider trial, check a successful analysis receipt, cancellation/retry, scope rejection and the absence of financial effects.

## Rollback

Close the draft pull request or redeploy the previously validated isolated Preview commit. The original candidate and production references are independent. Leave both the legacy and version-2 browser records in place. Rolling back the UI requires no database restore, data import, financial reversal, or credential rotation.

## Next dependency

Provision or connect a separately authorized Preview Bun backend with persistent SQLite, a distinct organization and a server-managed AI credential. Validate session permissions and one budget-authorized provider response before assessing hosted execution. Measure latency, usage and failure recovery there before considering routing or additional providers.
