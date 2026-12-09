# Registro de mudanças

## 0.19.0 — Rastros: ver o fluxo inteiro e onde a equipe errou

- **Rastro de cada pedido** (e de cada Consertar): rota, cada chamada às IAs com o que entrou e o que saiu, o que cada executor devolveu, recusas das checagens, junção de arquivos, verificações com a saída, e o fim. Fica em `~/.vibeforge/rastros`, os últimos 40.
- **Diagnóstico automático, sem IA:** aponta pedaço que falhou e o motivo, recusas, conflitos, verificação que falhou, voltas da revisão, arquivos reescritos pelo Claude, Claude chamado demais ou explorando o projeto, e o que mudar em cada caso.
- **Tela Rastros**, na barra lateral e em cada projeto, com Baixar rastro e Copiar resumo.

## 0.18.0 — A esteira: o Claude opera a equipe gastando menos

- **Correção:** resposta de executor cortada no meio virava arquivo pela metade (foi o `App.tsx` do MnemoWorld). Agora bloco que não fecha é jogado fora e outro executor refaz o pedaço.
- **Trocas em vez do arquivo inteiro** em arquivo grande que já existe ("procure este trecho, troque por este"), aplicadas pelo VibeForge. Trocas de pedaços diferentes no mesmo arquivo somam.
- **Checagens sem IA** antes de qualquer revisão: bloco cortado, troca que não acha o trecho (ou acha duas vezes), arquivo que encolhe pela metade sem o pedido mandar remover. Recusa faz outro executor refazer.
- **Plano com contrato e critério de pronto**, enviados a todos os executores. Pedaço forte vai para a assinatura forte.
- **Escada de conserto:** grátis, grátis, assinatura forte, e só então o Claude.
- **Revisão pelo diff**, não pelas respostas inteiras, com até 2 voltas de "refaz este pedaço" para a equipe.
- **Consertar** em cada entrega: o Claude devolve trocas, que entram como mais um commit.
- **Verificação automática segura** (só tipos, sem executar o projeto) quando não há comando escolhido.
- **Aplicar sozinho**, por projeto, só com a verificação passando e nada recusado.
- **Entrega incompleta** marcada, e quantas chamadas do Claude cada entrega usou.

## 0.17.0 — Projetos

- **O VibeForge agora é organizado por projeto.** Cada um tem as suas sessões, a sua memória, o seu mapa, a sua verificação, a sua conta de economia e o histórico do que a equipe entregou. A sessão leva o projeto junto: abriu, o Claude já trabalha nele.
- **Barra lateral por projeto**, com as sessões de cada um e quantas entregas esperam você. Conversa que não é de projeto fica em "Conversas soltas", e dá para mudar uma sessão de projeto pelo topo do chat.
- **Tela do projeto:** pasta e branch, Abrir pasta, Nova sessão, Entregas, Sessões, Memória e Verificação.
- **Novo projeto de quatro jeitos:** pasta do PC (onde ela está), pasta arrastada (vira uma cópia com git em `~/VibeForge`), GitHub (só https, sem token no link) e do zero.
- **Entregas com Ver mudanças, Aplicar, Desfazer e Descartar.** Aplicar é um merge na sua branch, só com a pasta limpa e abortado inteiro em conflito; desfazer é um commit que inverte; descartar apaga a branch. Branches antigas do forge entram no histórico, e o que foi mesclado pelo terminal é reconhecido.
- **O projeto ativo de antes vira um projeto**, e as conversas que existiam entram nele.
- O mapa lê também **C, C++ e Lua**.
- Configurações ficam só com as IAs.

## 0.16.3 — `pnpm verificar`

- Um comando só para tipos e testes, que também serve de comando de verificação do próprio VibeForge.
- Correção de tipagem nas métricas da resposta.

## 0.16.2 — Quando o Rápido pede ajuda, o Inteligente entra com o projeto

- **Correção:** na triagem, o Inteligente entrava sem a pasta do projeto, sem memória e sem mapa, e respondia que estava na pasta do próprio VibeForge e não conseguia abrir arquivos. Agora o contexto é carregado na hora da escalada.
- A equipe também volta a ser oferecida nessas respostas: antes, uma conversa que começava no Rápido nunca dividia o trabalho.
- O carregamento continua sob demanda: quem responde no Rápido não paga a leitura do projeto.

