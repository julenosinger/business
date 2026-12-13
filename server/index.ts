/**
 * Servidor HTTP do backend (fase 2.9 → 2.4.2) — bootstrap.
 *
 * Configuração (variáveis de ambiente — nunca no frontend):
 * - GBOS_API_TOKEN     (obrigatório) — segredo de autenticação de dono único (ledger; nunca vai ao navegador).
 * - GBOS_LOGIN_SECRET  (opcional)    — segredo usado APENAS para o login do navegador (vira sessão cookie).
 * - GBOS_ALLOWED_ORIGIN(opcional)    — origem permitida para CORS (ex.: http://localhost:5173).
 * - GBOS_COOKIE_SECURE (opcional '1')— envia cookie com Secure (produção sob HTTPS).
 * - GBOS_ORG_ID / GBOS_DB_PATH / GBOS_ALLOW_MEMORY / PORT — persistência e execução.
 *
 * IA (opcional): GBOS_AI_PROVIDER, GBOS_AI_API_KEY, GBOS_AI_MODEL, GBOS_AI_BASE_URL.
 */
import { checkStaging, checkHost } from './staging'
import { startCheckoutMonitor } from './checkout-monitor'
import { createApi } from './api'
import { createChatApi } from './chat'
import { resolveProvider } from './ai'
import { LedgerDb } from './db'
import { SessionStore } from './session'
import { loginUsers, sessionScope } from './login'
import { createHandler } from './handler'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const token = process.env.GBOS_API_TOKEN
const orgId = process.env.GBOS_ORG_ID ?? 'local'
const dbPath = process.env.GBOS_DB_PATH
const allowMemory = process.env.GBOS_ALLOW_MEMORY === '1'
const port = Number(process.env.PORT ?? 8787)
const loginSecret = process.env.GBOS_LOGIN_SECRET
const allowedOrigin = process.env.GBOS_ALLOWED_ORIGIN?.trim()
const deployment = process.env.GBOS_DEPLOYMENT || 'standalone'
const hosted = deployment === 'staging' || deployment === 'preview' || deployment === 'production' || process.env.NODE_ENV === 'production'
const cookieSecure = hosted || process.env.GBOS_COOKIE_SECURE === '1'
// Diretório do frontend compilado (same-origin). Default: `dist/` na raiz do projeto.
const staticDir = process.env.GBOS_STATIC_DIR?.trim() || resolve(process.cwd(), 'dist')

if (!token) {
  console.error('GBOS_API_TOKEN is required (single-owner auth secret). Refusing to start without authentication.')
  process.exit(1)
}
if ((!dbPath || dbPath === ':memory:') && (hosted || !allowMemory)) {
  console.error('GBOS_DB_PATH is required for a persistent backend (e.g. /data/gbos.sqlite). Set GBOS_ALLOW_MEMORY=1 only for development/tests.')
  process.exit(1)
}

const users = loginUsers(loginSecret, process.env.GBOS_LOGIN_USERS)
if (deployment === 'staging') {
  if (process.env.RENDER) checkHost(process.env, readFileSync('/proc/self/mountinfo', 'utf8'))
  checkStaging(process.env, users)
} else if (process.env.GBOS_STAGING_KEY) throw Error('unexpected_staging_configuration')
const db = new LedgerDb(dbPath ?? ':memory:')
const stage = deployment === 'staging'
const opened = stage ? lstatSync(db.path, { bigint: true }) : undefined
if (stage) db.db.exec('PRAGMA synchronous=FULL')
const depositors = {
  mainnet: process.env.GBOS_DEPOSITOR_MAINNET?.trim() || undefined,
  testnet: process.env.GBOS_DEPOSITOR_TESTNET?.trim() || undefined,
}
const api = createApi(db, { token, orgId, depositors })
if (users.some(user => user.secret === token)) throw Error('distinct_server_and_browser_credentials_required')
const scope = sessionScope(token, orgId, deployment, users)
// A previous authorization must not revive if a configuration is rolled back.
// The staging volume is single-org, single-writer and checked before this point.
if (deployment === 'staging') db.db.query('DELETE FROM web_sessions WHERE scope<>?').run(scope)
const sessions = new SessionStore(undefined, db, scope)
const provider = resolveProvider({
  provider: process.env.GBOS_AI_PROVIDER,
  apiKey: process.env.GBOS_AI_API_KEY,
  model: process.env.GBOS_AI_MODEL,
  baseUrl: process.env.GBOS_AI_BASE_URL,
})
const chat = createChatApi({ sessions, provider })

if (!provider) console.log('AI chat is unavailable: set GBOS_AI_PROVIDER and GBOS_AI_API_KEY to enable real responses.')
if (!users.length) console.log('Browser login disabled: set GBOS_LOGIN_SECRET to allow authenticated chat from the browser.')
if (existsSync(resolve(staticDir, 'index.html'))) console.log(`Serving frontend from ${staticDir} (same-origin).`)
else console.log(`Frontend not found at ${staticDir} — only /api/* will be served.`)

// The synthetic realm has no chain credentials or external settlement jobs.
if (deployment !== 'staging') startCheckoutMonitor(db, orgId)

const handler = createHandler({ api, chat, sessions, db, users, allowedOrigin, cookieSecure, sessionMaxAge: 8 * 60 * 60, staticDir })
function sameVolume() {
  try {
    const current = lstatSync(db.path, { bigint: true })
    return opened && current.dev === opened.dev && current.ino === opened.ino && current.nlink === 1n
  } catch {
    return false
  }
}

let draining = false
const server = Bun.serve({
  port,
  ...(deployment === 'staging' && port === 0 ? { hostname: '127.0.0.1' } : {}),
  ...(stage ? { maxRequestBodySize: 8192, idleTimeout: 15 } : {}),
  fetch: stage ? (req: Request) => {
    if (draining || !sameVolume())
      return Response.json({ error: 'staging_volume_unavailable' }, {status: 503, headers: {'cache-control':'no-store'}})
    return handler(req)
  } : handler,
})

console.log(JSON.stringify({ event: 'backend_listening', port: server.port }))

if (stage) {
  const shutdown = async () => {
    if (draining) return
    draining = true
    // Reserve time for the host's termination deadline. Do not close SQLite
    // while a request is executing or remove a WAL on an interrupted drain.
    const timeout = setTimeout(() => process.exit(1), 25000)
    try {
      await server.stop(false)
      db.close()
      console.log(JSON.stringify({ event: 'staging_drained' }))
    } finally {
      clearTimeout(timeout)
    }
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}
