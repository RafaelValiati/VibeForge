import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const home = process.env.VIBEFORGE_HOME?.trim() || join(homedir(), '.vibeforge');
const port = Number(process.env.VIBEFORGE_PORT ?? 4317);

/**
 * Em desenvolvimento, a página vem do Vite e não do servidor do VibeForge.
 * Este plugin lê o token da sessão atual (gravado pelo servidor) e o injeta no HTML.
 */
function devToken(): Plugin {
  return {
    name: 'vibeforge-dev-token',
    apply: 'serve',
    transformIndexHtml(html) {
      try {
        const session = JSON.parse(readFileSync(join(home, 'session.json'), 'utf8')) as { token: string };
        return html.replace('__VIBEFORGE_TOKEN__', session.token);
      } catch {
        return html;
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devToken()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: `http://127.0.0.1:${port}`, changeOrigin: true },
    },
  },
  build: {
    sourcemap: false,
  },
});
