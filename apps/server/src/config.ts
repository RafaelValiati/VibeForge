import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ServerConfig {
  /** Pasta de dados do VibeForge (banco e arquivo de sessão). */
  home: string;
  port: number;
  dbFile: string;
  /** Arquivo com porta e token da execução atual, lido pela interface em desenvolvimento. */
  sessionFile: string;
  /** Interface já compilada (apps/web/dist). */
  webDist: string;
  /** Pasta vazia onde o agente local roda no modo conversa. */
  agentCwd: string;
  /** Cópias temporárias do projeto, apagadas depois de cada entrega. */
  worktreesDir: string;
  /** Arquivos e imagens que o usuário anexa no chat. */
  uploadsDir: string;
  /** Projetos que o próprio forge cria (do zero, cópia arrastada, GitHub): à vista, na pasta pessoal. */
  projectsDir: string;
  /** Rastro de cada pedido, para quem desenvolve o VibeForge ver o fluxo. VIBEFORGE_RASTRO=0 desliga. */
  tracesDir: string;
  tracing: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const home = resolve(env.VIBEFORGE_HOME?.trim() || join(homedir(), '.vibeforge'));
  const port = Number(env.VIBEFORGE_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('VIBEFORGE_PORT deve ser um número entre 1024 e 65535.');
  }
  const here = dirname(fileURLToPath(import.meta.url));
  return {
    home,
    port,
    dbFile: join(home, 'state.sqlite'),
    sessionFile: join(home, 'session.json'),
    agentCwd: join(home, 'agente'),
    worktreesDir: join(home, 'worktrees'),
    uploadsDir: join(home, 'anexos'),
    projectsDir: resolve(env.VIBEFORGE_PROJECTS?.trim() || join(homedir(), 'VibeForge')),
    tracesDir: join(home, 'rastros'),
    tracing: env.VIBEFORGE_RASTRO?.trim() !== '0',
    webDist: resolve(here, '..', '..', 'web', 'dist'),
  };
}
