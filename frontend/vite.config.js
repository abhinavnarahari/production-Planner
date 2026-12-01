import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const SERVER_ENV_KEYS = ['ERP_BASE_URL', 'ERP_API_KEY', 'ERP_API_SECRET', 'WO_EXTRA_FIELDS']

// During `npm run dev`, answer /api/* with the same Netlify Function that runs in production,
// so there is a single backend implementation. ERP_* values come from frontend/.env.local
// (gitignored, and never bundled into the browser because they lack the VITE_ prefix).
const localApi = (env) => ({
  name: 'local-netlify-function',
  configureServer(server) {
    for (const key of SERVER_ENV_KEYS) {
      if (env[key] !== undefined) process.env[key] = env[key]
    }
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/api/')) return next()
      try {
        const { default: handler } = await server.ssrLoadModule('/netlify/functions/api.mjs')
        const response = await handler(new Request(new URL(req.url, 'http://localhost'), { method: req.method }))
        res.statusCode = response.status
        response.headers.forEach((value, key) => res.setHeader(key, value))
        res.end(Buffer.from(await response.arrayBuffer()))
      } catch (err) {
        next(err)
      }
    })
  },
})

export default defineConfig(({ mode }) => ({
  plugins: [react(), localApi(loadEnv(mode, process.cwd(), ''))],
}))
