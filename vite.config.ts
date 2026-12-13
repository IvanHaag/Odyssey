import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { IncomingMessage } from 'node:http'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// Dev only: serve netlify/functions/<name>.mts at the path from its `config.path`,
// so `npm run dev` works without the Netlify CLI. Production uses real Netlify Functions.
const functions: Record<string, string> = {
  '/api/geocode': '/netlify/functions/geocode.mts',
}

function netlifyFunctionsDev(env: Record<string, string>): Plugin {
  return {
    name: 'netlify-functions-dev',
    apply: 'serve',
    configureServer(server) {
      Object.assign(process.env, env)
      server.middlewares.use(async (req: IncomingMessage, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const file = functions[url.pathname]
        if (!file) return next()
        try {
          const mod = await server.ssrLoadModule(file)
          const request = new Request(url, {
            method: req.method,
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
