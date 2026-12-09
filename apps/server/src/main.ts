import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { Store } from '@vibeforge/db';
import { EnvOverrideSecretStore, KeyringSecretStore } from '@vibeforge/providers';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { newToken } from './security.js';

const config = loadConfig();
mkdirSync(config.home, { recursive: true });
mkdirSync(config.agentCwd, { recursive: true });

const store = await Store.open(config.dbFile);
const token = newToken();
const app = await buildApp({
  store,
  secrets: new EnvOverrideSecretStore(new KeyringSecretStore()),
  token,
  port: config.port,
  webDist: config.webDist,
  localAgentCwd: config.agentCwd,
  worktreesDir: config.worktreesDir,
  uploadsDir: config.uploadsDir,
  projectsDir: config.projectsDir,
  tracesDir: config.tracesDir,
  tracing: config.tracing,
  logger: true,
});

// Só o usuário do sistema lê este arquivo; a interface em desenvolvimento o usa para obter o token.
writeFileSync(config.sessionFile, JSON.stringify({ port: config.port, token }), { mode: 0o600 });

const shutdown = async () => {
  rmSync(config.sessionFile, { force: true });
  await app.close();
  store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: '127.0.0.1', port: config.port });
console.log(`\nVibeForge rodando em http://127.0.0.1:${config.port}\n`);
