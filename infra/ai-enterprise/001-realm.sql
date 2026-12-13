-- Fresh enterprise metering DB ONLY. Requires the shared 001-copilot.sql
-- and 002-proposals.sql schema. No financial authorization is seeded.
CREATE TABLE IF NOT EXISTS ai_enterprise_realm (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  tenant TEXT NOT NULL UNIQUE CHECK(tenant<>'local'),
  origin TEXT NOT NULL CHECK(origin='https://estockmerge.com'),
  ceiling INTEGER NOT NULL CHECK(ceiling>=0),
  user_daily INTEGER NOT NULL CHECK(user_daily BETWEEN 0 AND ceiling),
  until_ms INTEGER NOT NULL CHECK(until_ms>=0)
) STRICT;