## 0.16.1 — O mapa não para na primeira IA que falha

- **Se o Gemini falha, o Groq escreve**, e vice-versa: cada lote de pastas é oferecido às IAs grátis em ordem, até uma responder.
- **Lotes de 10 pastas**, em vez de todas de uma vez: a resposta cabe no modelo e uma falha derruba só um lote.
- **O motivo aparece na tela** (cota, rede, resposta fora do formato), em vez de só "não conseguiu descrever as pastas agora".
- Sem nenhuma frase escrita, não nasce branch de memória para você mesclar à toa.

## 0.16.0 — Imagens e arquivos no chat

- **Clipe e arrastar:** anexe até 6 imagens ou arquivos de texto por mensagem, com miniatura antes de enviar e na conversa.
- **Imagem vai para o Inteligente:** o Gemini recebe a imagem direto; o Claude pela assinatura a abre com a ferramenta de leitura; o GPT pela assinatura a recebe com `--image`. Nunca `--add-dir` no Codex, que ali daria permissão de escrita.
- **Arquivo de texto vai dentro da mensagem**, para qualquer IA.
- **O tipo vem do conteúdo**, não do nome. Binário é recusado.
- As miniaturas são buscadas com o token e mostradas como `blob:`: o token nunca vai na URL.
- No celular, os botões do topo mostram só o ícone.

## 0.15.0 — Escolher a pasta navegando, e criar o git nela

- **Procurar…** em Configurações → Projeto: navegue pelo computador e escolha a pasta, sem digitar caminho. As que já são repositório aparecem marcadas.
- **Criar o git aqui e usar:** pasta comum vira repositório, com `.gitignore` conforme o projeto e o primeiro commit, e já fica como projeto ativo.
- Se o primeiro commit pegaria mais de 5 mil arquivos, o VibeForge não commita e explica o que ajustar: quase sempre é pasta de dependência entrando junto.

## 0.14.0 — Cada IA sabe o seu papel, e o time aparece ao vivo

- **Papéis no prompt:** o Inteligente sabe que planeja, decide e revisa, quem é o Rápido e quem executa pedaços; o Rápido sabe que o complexo vai para o Inteligente. Com os nomes de verdade do seu time.
- **Botão "Equipe" no topo:** mostra o rodízio do Rápido e quem é a próxima da vez, o Inteligente, e quem está trabalhando agora, em que papel, em qual pedaço e há quanto tempo.

## 0.13.0 — Mapa do projeto

- **O Inteligente recebe um mapa das pastas:** o que mora em cada uma e as funções e classes que ela oferece. Assim ele sabe onde procurar e abre só os arquivos da tarefa, em vez de explorar o projeto a cada conversa.
- **As funções são lidas do código, sem IA**, em dez linguagens, sempre atualizadas e sem custo. A leitura é reaproveitada enquanto a pasta não muda.
- **Uma frase por pasta**, escrita por uma IA grátis, guardada na parte "Mapa" da memória. A sua correção nunca é trocada, e o mapa não empurra as outras anotações para fora do teto da memória.
- **Pastas novas ganham frase a cada entrega;** "Montar mapa" descreve as que faltam de uma vez, numa branch só da memória.
- As pastas do pedido vêm primeiro, até 3.500 caracteres por mensagem. O Rápido não recebe o mapa.
- 339 testes automatizados.

## 0.12.0 — Memória do projeto

- **`.vibeforge/memoria.md`**, em quatro partes: Básico, Padrões, Decisões e Andamento. Você lê e edita; o que você escreve vence.
- **Cada IA recebe só o que interessa:** o Inteligente, as decisões ligadas ao pedido (até 6 mil caracteres); cada executor, as ligadas aos arquivos do pedaço (até 3 mil); o Rápido, nada.
- **Atualizada com fatos depois de cada entrega**, por uma IA grátis, num commit à parte na mesma branch. Ela nunca tira o que você escreveu nem o que é fixo, e nunca guarda segredo.
- **"Lembra que..." e "esquece..."** no chat: respondidos na hora, sem IA, e já valem na próxima resposta. "Esquece" ambíguo pergunta qual, em vez de apagar a errada.
- **Anotação possivelmente velha** quando os arquivos dela mudaram muito desde o commit em que foi escrita.
- **Salvar memória agora**, numa branch só dela, sem esperar uma entrega.
- **Trecho marcado no `CLAUDE.md` e no `AGENTS.md`**, para o Claude Code e o Codex acharem a memória fora do VibeForge.
- **Medidas:** arquivos lidos por resposta, tamanho das instruções da equipe, respostas refeitas e memória por mensagem, com e sem memória, em Configurações → Projeto.
- 316 testes automatizados.

