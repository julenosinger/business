-- Dedicated AI Preview D1. Apply once before enabling the binding.
CREATE TABLE IF NOT EXISTS ai_members (
  login_digest TEXT PRIMARY KEY, tenant TEXT NOT NULL, org TEXT NOT NULL,
  user_id TEXT NOT NULL, capabilities TEXT NOT NULL DEFAULT '[]',
  admin INTEGER NOT NULL DEFAULT 0 CHECK(admin IN (0,1)), UNIQUE(tenant,user_id)
);
CREATE TABLE IF NOT EXISTS ai_sessions (
  digest TEXT PRIMARY KEY, login_digest TEXT NOT NULL REFERENCES ai_members(login_digest) ON DELETE CASCADE,
  origin TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_sessions_expiry ON ai_sessions(expires);
CREATE TABLE IF NOT EXISTS ai_login_limits (bucket TEXT PRIMARY KEY, minute INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_policy (
  tenant TEXT PRIMARY KEY, model TEXT NOT NULL, routing TEXT NOT NULL CHECK(routing IN ('default','economical')),
  daily INTEGER NOT NULL CHECK(daily >= 0), monthly INTEGER NOT NULL CHECK(monthly >= daily)
);
CREATE TABLE IF NOT EXISTS ai_runs (
  tenant TEXT NOT NULL, user_id TEXT NOT NULL, request_id TEXT NOT NULL, conversation TEXT NOT NULL,
  fingerprint TEXT NOT NULL, agent TEXT NOT NULL, grants TEXT NOT NULL, model TEXT NOT NULL,
  created INTEGER NOT NULL, reserved INTEGER NOT NULL CHECK(reserved > 0),
  state TEXT NOT NULL CHECK(state IN ('running','complete','uncertain','rejected')),
  error_code TEXT, input_tokens INTEGER, output_tokens INTEGER, completed INTEGER, session_digest TEXT NOT NULL,
  PRIMARY KEY(tenant,user_id,request_id)
);
CREATE INDEX IF NOT EXISTS ai_runs_window ON ai_runs(tenant,created);
CREATE INDEX IF NOT EXISTS ai_runs_conversation ON ai_runs(tenant,user_id,conversation,created);
CREATE TABLE IF NOT EXISTS ai_memory (
  tenant TEXT NOT NULL, user_id TEXT NOT NULL, request_id TEXT NOT NULL,
  question TEXT NOT NULL, answer TEXT NOT NULL, evidence TEXT, expires INTEGER NOT NULL,
  PRIMARY KEY(tenant,user_id,request_id),
  FOREIGN KEY(tenant,user_id,request_id) REFERENCES ai_runs(tenant,user_id,request_id)
);
CREATE INDEX IF NOT EXISTS ai_memory_expiry ON ai_memory(expires);
