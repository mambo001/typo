import { bindings, defineConfig, exports } from 'cf/config'

// Local development and tests use a fixed placeholder ID for the simulated
// database (package.json's db:migrate script targets the same ID). Production
// builds leave the ID out so the real database is provisioned on first deploy.
const LOCAL_DB_ID = '00000000-0000-4000-8000-000000000001'

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'keydash',
    compatibilityDate: '2026-12-01',
    entrypoint: './worker/index.ts',
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    env: {
      DB: bindings.d1({ name: 'keydash', id: mode === 'production' ? undefined : LOCAL_DB_ID }),
      RACE_ROOM: bindings.durableObject({ worker: 'keydash', exportName: 'RaceRoom' }),
      MATCHMAKER: bindings.durableObject({ worker: 'keydash', exportName: 'Matchmaker' }),
      // Per-IP request budgets. See worker/limits.ts for where each applies.
      API_LIMIT: bindings.rateLimit({ namespace: '1001', simple: { limit: 120, period: 60 } }),
      CREATE_LIMIT: bindings.rateLimit({ namespace: '1002', simple: { limit: 20, period: 60 } }),
    },
    exports: {
      RaceRoom: exports.durableObject({ storage: 'sqlite' }),
      Matchmaker: exports.durableObject({ storage: 'sqlite' }),
    },
  },
}))
