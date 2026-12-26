import tailwindcss from '@tailwindcss/vite'
import { createLogger, defineConfig, type Plugin } from 'vite'
import sharp from 'sharp'
import { basename } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const publicAssets = ['/icons/omi-180.png', '/icons/omi.svg', '/icons/omi-192.png', '/icons/omi-512.png', '/icons/omi-maskable.png', '/manifest.webmanifest']
// Rasterize only the twelve highly detailed courts. Keep pip cards vector-sharp.
function mobileDeck(): Plugin {
  return {
    name: 'omi-mobile-deck', enforce: 'pre', apply: 'build',
    async load(id) {
      const [path, query] = id.split('?')
      if (!query?.includes('url') || !/\/assets\/classic\/[JQK][SHDC]\.svg$/.test(path)) return
      const source = await sharp(path).resize(480).webp({ lossless: true }).toBuffer()
      const ref = this.emitFile({ type: 'asset', name: basename(path, '.svg') + '.webp', source })
      return 'export default import.meta.ROLLUP_FILE_URL_' + ref
    },
  }
}

function offlineShell(): Plugin {
  return {
    name: 'omi-offline-shell',
    apply: 'build',
    writeBundle({ dir }) {
      if (!dir) throw new Error('Missing build output directory')
      const files = ['/index.html', ...publicAssets, ...readdirSync(dir + '/assets').filter(f => !f.endsWith('.gz')).map(file => '/assets/' + file)]
      const hash = createHash('sha256')
      for (const file of files) {
        const data = readFileSync(dir + file)
        hash.update(file).update(data)
        if (file.endsWith('.wasm') || (file.endsWith('.svg') && data.length > 8192)) writeFileSync(dir + file + '.gz', gzipSync(data, { level: 9 }))
      }
      const shell = files.filter(file => !file.startsWith('/assets/') ||
        /\.(js|css)$|\/((JC|KH|AS)-|dm-sans-latin-wght|noto-sans-sinhala-sinhala-wght)/.test(file) && !file.includes('/wasm_exec-'))
      const worker = readFileSync(new URL('./worker.js', import.meta.url), 'utf8')
      hash.update(worker)
      writeFileSync(dir + '/sw.js', worker
        .replace('/* VERSION */ null', JSON.stringify('omi-shell-' + hash.digest('hex').slice(0, 16)))
        .replace('/* SHELL */ []', JSON.stringify(shell))
        .replace('/* ASSETS */ []', JSON.stringify(files)))
    },
  }
}
const logger = createLogger()
for (const level of ['info', 'warn', 'warnOnce', 'error'] as const) {
  const log = logger[level].bind(logger)
  logger[level] = (message, options) => log(message.replace(/(ticket=)[^&\s)]+/g, '$1[redacted]'), options)
}
export default defineConfig({
  customLogger: logger,
  plugins: [mobileDeck(), tailwindcss(), offlineShell()],
  build: { outDir: 'embed/dist', emptyOutDir: true, target: 'es2022' },
  server: {
    port: 5173, strictPort: true,
    // Browser API traffic is same-origin here. Let Go decide which CORS
    // headers to emit, including on preflight and rejected requests.
    cors: false,
    proxy: {
      // Preserve the browser-facing Host and Origin on HTTP and WebSocket.
      '^/api/v1(?:/|$)': { target: 'http://127.0.0.1:8080', ws: true, changeOrigin: false, rewriteWsOrigin: false },
      '/health': { target: 'http://127.0.0.1:8080' },
    },
  },
})
