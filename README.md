# VibeForge

Parceiro de projeto para vibe coders. Você conversa sobre a sua ideia; por trás, um modelo forte orienta modelos baratos que constroem o software, gastando a cota cara só onde ela faz diferença.

> **Estado atual: etapa 1.6.** Você conecta as suas IAs, o VibeForge testa cada uma e monta o time sozinho: um modelo **rápido** para o dia a dia, um **inteligente** para planejamento e código difícil e um **especialista em interface** (como o v0). Cada mensagem vai para quem faz melhor aquilo, economizando cota sem perder qualidade. O gerente, os executores e a memória do projeto chegam nas próximas etapas.

## Requisitos

- Node.js 22 ou mais novo
- Pelo menos uma IA, de um destes dois jeitos:
  - **Chave de API:** Google Gemini, Groq ou OpenRouter (contas gratuitas servem), ou Claude (Anthropic), OpenAI (GPT) e Vercel v0, cobrados por uso. Aqui a assinatura do ChatGPT Plus ou do Claude Pro não vale: são as chaves das plataformas de desenvolvedores.
  - **Pela assinatura que você já paga:** o Claude Code (Claude Pro/Max) ou o Codex (ChatGPT Plus/Pro) instalados no seu computador, usando o login que você já fez neles. Não precisa de chave e não gera cobrança nova: o uso entra no plano que você já tem.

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
pnpm verificar    # tipos + testes, numa linha só (bom como comando de verificação)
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

## Pela assinatura que você já paga (Claude Code e Codex)

Em **Conectar uma IA → Claude pela assinatura**, o VibeForge usa o Claude Code que você já instalou e logou. Ele costuma virar o **Inteligente** do time, o que orquestra os outros, enquanto uma IA gratuita cuida das mensagens simples.

Em **Conectar uma IA → GPT pela assinatura**, ele usa o Codex do mesmo jeito. Com o login do ChatGPT, o uso entra no seu plano Plus ou Pro, sem cobrança por requisição. O Codex roda sempre em modo **somente leitura** (`--sandbox read-only`): responde, mas não mexe nos seus arquivos.

Cada assinatura tem a sua fila: o Claude e o GPT podem trabalhar ao mesmo tempo, mas cada um faz uma coisa por vez. E as duas ficam fora do rodízio das mensagens simples: só socorrem o Rápido quando as gratuitas falham.

Para funcionar:

- **Claude:** instale o Claude Code, abra o terminal, rode `claude` e entre com a sua conta (dentro dele, `/login` troca de conta) e clique em "Procurar de novo".
- **GPT:** instale o Codex (`npm install -g @openai/codex`), rode `codex login`, escolha **Sign in with ChatGPT** e clique em "Procurar de novo". Não entre com chave de API: ela cobra por requisição.

Como isso é feito, e o que não pode mudar:

- Os programas são executados **como publicados pela Anthropic e pela OpenAI**, sem nenhuma modificação.
- Nenhum método de autenticação dele é removido, desabilitado ou restringido. O ambiente é repassado intacto, então ele escolhe sozinho entre o login da assinatura e uma chave de API, igual ao terminal.
- O VibeForge **nunca lê, guarda nem repassa** credenciais ou tokens. Quem faz login é você, pelo próprio programa.
- O uso é cobrado direto na conta em que você entrou.
- O VibeForge roda **uma execução por vez em cada programa**, como uma pessoa usando no terminal. Os limites dos planos pressupõem uso individual comum.

Se um dia este app for distribuído a outras pessoas, essas quatro primeiras regras continuam valendo, cada usuário precisa entrar com a própria conta, e é preciso aceitar os Termos Comerciais da Anthropic. O nome e o logo do Claude Code também não podem virar nome nem marca deste produto: dá para dizer em texto simples que ele executa o Claude Code, e é o que esta documentação faz.

## Projetos

O VibeForge é organizado por **projeto**. Na barra lateral, cada projeto mostra as suas sessões; abrir uma sessão já põe o projeto no contexto, sem trocar caminho em lugar nenhum. Cada projeto tem a sua memória, o seu mapa, a sua verificação, a sua conta de economia e o histórico do que a equipe entregou. Conversas que não são de nenhum projeto ficam em **Conversas soltas**, e uma sessão pode mudar de projeto pelo topo do chat.

