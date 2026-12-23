-- Isolated AI infrastructure only. No rows are enrolled by migration.
CREATE TABLE IF NOT EXISTS ai_action_grants (
  login_digest TEXT NOT NULL REFERENCES ai_members(login_digest) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('customer','supplier','sale','purchase','map_sheet')),
  PRIMARY KEY(login_digest,kind)
);
CREATE TABLE IF NOT EXISTS ai_proposals (
  tenant TEXT NOT NULL, user_id TEXT NOT NULL, request_id TEXT NOT NULL,
  revision INTEGER NOT NULL, generation INTEGER NOT NULL, digest TEXT NOT NULL, confirmed_digest TEXT,
  PRIMARY KEY(tenant,user_id,request_id),
  FOREIGN KEY(tenant,user_id,request_id) REFERENCES ai_runs(tenant,user_id,request_id)
);
