-- Isolated staging D1 only, after the shared schema and the empty enterprise realm.
CREATE TABLE IF NOT EXISTS staging_realm (
  id INTEGER PRIMARY KEY CHECK(id=1),
  org TEXT NOT NULL CHECK(org='estockmerge-staging'),
  origin TEXT NOT NULL CHECK(origin='https://rc.estockmerge-erp-staging.pages.dev'),
  ceiling INTEGER NOT NULL CHECK(ceiling=0)
) STRICT;
INSERT INTO staging_realm VALUES(1,'estockmerge-staging','https://rc.estockmerge-erp-staging.pages.dev',0)
ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS staging_login_limits (
  bucket TEXT PRIMARY KEY, minute INTEGER NOT NULL, hits INTEGER NOT NULL
) STRICT;