## 0.11.0 — A equipe confere o próprio trabalho

- **Verificação antes da revisão.** Ligue um comando seu (o VibeForge sugere um, como `pnpm run typecheck && pnpm test`) e ele roda na cópia do projeto depois que a equipe escreve. Se falhar, uma IA grátis da equipe conserta até duas vezes, e o Claude só gasta cota revisando depois. Se a revisão mexer nos arquivos, a verificação roda de novo, para a entrega dizer a verdade.
- **As mudanças sem commit entram como ponto de partida.** Uma foto num índice temporário: a sua pasta, o seu índice e as suas branches ficam como estavam. Arquivos novos que parecem segredo, ou grandes demais, ficam de fora.
- **A equipe pode apagar arquivos**, com as mesmas conferências de caminho. A entrega mostra o que foi apagado.
- A verificação usa as dependências já instaladas no projeto (node_modules, .venv), sem instalar nada de novo, e é encerrada junto com os processos filhos se passar de 5 minutos.
- 271 testes automatizados.

## 0.10.0 — A equipe escreve no seu projeto

- **Projeto:** escolha a pasta de um repositório git em Configurações. Sem pasta, tudo continua como antes.
- **O Inteligente lê o projeto** antes de responder ou dividir um trabalho. Só ler: escrever e executar continuam bloqueados.
- **Os executores escrevem arquivos de verdade.** Cada um recebe os arquivos de que precisa e devolve os arquivos completos. Quem grava é o VibeForge, depois de conferir cada caminho.
- **Executor que devia escrever e não escreveu nada** passa o pedaço para outra IA.
- **A revisão corrige e resolve conflitos:** quando dois pedaços mexem no mesmo arquivo, o orquestrador escreve a versão final.
- **Entrega numa branch nova**, a partir do último commit, numa cópia separada do projeto. A sua pasta e a sua branch atual nunca são tocadas. A resposta diz a branch, os arquivos e como conferir e trazer.
- Nada fora do projeto, nada dentro de `.git`, nenhum link simbólico seguido, e os hooks do repositório não rodam.
- 242 testes automatizados, vários deles com repositórios git de verdade.

## 0.9.0 — A equipe trabalha junta

- **O Inteligente agora pode dividir o trabalho.** Quando o pedido tem partes independentes, ele escreve um plano com os pedaços, e a equipe (Groq, Gemini, GPT pela assinatura) executa ao mesmo tempo. Depois ele revisa, corrige e entrega uma resposta só.
- **Quem decide se vale dividir é o orquestrador**, não uma regra fixa. Pergunta, explicação ou decisão continuam com resposta direta, em streaming, como antes. O plano nunca aparece na tela.
- **Cada pedaço vai no modelo certo pelo peso:** leve, médio ou forte. Os pesados saem primeiro, com a executora mais forte.
- **Pedaço que falha passa para outra IA.** Se ninguém conseguir, o orquestrador faz ele mesmo na revisão.
- **Nada cobrado por requisição entra na equipe.** E, no empate, o time automático prefere a assinatura a uma API paga como Inteligente.
- **Você acompanha na tela:** cada pedaço, quem está fazendo, em qual modelo, e o que já ficou pronto.
- 208 testes automatizados.

## 0.8.0 — O seu GPT Pro entra pela assinatura

- **Nova IA: "GPT pela assinatura".** Executa o Codex instalado no seu computador, com o login do ChatGPT que você já fez. O uso entra no seu plano Plus ou Pro, sem cobrança por requisição, e o VibeForge nunca vê o seu login.
- **Somente leitura.** O Codex roda com `--sandbox read-only`: responde, mas não mexe nos seus arquivos.
- **Uma fila por assinatura.** O Claude e o GPT podem trabalhar ao mesmo tempo; cada um faz uma coisa por vez.
- **As assinaturas ficam fora do rodízio do "oi".** Só socorrem o Rápido quando as gratuitas falham, e nessa ordem: primeiro o GPT, por último o Claude, que é quem orquestra.
- **Com as duas conectadas, o Claude é o Inteligente:** no empate de força, fica quem sabe planejar.
- O "Agente local" agora se chama "Claude pela assinatura", para ficar claro de onde vem o uso.
- 184 testes automatizados.

