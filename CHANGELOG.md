# Registro de mudanças

## 0.2.0 — Etapa 1.5: conversa com dois cérebros

- Dois níveis de IA configurados uma vez: **Rápido** (barato e veloz) e **Inteligente** (o mais forte). IAs gratuitas viram o rápido e pagas viram o inteligente automaticamente.
- Roteamento automático em três camadas: regras instantâneas (saudação vai para o rápido; código, erros, planejamento e pedidos de implementação vão direto para o inteligente), triagem em que o rápido pode pedir ajuda ao inteligente sem mostrar resposta ruim, e contexto (assunto complexo continua no inteligente por 20 minutos).
- Substituição automática: se um provedor recusar por cota ou cair, o próximo responde, com aviso. Quem estourou a cota é pulado nas mensagens seguintes.
- Regra de custo: um provedor pago nunca entra como substituto sem ter sido escolhido como inteligente.
- Etiqueta em cada resposta (nível, provedor e motivo), botão **Refazer com o inteligente** e botão **Copiar**.
- Seletor **Auto / Rápido / Inteligente** no campo de mensagem.
- Título da conversa ignora saudações e usa a primeira mensagem com conteúdo.
- Novo pacote `packages/core` com o roteador. 56 testes automatizados.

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
