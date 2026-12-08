# VibeForge

Parceiro de projeto para vibe coders. Você conversa sobre a sua ideia; por trás, um modelo forte orienta modelos baratos que constroem o software, gastando a cota cara só onde ela faz diferença.

> **Estado atual: etapa 1.5.** Já funciona a conversa com resposta em tempo real e roteamento automático entre um modelo **rápido** e um **inteligente**: o app decide sozinho qual usar em cada mensagem para economizar cota sem perder qualidade. O gerente, os executores e a memória do projeto chegam nas próximas etapas.

## Requisitos

- Node.js 22 ou mais novo
- Uma chave de API do Google Gemini, Groq ou OpenRouter (contas gratuitas servem), ou do Claude (Anthropic), que é cobrado por uso

## Como rodar

**Windows:** dê dois cliques em `Iniciar.cmd`. Ele instala as dependências, compila a interface e abre o navegador em http://127.0.0.1:4317.

**Linux/macOS, ou terminal no Windows:**

```bash
corepack enable        # ativa o pnpm (uma vez só)
pnpm install
pnpm start             # compila a interface e sobe o servidor
```

Abra http://127.0.0.1:4317, clique em **Conectar uma IA**, cole a chave e o ID do modelo. Com duas IAs conectadas, escolha qual é a **Rápida** e qual é a **Inteligente** no topo da mesma tela.

### Desenvolvimento

```bash
pnpm dev          # servidor com recarga + interface Vite em http://127.0.0.1:5173
pnpm test         # testes (Vitest)
pnpm typecheck    # checagem de tipos de todos os pacotes
pnpm db:generate  # gera migração depois de mudar packages/db/src/schema.ts
```

Copie `.env.example` para `.env` só se precisar mudar a pasta de dados ou a porta.

## Estrutura

```
apps/
  server/      API local (Fastify), segurança, streaming do chat
  web/         interface (React + Vite + Tailwind)
packages/
  shared/      tipos e contratos entre servidor e interface
  core/        roteador Rápido/Inteligente, triagem e substituição de provedores
  db/          banco SQLite (libSQL + Drizzle), migrações
  providers/   modelos de IA (AI SDK) e cofre de chaves
```

## Segurança e privacidade

- O servidor só aceita conexões do próprio computador (127.0.0.1) e confere o cabeçalho `Host`, o que bloqueia ataques de DNS rebinding.
- Cada execução gera um token aleatório; toda chamada à API exige esse token.
- As chaves de API ficam no cofre do sistema (Gerenciador de Credenciais no Windows, Keychain no macOS) e nunca voltam para o navegador.
- O Claude entra só por chave de API da plataforma da Anthropic, com confirmação explícita de cobrança. O VibeForge não usa o login da assinatura do Claude (Pro/Max), porque a Anthropic não permite isso em aplicativos de terceiros.
- Conversas ficam em `~/.vibeforge/state.sqlite`, sem criptografia adicional. O conteúdo das mensagens é enviado ao provedor de IA escolhido.

## Licença

Todos os direitos reservados. Este código não é open source.