## 0.7.0 — Vários modelos por IA e trabalho em paralelo

- **Cada IA pode ter vários modelos.** O orquestrador escolhe o mais barato que dá conta da tarefa: o rápido para o que é simples, o forte só quando precisa.
- **Despachante paralelo:** reparte pedaços independentes entre as IAs, três ao mesmo tempo por padrão (ajustável de 1 a 4). Um pedaço que falha é tentado em outra IA.
- **As mensagens simples alternam entre as IAs gratuitas**, somando os limites por minuto de cada uma.
- **O Groq virou o Rápido** quando está conectado, e quem fica sem papel aparece como reserva.

## 0.6.1 — Encontra o Claude Code mesmo fora do PATH

- O instalador do Claude Code no Windows nem sempre coloca a própria pasta no PATH, e aí o VibeForge dizia que o programa não estava instalado. Agora ele também procura nos lugares padrão de instalação (`~/.local/bin` e equivalentes).
- A mensagem de "não encontrado" agora lembra de reabrir o VibeForge quando a instalação acabou de ser feita.
- 139 testes automatizados.

## 0.6.0 — O Rápido agora responde na hora

- **O nível Rápido pede ao provedor para não raciocinar.** Era a causa da demora: modelos como o Gemini 3.x pensam alguns segundos antes da primeira palavra. Agora o Rápido desliga isso (Gemini Flash e Lite, GPT mini e nano). Se o modelo não aceitar, ele responde mesmo assim, sem erro.
- **Menos entrada no Rápido:** só as últimas 8 mensagens da conversa, em vez de 40, e uma instrução de sistema curta. Menos texto para ler é resposta mais cedo.
- O nível Inteligente continua pensando à vontade: a demora fica onde ela vale a pena.
- **A lista de modelos marca quais "respondem na hora"**, e é esse o escolhido por padrão ao conectar uma IA.
- 138 testes automatizados.

## 0.5.4 — Falha do provedor não encerra mais a conversa

- **Tenta de novo sozinho.** Quando o provedor falha por algo passageiro (sobrecarga, limite momentâneo, rede) e não há outra IA para assumir, o VibeForge insiste no mesmo provedor até duas vezes, com pausa entre elas, mostrando o que está fazendo. Chave errada não gera insistência, porque insistir não resolveria.
- **Botão "Tentar de novo"** no aviso de erro: responde à última pergunta sem você digitar de novo e sem duplicar a mensagem na conversa.
- 132 testes automatizados.

## 0.5.3 — A conversa não trava mais em silêncio

- **Correção principal:** modelos que raciocinam antes de escrever (como o Gemini 3.x) deixavam a tela parada em "martelando a resposta" sem nunca mostrar nada. O VibeForge só olhava o texto e ignorava a fase de raciocínio. Agora ele avisa: "O Malho está pensando antes de responder...".
- **Limite de tempo na conversa.** Antes, um provedor que parasse no meio deixava a resposta pendurada para sempre. Agora, 60 segundos sem nenhum sinal, ou 150 segundos pensando sem escrever, encerram com uma mensagem clara e passam a vez para outra IA.
- As duas situações têm mensagens próprias: "o provedor parou de responder no meio do caminho" e "o modelo passou muito tempo pensando e não escreveu nada. Tente um modelo mais leve".
- 128 testes automatizados.

## 0.5.2 — O teste rápido não desconecta mais uma IA que funciona

- **Correção principal:** uma demora no teste rápido tirava a IA do time inteiro. Agora só falha definitiva (chave ou modelo errados) desconecta; lentidão vira um aviso, e a IA continua sendo usada.
- O teste rápido dava só 16 tokens de resposta, o que não cabe o raciocínio dos modelos que pensam antes de responder (como o Gemini 3.x). Subiu para 512, e o limite de tempo foi de 20 s para 60 s.
- Uma resposta vazia deixou de contar como erro: o que o teste verifica é se a chave e o modelo respondem.
- "Resposta interrompida" aparecia quando na verdade era demora. Agora as duas situações têm mensagens diferentes.
- Na tela, a falha passageira é amarela e explica que a IA segue no time; vermelho só para o que realmente não dá para usar.
- Um POST sem corpo deixou de devolver "Requisição inválida".
- 124 testes automatizados.

