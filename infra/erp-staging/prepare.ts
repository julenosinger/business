// Generates files only. Never calls Render, Pages, D1 or the provider.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stagingBackend, stagingOrganization, stagingOrigin } from '../../src/lib/staging-realm'

export function prepare(render: string, pages: string, release: string) {
  assert.match(release, /^[a-f0-9]{40}$/)
  const blueprint = Bun.YAML.parse(render) as { services: Record<string, unknown>[] }
  const service = {
    type: 'web', name: 'estockmerge-bun-staging', runtime: 'docker',
    repo: 'https://github.com/julenosinger/business',
    branch: 'work/erp-2.3e.2.1-hybrid-staging-activation',
    dockerfilePath: './Dockerfile', dockerContext: '.', dockerCommand: 'bun server/staging-host.ts serve',
    autoDeployTrigger: 'off', numInstances: 1, plan: '0.5c-512mb', healthCheckPath: '/api/health',
    disk: { name: 'estockmerge-erp-staging-sqlite', mountPath: '/data', sizeGB: 1 },
    envVars: [
      { key: 'GBOS_DEPLOYMENT', value: 'staging' },
      { key: 'GBOS_ORG_ID', value: stagingOrganization },
      { key: 'GBOS_COOKIE_SECURE', value: '1' },
      { key: 'GBOS_DB_PATH', value: '/data/staging.sqlite' },
      { key: 'GBOS_ALLOWED_ORIGIN', value: stagingOrigin },
      { key: 'GBOS_ACCOUNTING_TIME_ZONE', value: 'America/Sao_Paulo' },
      ...['GBOS_RELEASE','GBOS_STAGING_KEY','GBOS_API_TOKEN','GBOS_LOGIN_USERS'].map(key => ({ key, sync: false })),
    ],
  }
  assert.deepEqual(blueprint, { services: [service] })
  const project = JSON.parse(pages)
  assert.deepEqual(project, {
    name: 'estockmerge-erp-staging', production_branch: 'disabled-production-no-deploy',
    deployment_configs: {
      production: { env_vars: {}, d1_databases: {} },
      preview: { compatibility_date: '2025-04-01', env_vars: {
        AI_ENTERPRISE_ORIGIN: { type: 'plain_text', value: stagingOrigin },
        GBOS_STAGING_BACKEND_ORIGIN: { type: 'plain_text', value: stagingBackend },
      } },
    },
  })
  const commission = render.replace('staging-host.ts serve', 'staging-host.ts commission')
    .replace('healthCheckPath: /api/health', 'healthCheckPath: /commission')
  assert.deepEqual(Bun.YAML.parse(commission), { services: [{ ...service,
    dockerCommand: 'bun server/staging-host.ts commission', healthCheckPath: '/commission' }] })
  return { commission, plan: {
    release, branch: 'rc', pages: project.name, origin: stagingOrigin, backend: stagingBackend,
    database: 'estockmerge-erp-staging-metering', binding: 'AI_ENTERPRISE_DB',
    sql: ['001-copilot.sql', '002-proposals.sql', '001-realm.sql', '003-stage.sql'],
    previewSecretNames: ['GBOS_STAGING_KEY'], authorizedMicroUSD: 0, approvedForProvisioning: false,
  } }
}

if (import.meta.main) {
  const dir = process.argv[2]
  const read = (file: string) => readFileSync(join(dir, file), 'utf8')
  const { commission, plan } = prepare(read('render.yaml'), read('pages.json'), read('../commit').trim())
  writeFileSync(join(dir, 'render-commission.yaml'), commission, { flag: 'wx' })
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' })
}
