import { stagingApi } from '../../server/edge/staging'
import type { CopilotEnv } from '../../server/edge/copilot'

// Defined by the offline packager. Never derive the expected release from a request or binding.
declare const __PAGES_RELEASE__: string

export default {
  fetch(request: Request, env: CopilotEnv & { ASSETS: { fetch(request: Request): Promise<Response> } }) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
    return stagingApi(request, env, fetch, __PAGES_RELEASE__)
  },
}