## 0.5.1 — Escolher o modelo numa lista, em vez de adivinhar o nome

- **Lista de modelos de cada IA.** O VibeForge pergunta ao próprio provedor quais modelos a sua chave pode usar e mostra tudo num menu. Acabou a necessidade de procurar o ID exato no site de cada um.
- Funciona com Gemini, Groq, OpenRouter, Claude, OpenAI (GPT) e o agente local. No Vercel v0, que não publica um endereço de listagem, o app usa os IDs da documentação oficial.
- Modelos que não servem para conversa (áudio, imagem, embeddings) ficam de fora, e os gratuitos aparecem primeiro.
- Se o modelo salvo não existir na sua conta, o app avisa na hora: "não está na sua conta". Ainda dá para digitar à mão quando quiser.
- **Correção:** o erro do provedor vinha embrulhado pelo SDK, então o app não enxergava o código HTTP e mostrava sempre a mesma mensagem genérica. Agora a cadeia do erro é percorrida e o aviso é específico: chave recusada, modelo não reconhecido, sem crédito, limite de uso ou falta de internet.
- 118 testes automatizados.

## 0.5.0 — Agente local: o Claude Code da sua máquina

- **Novo tipo de IA: agente local.** O VibeForge executa o Claude Code já instalado no computador, com o login que o usuário fez nele. Sem chave de API e sem cobrança nova: o uso entra na assinatura dele.
- Detecção automática do programa (busca no PATH, lê a versão), com instruções na tela quando não está instalado ou não está logado.
- Entra no time como **Inteligente**, nunca como Rápido: é um agente deliberado, e o teste rápido dele só mede a detecção, não a velocidade de resposta.
- Mensagens de erro em português para os casos comuns: não instalado, login expirado e limite de uso da assinatura. Limite de uso aciona a troca automática para outra IA, como já acontecia com as de API.
- Uma execução por vez, para manter o uso individual e comum da assinatura.
- O VibeForge executa o binário sem modificar, não remove nenhum método de autenticação dele e nunca lê, guarda ou repassa credenciais.
- 98 testes automatizados.

## 0.4.0 — Interface da forja

- **Malho, o ferreiro:** mascote original em SVG. Aparece na bigorna na tela inicial, é o avatar das respostas e **martela com faíscas** enquanto a IA responde (sem animação para quem prefere movimento reduzido).
- **Identidade de forja:** paleta carvão, ferro, aço e brasa; fonte Bricolage Grotesque nos títulos; logo de bigorna; botão de enviar com martelo.
- **Painel "Na bigorna":** aparece sozinho em telas largas quando a conversa engrena e pode ser fechado (vira gaveta no celular). Mostra o que está acontecendo agora, quem trabalhou na conversa, quanto saiu de IAs gratuitas e o último plano proposto, como lista de etapas. Usa só dados que já existem, sem gastar cota.
- Limpeza visual: sem palavra destacada no título, sem rótulos em caixa alta, etiquetas sem pontinhos separadores.

## 0.3.0 — Etapa 1.6: time montado automaticamente

- Novos provedores por chave de API: **OpenAI (GPT)** e **Vercel v0**, ambos marcados como pagos e ativados só com confirmação de cobrança.
- **Avaliação das IAs em três camadas:** perfis conhecidos por família de modelo (força, velocidade, especialidades), **teste rápido** automático ao conectar (poucos tokens, mede o tempo de resposta) e **histórico real** de uso (respostas, falhas, escaladas, respostas refeitas e tempo até o primeiro trecho).
- **Montagem automática do time:** inteligente = o mais forte (descontando histórico ruim), rápido = o mais veloz entre os gratuitos, **especialista em interface** = um modelo como o v0. Modelos que falham no teste ficam de fora. O time se ajusta sozinho com o uso e explica cada escolha.
- **Delegação por especialidade:** pedidos de construir telas e componentes vão para o especialista em interface; sem ele, para o inteligente. Perguntas simples sobre CSS não gastam o especialista pago.
- Escolha manual de qualquer papel continua possível, e o botão "Montar automaticamente" devolve a escolha ao VibeForge.
- 76 testes automatizados.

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
