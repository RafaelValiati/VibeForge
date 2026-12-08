# VibeForge

Parceiro de projeto para vibe coders. Você conversa sobre a sua ideia; por trás, um modelo forte orienta modelos baratos que constroem o software, gastando a cota cara só onde ela faz diferença.

> **Estado atual: etapa 1.6.** Você conecta as suas IAs, o VibeForge testa cada uma e monta o time sozinho: um modelo **rápido** para o dia a dia, um **inteligente** para planejamento e código difícil e um **especialista em interface** (como o v0). Cada mensagem vai para quem faz melhor aquilo, economizando cota sem perder qualidade. O gerente, os executores e a memória do projeto chegam nas próximas etapas.

## Requisitos

- Node.js 22 ou mais novo
- Pelo menos uma IA, de um destes dois jeitos:
  - **Chave de API:** Google Gemini, Groq ou OpenRouter (contas gratuitas servem), ou Claude (Anthropic), OpenAI (GPT) e Vercel v0, cobrados por uso. Aqui a assinatura do ChatGPT Plus ou do Claude Pro não vale: são as chaves das plataformas de desenvolvedores.
  - **Agente local:** o Claude Code instalado no seu computador, usando o login que você já fez nele. Não precisa de chave e não gera cobrança nova: o uso entra na sua própria assinatura.

## Como rodar

**Windows:** dê dois cliques em `Iniciar.cmd`. Ele instala as dependências, compila a interface e abre o navegador em http://127.0.0.1:4317.

**Linux/macOS, ou terminal no Windows:**

```bash
corepack enable        # ativa o pnpm (uma vez só)
pnpm install
pnpm start             # compila a interface e sobe o servidor
```

Abra http://127.0.0.1:4317, clique em **Conectar uma IA** e cole a chave. O VibeForge consulta o provedor e mostra os modelos que a sua chave pode usar: é só escolher um na lista. Cada IA conectada passa por um teste rápido, e o time (Rápido, Inteligente e Interface) é montado automaticamente no topo da mesma tela. Você pode trocar qualquer papel.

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
  core/        roteador, triagem, substituição de provedores e montagem do time
  db/          banco SQLite (libSQL + Drizzle), migrações
  providers/   modelos de IA (AI SDK) e cofre de chaves
```

## Agente local (Claude Code no seu computador)

Em **Conectar uma IA → Agente local**, o VibeForge usa o Claude Code que você já instalou e logou. Ele costuma virar o modelo **Inteligente** do time, enquanto uma IA gratuita cuida das mensagens simples.

Para funcionar: instale o Claude Code, rode `claude login` no terminal e clique em "Procurar de novo".

Como isso é feito, e o que não pode mudar:

- O programa é executado **como publicado pela Anthropic**, sem nenhuma modificação.
- Nenhum método de autenticação dele é removido, desabilitado ou restringido. O ambiente é repassado intacto, então ele escolhe sozinho entre o login da assinatura e uma chave de API, igual ao terminal.
- O VibeForge **nunca lê, guarda nem repassa** credenciais ou tokens. Quem faz login é você, pelo próprio programa.
- O uso é cobrado direto na conta em que você entrou.
- O VibeForge roda **uma execução por vez**, como uma pessoa usando no terminal. Os limites dos planos Pro, Max e Ultra pressupõem uso individual comum.

Se um dia este app for distribuído a outras pessoas, essas quatro primeiras regras continuam valendo, cada usuário precisa entrar com a própria conta, e é preciso aceitar os Termos Comerciais da Anthropic. O nome e o logo do Claude Code também não podem virar nome nem marca deste produto: dá para dizer em texto simples que ele executa o Claude Code, e é o que esta documentação faz.

## Segurança e privacidade

- O servidor só aceita conexões do próprio computador (127.0.0.1) e confere o cabeçalho `Host`, o que bloqueia ataques de DNS rebinding.
- Cada execução gera um token aleatório; toda chamada à API exige esse token.
- As chaves de API ficam no cofre do sistema (Gerenciador de Credenciais no Windows, Keychain no macOS) e nunca voltam para o navegador.
- O provedor "Claude (Anthropic)" usa chave de API, com confirmação explícita de cobrança. Isso é diferente do "Agente local", que executa o Claude Code da sua máquina e não envolve chave nenhuma.
- Conversas ficam em `~/.vibeforge/state.sqlite`, sem criptografia adicional. O conteúdo das mensagens é enviado ao provedor de IA escolhido.

## Licença

Todos os direitos reservados. Este código não é open source.
