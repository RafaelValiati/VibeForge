# Registro de mudanças

## 0.1.0 — Etapa 1: fundação

- Monorepo TypeScript com pnpm: `apps/server`, `apps/web`, `packages/shared`, `packages/db`, `packages/providers`.
- Servidor local em 127.0.0.1 com checagem de `Host`, token por execução e CSP rígida.
- Banco SQLite (libSQL + Drizzle) com migrações; todas as tabelas já têm `workspace_id` e `user_id`.
- Conexão com Google Gemini, Groq e OpenRouter usando a conta do próprio usuário; chaves no cofre do sistema.
- Claude (Anthropic) como provedor por chave de API, marcado como pago e ativado só com confirmação explícita de cobrança.
- Chat com resposta em tempo real (Server-Sent Events), botão de parar, histórico de conversas e títulos automáticos.
- Interface em português, tema escuro, adaptada para celular.
- Inicializador `Iniciar.cmd` para Windows.
- 19 testes automatizados (banco, provedores, segurança e streaming do servidor).