**Novo projeto**, de quatro jeitos:

- **Pasta do PC:** navegue até a pasta. O VibeForge trabalha nela onde ela está. Se ainda não tiver git, **Criar o git aqui e usar** faz o `git init`, escreve um `.gitignore` conforme o projeto (protegendo `.env` e pastas de dependência) e faz o primeiro commit.
- **Arrastar pasta** (ou **Escolher a pasta**): o navegador não revela onde a pasta fica, então o VibeForge guarda uma **cópia** em `~/VibeForge`, com git e primeiro commit. A original não é tocada. Pastas de dependências (`node_modules`, `.venv`...) e arquivos acima de 50 MB ficam de fora; caminhos com `..`, `.git` ou link são recusados.
- **GitHub:** cole o endereço (ou só `usuario/projeto`). Só `https://` é aceito, sem senha ou token no link; repositório privado usa o login do git do seu computador. Vai para `~/VibeForge`.
- **Do zero:** pasta nova em `~/VibeForge`, com README, git e primeiro commit.

A pasta dos projetos criados pelo forge muda com a variável `VIBEFORGE_PROJECTS`. **Tirar projeto do VibeForge** só apaga o cadastro: a pasta e as branches ficam no seu computador, e as sessões viram conversas soltas.

## A equipe no projeto

- O Inteligente lê o projeto (só lê) antes de responder ou de dividir um trabalho, inclusive quando a conversa começa no Rápido e ele pede ajuda.
- Quando ele divide, cada executor recebe os arquivos de que precisa e devolve os arquivos completos que criou ou alterou. **As IAs nunca gravam direto:** o VibeForge confere cada caminho e grava ele mesmo.
- O Inteligente revisa, corrige o que for preciso e resolve os casos em que dois pedaços mexeram no mesmo arquivo.
- A equipe pode criar, alterar e **apagar** arquivos. Apagar só vale para arquivos (nunca pastas), e um link é apagado como link: o arquivo para onde ele aponta fica intacto.
- **Ponto de partida:** a equipe parte de como a sua pasta está agora. Se você tem mudanças sem commit, o VibeForge tira uma foto delas num índice temporário, sem mexer na sua pasta, no seu índice nem nas suas branches. Arquivos novos que parecem segredo (`.env`, chaves `.pem`, `id_rsa`...) ou com mais de 2 MB ficam de fora da foto.
- **Verificação antes da revisão** (desligada até você ligar, na tela do projeto): um comando seu, como `pnpm test`, roda na cópia do projeto, usando as dependências que você já instalou. Se falhar, uma IA da equipe tenta consertar até duas vezes, e o Claude só revisa depois. Se a revisão mexer nos arquivos, a verificação roda de novo. O VibeForge sugere o comando olhando o projeto, mas quem liga é você: a verificação executa no seu computador o código que as IAs escreveram.
- O resultado vira uma **branch nova** (`vibeforge/...`) numa cópia separada do projeto, e entra em **Entregas**, na tela do projeto. A equipe **nunca** altera a sua pasta nem a sua branch.

**A esteira, para o Claude gastar pouco e o código sair bom:**

