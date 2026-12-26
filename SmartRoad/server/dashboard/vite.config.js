import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  if (mode === 'production') {
    for (const name of ['VITE_API_URL', 'VITE_AI_API_URL']) {
      if (!env[name]) continue
      let url
      try {
        url = new URL(env[name])
      } catch {
        throw new Error(`${name} must be a valid absolute URL.`)
      }
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) {
        throw new Error(`${name} must use HTTPS in production.`)
      }
    }
  }
  return {
    plugins: [react(), tailwindcss()],
  }
})
