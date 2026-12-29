import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { IncomingMessage } from 'node:http'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// Dev only: serve netlify/functions/<name>.mts at the path from its `config.path`,
// so `npm run dev` works without the Netlify CLI. Production uses real Netlify Functions.
const functions: Record<string, string> = {
  '/api/geocode': '/netlify/functions/geocode.mts',
  '/api/route': '/netlify/functions/route.mts',
  '/api/pois': '/netlify/functions/pois.mts',
  '/api/members': '/netlify/functions/members.mts',
  '/api/invites': '/netlify/functions/invites.mts',
}

function netlifyFunctionsDev(env: Record<string, string>): Plugin {
  return {
    name: 'netlify-functions-dev',
    apply: 'serve',
    configureServer(server) {
      Object.assign(process.env, env)
      server.middlewares.use(async (req: IncomingMessage, res, next) => {
        const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
        const file = functions[url.pathname]
        if (!file) return next()
        try {
          const mod = await server.ssrLoadModule(file)
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(chunk as Buffer)
          const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && chunks.length > 0
          const request = new Request(url, {
            method: req.method,
            body: hasBody ? Buffer.concat(chunks) : undefined,
            headers: Object.entries(req.headers).flatMap(([k, v]) =>
              v === undefined ? [] : [[k, Array.isArray(v) ? v.join(', ') : v] as [string, string]],
            ),
          })
          const response: Response = await mod.default(request)
          res.statusCode = response.status
          response.headers.forEach((value, key) => res.setHeader(key, value))
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (err) {
          server.config.logger.error(`[functions] ${file}: ${String(err)}`)
          res.statusCode = 500
          res.end('function error')
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), netlifyFunctionsDev(loadEnv(mode, process.cwd(), ''))],
  worker: { format: 'es' },
}))