- **Plano com contrato.** Ao dividir, o Claude escreve o esqueleto que prende os pedaços (tipos, nomes, assinaturas, onde cada coisa mora) e, para cada pedaço, o critério de pronto. Os executores recebem os dois: as decisões de desenho ficam com quem é bom nelas. Para lógica nova, um pedaço pode escrever os testes enquanto outro escreve o código.
- **Pedaço forte no executor forte.** Pedaço marcado como "forte" vai para a assinatura que não é o orquestrador (o GPT, quando o Claude orquestra), em vez de um modelo grátis.
- **Trocas em vez do arquivo inteiro.** Arquivo grande que já existe volta como "procure este trecho, troque por este", e quem aplica é o VibeForge. Arquivo novo ou pequeno vem inteiro.
- **Checagens sem IA, antes de qualquer IA olhar:** bloco de arquivo que não fechou (resposta cortada) é jogado fora; troca que não acha o trecho, ou que acha duas vezes, é recusada; arquivo que já existia e volta com menos da metade das linhas, sem o pedido mandar remover código, é recusado. Qualquer recusa faz outro executor refazer o pedaço.
- **Verificação automática segura.** Sem um comando seu, o VibeForge roda sozinho uma checagem que só confere tipos e não executa o projeto (por exemplo, um script `check` que é só `tsc --noEmit`, ou `go vet`). Um script com outro conteúdo não vale, mesmo com o nome "check". Dá para desligar na tela do projeto. Comandos que executam código, como testes, continuam sendo escolha sua.
- **Escada de conserto:** se a verificação falha, consertam até duas IAs grátis, depois a assinatura forte, e só então o Claude, com o erro e os arquivos na mão.
- **Revisão pelo diff.** O Claude revisa o que mudou de fato, com o recado de cada executor, em vez das respostas inteiras. Se um pedaço ficou ruim, ele pode devolver com a crítica, e a equipe refaz na mesma cópia (até 2 voltas).
- **Chamadas contadas.** Cada entrega diz quantas vezes o Claude foi chamado.

**Entregas**, na tela do projeto:

- **Ver mudanças:** os arquivos novos, alterados e apagados, com o trecho do diff de cada um.
- **Consertar:** o Claude lê o que a entrega muda (e o erro da verificação, e o que você escrever) e devolve trocas, que entram como mais um commit na mesma branch.
- **Aplicar no projeto:** um merge da entrega na sua branch atual, com um commit de merge. Só com a pasta limpa: se você tem arquivos alterados sem commit, o VibeForge recusa e diz quais, em vez de misturar. Em conflito, o merge é abortado inteiro e nada muda. Depois de aplicada, a branch da entrega é apagada.
- **Aplicar sozinho** (desligado até você ligar, por projeto): a entrega entra sozinha, mas só quando a verificação passou e nenhum arquivo foi recusado.
- **Desfazer:** um commit novo que inverte a aplicação. Nada do histórico é reescrito.
- **Descartar:** apaga a branch de uma entrega que você não quer.
- Entrega com arquivo recusado aparece como **incompleta**. Branches `vibeforge/...` de antes do histórico aparecem como "branch antiga", e uma entrega mesclada ou apagada pelo terminal muda de estado sozinha.

**Rastros** (modo de desenvolvimento, na barra lateral ou na tela do projeto): cada pedido fica gravado passo a passo em `~/.vibeforge/rastros` (os últimos 40), só no seu computador. Para cada um:

- **Diagnóstico** calculado sem IA: pedaços que falharam e por quê, recusas das checagens, verificação, voltas da revisão, arquivos que o Claude teve de reescrever, e quanto do texto foi para o Claude. Cada problema vem com o que mudar.
- **Números:** chamadas e texto enviado ao Claude e aos executores, arquivos que o Claude abriu, tempo.
- **Linha do tempo:** cada chamada a uma IA com o que entrou e o que saiu, cada recusa, cada junção de arquivos e cada verificação com a saída.
- **Baixar rastro** (o arquivo completo) e **Copiar resumo** (o essencial, para colar numa conversa).

`VIBEFORGE_RASTRO=0` desliga a gravação.

Proteções: nenhum caminho fora do projeto, nada dentro de `.git`, nenhum link simbólico seguido ao gravar, e os hooks do repositório não rodam nos commits do VibeForge (nem no merge de aplicar).

## Memória do projeto

Com um projeto escolhido, o VibeForge mantém a memória dele em `.vibeforge/memoria.md`, um arquivo que você lê e edita: **Básico** (stack, como rodar), **Padrões**, **Decisões** e **Andamento**.

