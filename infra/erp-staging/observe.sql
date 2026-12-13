-- Read-only aggregate for the approved STAGING binding only. Any nonzero
-- alarm, absent response or SQL error stops activation. Never reset counters.
SELECT CASE WHEN
  (SELECT count(*) FROM staging_realm WHERE id=1 AND org='estockmerge-staging'
    AND origin='https://rc.estockmerge-erp-staging.pages.dev' AND ceiling=0)=1
  AND NOT EXISTS(SELECT 1 FROM ai_enterprise_realm)
  AND NOT EXISTS(SELECT 1 FROM ai_policy)
  AND NOT EXISTS(SELECT 1 FROM ai_members)
  AND NOT EXISTS(SELECT 1 FROM ai_sessions)
  AND NOT EXISTS(SELECT 1 FROM ai_runs)
  THEN 0 ELSE 1 END AS alarm,
  count(*) AS requests,
  coalesce(sum(reserved),0) AS reserved_micro_usd,
  count(*) FILTER (WHERE state='running') AS in_flight,
  count(*) FILTER (WHERE state='uncertain') AS uncertain,
  count(*) FILTER (WHERE state='complete') AS completed,
  count(*) FILTER (WHERE state='rejected') AS rejected
FROM ai_runs;