- **Quem recebe:** o Inteligente recebe o Básico, os Padrões e só as decisões que têm a ver com o pedido (até 6 mil caracteres). Cada executor recebe as decisões ligadas aos arquivos do pedaço dele (até 3 mil). O Rápido não recebe nada: o "oi" continua na hora.
- **Como entra:** a memória vai como informação, não como ordem. Se ela contradisser o código, o código vale.
- **Como é atualizada:** depois de cada entrega da equipe, uma IA grátis propõe o que mudar a partir dos fatos (arquivos mudados, verificação, revisão), e o VibeForge aplica com regras fixas. A atualização automática nunca tira o que você escreveu nem o que é `[fixo]`, e nunca guarda segredo. A memória vai num commit à parte na mesma branch da entrega, e você vê em "Ver mudanças" antes de aplicar.
- **Você manda:** "lembra que a gente usa pnpm" vira anotação fixa e já vale na próxima resposta; "esquece..." tira uma anotação (se o pedido bater com mais de uma, o VibeForge pergunta qual). Os dois respondem na hora, sem chamar IA nenhuma. Vão para o arquivo na próxima entrega, ou agora, com "Salvar memória agora" na tela do projeto (vira uma entrega de memória, para aplicar).
- **Anotação velha:** cada decisão automática guarda os arquivos e o commit. Se esses arquivos mudaram muito desde então, ela vai marcada como "pode estar desatualizada".
- **Mapa do projeto:** o Inteligente recebe, junto com a memória, um mapa das pastas: o que mora em cada uma e as funções e classes que ela oferece. As funções são lidas do código na hora, sem IA (TypeScript, JavaScript, Python, Go, Rust, Java, Kotlin, C#, C, C++, Lua, PHP e Ruby), respeitando o `.gitignore`. A frase de cada pasta é escrita por uma IA grátis e fica na parte "Mapa" da memória, onde você corrige à mão; uma frase que já existe nunca é trocada. As pastas do pedido vêm primeiro, até 3.500 caracteres. Pastas novas ganham frase a cada entrega; o botão "Montar mapa", na tela do projeto, descreve as que faltam de uma vez.
- **Fora do VibeForge:** um trecho marcado no `CLAUDE.md` e no `AGENTS.md` aponta para a memória, para o Claude Code e o Codex acharem ela sozinhos. O resto desses arquivos não é tocado.
- **Está economizando?** A tela do projeto mostra, para as respostas do Inteligente naquele projeto nos últimos 30 dias, com e sem memória: arquivos lidos por resposta, tamanho das instruções da equipe, respostas refeitas e quanto de memória foi junto.

## Anexar imagens e arquivos

Clique no clipe ao lado do campo de mensagem, ou arraste os arquivos para a caixa. Até 6 por mensagem.

- **Imagens** (PNG, JPEG, GIF, WebP, até 10 MB) vão para o **Inteligente**, mesmo numa mensagem curta, porque o Rápido costuma não enxergar. O Gemini e as outras IAs com visão recebem a imagem direto; o Claude pela assinatura a abre com a ferramenta de leitura (`--add-dir` só na pasta dos anexos, com escrever e executar bloqueados); o GPT pela assinatura a recebe com `--image`.
- **Arquivos de texto** (código, log, markdown, CSV..., até 200 KB) vão dentro da mensagem, para qualquer IA.
- O tipo é decidido pelo **conteúdo**, não pelo nome: um `.png` que não é imagem não vira imagem, e arquivo binário é recusado.
- Os anexos ficam em `~/.vibeforge/anexos`, nunca dentro do seu projeto. Anexo que subiu mas não foi enviado é apagado no dia seguinte.

## Segurança e privacidade

- O servidor só aceita conexões do próprio computador (127.0.0.1) e confere o cabeçalho `Host`, o que bloqueia ataques de DNS rebinding.
- Cada execução gera um token aleatório; toda chamada à API exige esse token.
- As chaves de API ficam no cofre do sistema (Gerenciador de Credenciais no Windows, Keychain no macOS) e nunca voltam para o navegador.
- Os provedores "Claude (Anthropic)" e "OpenAI (GPT)" usam chave de API, com confirmação explícita de cobrança por requisição. Isso é diferente de "Claude pela assinatura" e "GPT pela assinatura", que executam os programas da sua máquina e não envolvem chave nenhuma.
- Conversas ficam em `~/.vibeforge/state.sqlite`, sem criptografia adicional. O conteúdo das mensagens é enviado ao provedor de IA escolhido.

## Licença

Todos os direitos reservados. Este código não é open source.
