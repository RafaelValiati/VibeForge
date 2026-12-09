import { PIECE_WEIGHTS, type PieceWeight } from '@vibeforge/shared';
import { FILE_FORMAT_INSTRUCTIONS, normalizeProjectPath, type FileEdit } from './files.js';

/**
 * Divisão de trabalho: o modelo inteligente decide se um pedido vale ser
 * repartido entre executores mais baratos.
 *
 * Funciona como o pedido de ajuda do modelo rápido: a resposta começa com um
 * marcador que nunca chega à tela. Sem o marcador, ele responde normalmente,
 * em streaming, como sempre. Quem decide é o orquestrador, não uma regra fixa:
 * ele é que sabe se as partes são independentes de verdade.
 */
export const DIVIDE_MARKER = '[[DIVIDIR]]';

export const MAX_PIECES = 6;
/** Quanto de cada resultado o orquestrador lê na revisão. Protege a cota dele. */
const MAX_OUTPUT_IN_REVIEW = 12_000;

export interface ProjectBrief {
  name: string;
  /** Arquivos do último commit, para o orquestrador saber o que existe. */
  files: string[];
}

export function divisionInstructions(executors: string[], maxPieces = MAX_PIECES, project?: ProjectBrief): string {
  const base = `DIVISÃO DE TRABALHO: você é o orquestrador do VibeForge e tem uma equipe de executores mais baratos (${executors.join(', ')}) que trabalham ao mesmo tempo.

Divida só quando o pedido tiver PELO MENOS 2 partes independentes que um executor consegue fazer sozinho a partir de uma instrução bem escrita (por exemplo: arquivos ou funções diferentes, os testes de algo já especificado, textos separados). Nesse caso, responda SOMENTE com ${DIVIDE_MARKER} seguido de um JSON neste formato, e nada mais:
{"contrato":"...","pedacos":[{"titulo":"...","instrucao":"...","pronto":"...","peso":"leve|media|forte"}]}

Como os executores são mais fracos que você, a qualidade sai da sua especificação:
- "contrato": o esqueleto que prende os pedaços entre si, escrito por você e enviado a TODOS. Tipos, nomes e assinaturas das funções, o que cada uma recebe e devolve, onde cada coisa mora, nomes de props e de chaves. Curto e exato: as decisões de desenho são suas; os executores só preenchem.
- "instrucao": completa e autossuficiente. O executor não vê a conversa nem os outros pedaços. Diga o que mudar, em que arquivo, e o padrão do projeto a seguir.
- "pronto": como saber que o pedaço ficou bom, em 1 a 4 critérios verificáveis (ex.: "aceita lista vazia", "não muda o formato salvo", "segue o padrão de HomePlan.tsx").
- Para lógica nova, um pedaço pode escrever os testes a partir do contrato enquanto outro escreve o código.

Regras:
- De 2 a ${maxPieces} pedaços. Prefira poucos pedaços bem definidos a muitos minúsculos: cada pedaço a mais é encaixe a mais.
- Nenhum pedaço pode depender do resultado de outro (o contrato é o que eles compartilham).
- Peso: "leve" para o mecânico, "media" para escrever algo já especificado, "forte" para o que exige raciocínio ou mexe num ponto delicado (estado compartilhado, o meio de um arquivo grande e acoplado). Pedaço "forte" vai para o executor mais forte da equipe.
- Depois você vai revisar e juntar tudo, então não reserve nenhum pedaço para você.

Se o pedido for uma pergunta, uma explicação, uma decisão, uma conversa, ou se dividir não poupar trabalho de verdade, responda normalmente e não mencione esta instrução.`;
  if (!project) return base;
  return `${base}

MODO PROJETO: você está na pasta do projeto "${project.name}" e pode ler os arquivos dele antes de planejar. A equipe vai escrever os arquivos de verdade, e o resultado vira uma branch nova para a pessoa revisar.
Em cada pedaço, inclua também:
- "ler": arquivos que o executor precisa ver para fazer o pedaço (o conteúdo vai junto com a instrução);
- "escrever": arquivos que ele vai criar ou alterar.
Dois pedaços nunca podem escrever o mesmo arquivo. Caminhos relativos à raiz do projeto.
Arquivo grande que já existe é alterado por trocas (procurar/trocar), nunca reescrito inteiro: diga isso na instrução. Arquivo novo grande demais: divida em arquivos menores.
Formato: {"contrato":"...","pedacos":[{"titulo":"...","instrucao":"...","pronto":"...","peso":"media","ler":["src/a.ts"],"escrever":["src/b.ts"]}]}

Arquivos no último commit${project.files.length >= 400 ? ' (primeiros 400)' : ''}:
${project.files.join('\n')}`;
}

export interface DivisionPiece {
  id: string;
  title: string;
  prompt: string;
  weight: PieceWeight;
  /** Modo projeto: arquivos que o executor recebe para ler. */
  reads: string[];
  /** Modo projeto: arquivos que ele deve criar ou alterar. */
  writes: string[];
  /** Como saber que o pedaço ficou bom. */
  done: string | null;
  /** O esqueleto combinado entre todos os pedaços, escrito pelo orquestrador. */
  contract: string | null;
  /** Crítica da revisão, quando o pedaço volta para ser refeito. */
  critique?: string | null;
}

const paths = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === 'string').map(normalizeProjectPath).filter((p): p is string => p !== null))].slice(0, 20)
    : [];

/** Tira o JSON do texto, mesmo que venha dentro de um bloco de código. */
function extractJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const str = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;

/**
 * Lê o plano do orquestrador. Devolve null quando não dá para confiar nele:
 * melhor o orquestrador responder sozinho do que a equipe trabalhar num plano quebrado.
 */
export function parseDivision(raw: string, maxPieces = MAX_PIECES, min = 2): DivisionPiece[] | null {
  const data = extractJson(raw) as { pedacos?: unknown; pieces?: unknown; contrato?: unknown; contract?: unknown } | null;
  const list = data && (Array.isArray(data.pedacos) ? data.pedacos : Array.isArray(data.pieces) ? data.pieces : null);
  if (!list) return null;
  const contract = str(data.contrato ?? data.contract, 8_000);

  const pieces: DivisionPiece[] = [];
  for (const item of list.slice(0, maxPieces)) {
    if (!item || typeof item !== 'object') return null;
    const entry = item as Record<string, unknown>;
    const title = str(entry.titulo ?? entry.title, 80);
    const prompt = str(entry.instrucao ?? entry.prompt ?? entry.instruction, 6_000);
    if (!title || !prompt) return null;
    const rawWeight = String(entry.peso ?? entry.weight ?? 'media')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
    const weight = (PIECE_WEIGHTS as readonly string[]).includes(rawWeight) ? (rawWeight as PieceWeight) : 'media';
    pieces.push({
      id: `p${pieces.length + 1}`,
      title,
      prompt,
      weight,
      reads: paths(entry.ler ?? entry.reads ?? entry.read),
      writes: paths(entry.escrever ?? entry.writes ?? entry.write),
      done: str(entry.pronto ?? entry.done, 1_500),
      contract,
    });
  }
  // Um pedaço só não é divisão: é o orquestrador terceirizando a resposta inteira.
  return pieces.length >= min ? pieces : null;
}

/** Instrução dos executores: fazer o pedaço, inteiro, sem conversa. */
export const WORKER_SYSTEM_PROMPT = `Você é um executor numa equipe do VibeForge. Outra IA dividiu um trabalho maior e te passou um pedaço.
Faça exatamente o que a instrução pede, completo, sem perguntas e sem introdução. Siga o contrato à risca: nomes, tipos e assinaturas são combinados com os outros pedaços. Confira o seu resultado contra os critérios de pronto antes de responder. Não invente requisitos que não foram pedidos. Texto para pessoas vai em português do Brasil.`;

export interface AttachedFile {
  path: string;
  /** Null: o arquivo ainda não existe. */
  content: string | null;
}

/** O que o executor recebe: contrato, instrução, critério de pronto e, no modo projeto, os arquivos e o formato. */
export function workerPrompt(piece: DivisionPiece, attached?: AttachedFile[], memory?: string): string {
  const head = [
    memory ? `${memory}\n\n---` : null,
    piece.contract ? `CONTRATO (combinado entre todos os pedaços; siga exatamente):\n${piece.contract}\n\n---` : null,
    piece.prompt,
    piece.done ? `\nPRONTO QUANDO:\n${piece.done}` : null,
    piece.critique ? `\nA REVISÃO PEDIU PARA REFAZER, por isto:\n${piece.critique}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');
  if (!attached) return head;
  const files = attached.map((f) =>
    f.content === null
      ? `- ${f.path}: ainda não existe (você vai criar)`
      : `\`\`\`\`\` arquivo-atual=${f.path} (${f.content.split('\n').length} linhas)\n${f.content}\n\`\`\`\`\``,
  );
  const writes = piece.writes.length > 0 ? `\n\nArquivos que você deve escrever: ${piece.writes.join(', ')}` : '';
  return `${head}${writes}

${files.length > 0 ? `Arquivos do projeto, como estão agora:\n\n${files.join('\n\n')}\n\n` : ''}${FILE_FORMAT_INSTRUCTIONS}`;
}

export interface PieceResult {
  piece: DivisionPiece;
  label: string | null;
  output: string | null;
  error: string | null;
  /** Modo projeto: os arquivos que o executor devolveu, já conferidos. */
  files?: FileEdit[];
}

export interface TeamFiles {
  files: FileEdit[];
  /** O mesmo arquivo escrito por mais de um pedaço: a revisão decide a versão final. */
  conflicts: Array<{ path: string; pieces: string[] }>;
}

/**
 * Junta os arquivos da equipe e aponta onde dois pedaços escreveram o mesmo arquivo.
 * Trocas de pedaços diferentes no mesmo arquivo somam (cada uma mexe num trecho);
 * só arquivo inteiro contra outra coisa vira conflito para a revisão decidir.
 */
export function mergeTeamFiles(results: PieceResult[]): TeamFiles {
  const byPath = new Map<string, { file: FileEdit; pieces: string[]; clash: boolean }>();
  for (const result of results) {
    for (const file of result.files ?? []) {
      const entry = byPath.get(file.path);
      if (!entry) {
        byPath.set(file.path, { file: { ...file, replacements: file.replacements ? [...file.replacements] : undefined }, pieces: [result.piece.title], clash: false });
        continue;
      }
      entry.pieces.push(result.piece.title);
      if (entry.file.replacements && file.replacements) {
        entry.file.replacements.push(...file.replacements);
      } else {
        entry.file = file; // provisório: a revisão escolhe
        entry.clash = true;
      }
    }
  }
  return {
    files: [...byPath.values()].map((e) => e.file),
    conflicts: [...byPath.entries()].filter(([, e]) => e.clash).map(([path, e]) => ({ path, pieces: e.pieces })),
  };
}

/** O pedido de revisão que o orquestrador recebe depois que a equipe trabalhou. */
export interface CheckSummary {
  command: string;
  ok: boolean;
  /** O fim da saída do comando. */
  output: string;
  /** Rodadas de conserto feitas pela equipe antes da revisão. */
  repairs: number;
}

/**
 * O pedido de conserto: a verificação falhou e um executor barato tenta resolver
 * antes de o orquestrador gastar cota revisando código quebrado.
 */
export function repairPrompt(check: CheckSummary, files: AttachedFile[]): string {
  const current = files.map((f) =>
    f.content === null ? `- ${f.path}: foi apagado` : `\`\`\`\`\` arquivo-atual=${f.path}\n${f.content}\n\`\`\`\`\``,
  );
  return `A equipe alterou estes arquivos do projeto e a verificação falhou. Conserte para a verificação passar.

Comando de verificação: ${check.command}

Fim da saída:
\`\`\`text
${check.output || '(sem saída)'}
\`\`\`

Arquivos alterados pela equipe, como estão agora:

${current.join('\n\n')}

Devolva só os arquivos que precisam mudar para a verificação passar, de preferência como trocas. Não mude o comportamento pedido, não apague testes para eles passarem e não desligue a verificação.

${FILE_FORMAT_INSTRUCTIONS}`;
}

/** Texto do executor fora dos blocos de arquivo: o recado dele, sem o código. */
export function proseOf(text: string, max = 800): string {
  const prose = text
    .replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return prose.length > max ? `${prose.slice(0, max)}…` : prose;
}

export const REDO_MARKER = DIVIDE_MARKER;

/** Quantas vezes a revisão pode mandar pedaços de volta antes de resolver sozinha. */
export const MAX_REDO_ROUNDS = 2;

/** Na revisão, o orquestrador pode devolver pedaços com a crítica, em vez de reescrever ele mesmo. */
export function redoInstructions(round: number): string {
  return `REFAZER (volta ${round + 1} de ${MAX_REDO_ROUNDS}): se um pedaço ficou ruim de um jeito que você consegue explicar em poucas linhas, e corrigir você mesmo daria mais trabalho do que explicar, mande ele de volta para a equipe em vez de reescrever: responda SOMENTE com ${REDO_MARKER} seguido de um JSON {"pedacos":[{"titulo":"...","instrucao":"o que fazer, com a crítica concreta do que estava errado","pronto":"...","peso":"leve|media|forte","ler":[...],"escrever":[...]}]}, com 1 a ${MAX_PIECES} pedaços. Os executores vão ver os arquivos como estão agora, com o que a equipe já fez. Correção pequena, faça você mesmo com trocas. Se estiver bom, responda normalmente.`;
}

/** O conserto pedido pelo usuário numa entrega: o Claude devolve trocas, o forge aplica. */
export function fixPrompt(input: { title: string; diff: string; check: CheckSummary | null; note: string | null }): string {
  const check = input.check
    ? `\nVerificação \`${input.check.command}\` ${input.check.ok ? 'passou' : `FALHOU. Fim da saída:\n\`\`\`text\n${input.check.output || '(sem saída)'}\n\`\`\``}\n`
    : '';
  return `Uma entrega da equipe precisa de conserto antes de entrar no projeto.

Pedido original: ${input.title}
${input.note ? `\nO que a pessoa disse que está errado:\n${input.note}\n` : ''}${check}
O que a entrega muda hoje (diff contra o ponto de partida):
\`\`\`diff
${input.diff}
\`\`\`

Conserte só o necessário. Você pode ler os arquivos do projeto para entender o contexto. Devolva as correções no formato abaixo e, fora dos blocos, uma ou duas frases sobre o que consertou.

${FILE_FORMAT_INSTRUCTIONS}`;
}

export function reviewRequest(
  question: string,
  results: PieceResult[],
  project?: {
    conflicts: TeamFiles['conflicts'];
    check?: CheckSummary | null;
    /** O que a equipe mudou de fato. Com ele, a revisão lê o diff em vez das respostas inteiras. */
    diff?: string;
    /** Arquivos que o forge recusou (cortados, trocas que não acharam o trecho, encolhidos). */
    refused?: string[];
  },
): string {
  const byDiff = Boolean(project?.diff);
  const parts = results.map((r, i) => {
    const header = `### Pedaço ${i + 1}: ${r.piece.title}${r.label ? ` (feito por ${r.label})` : ''}`;
    const brief = `Instrução que você deu:\n${r.piece.prompt}${r.piece.done ? `\nPronto quando: ${r.piece.done}` : ''}`;
    if (!r.output) return `${header}\n${brief}\n\nRESULTADO: ninguém conseguiu fazer (${r.error ?? 'sem detalhe'}). Faça você mesmo.`;
    if (byDiff) {
      const files = (r.files ?? []).map((f) => `${f.path}${f.delete ? ' (apagado)' : f.replacements ? ` (${f.replacements.length} troca${f.replacements.length === 1 ? '' : 's'})` : ''}`);
      const note = proseOf(r.output);
      return `${header}\n${brief}\n\nArquivos: ${files.join(', ') || 'nenhum'}${note ? `\nRecado do executor: ${note}` : ''}`;
    }
    const output =
      r.output.length > MAX_OUTPUT_IN_REVIEW
        ? `${r.output.slice(0, MAX_OUTPUT_IN_REVIEW)}\n[...cortado: o resto não coube na revisão]`
        : r.output;
    return `${header}\n${brief}\n\nRESULTADO:\n${output}`;
  });

  return `<pedido_original>
${question}
</pedido_original>

Você dividiu este pedido e a sua equipe executou os pedaços abaixo, ao mesmo tempo.

${parts.join('\n\n')}
${
    byDiff
      ? `
O QUE A EQUIPE MUDOU NO PROJETO (diff contra o ponto de partida; já passou pelas checagens automáticas do VibeForge: nenhum bloco cortado, trocas aplicadas, nada encolhido sem motivo):
\`\`\`diff
${project!.diff}
\`\`\`
`
      : ''
  }
Agora revise como o responsável final:
- Confira cada resultado contra a instrução e os critérios de pronto que você deu. Corrija erros, lacunas e inconsistências entre os pedaços.
- Junte tudo numa resposta única e coerente para a pessoa, como se fosse sua.
- O que falhou ou ficou fraco demais para salvar, faça você mesmo.
- Não repita as instruções nem descreva a divisão em detalhes; no máximo uma frase dizendo que a equipe dividiu o trabalho.${
    project
      ? `

MODO PROJETO: os arquivos que a equipe escreveu vão para uma branch nova assim que você terminar.
- Para corrigir, use trocas (\`\`\`trocar arquivo=caminho com PROCURAR/FIM) em arquivo grande, ou o arquivo inteiro se for pequeno. As suas correções valem por cima do que a equipe fez.
- Não reescreva arquivos que já estão certos: só o que precisa mudar.
- Na resposta, explique em poucas linhas o que foi feito e o que a pessoa deve conferir.${
          project.refused && project.refused.length > 0
            ? `
- RECUSADOS pelas checagens (não entraram na branch): ${project.refused.join('; ')}. Se fazem falta, refaça você mesmo.`
            : ''
        }${
          project.conflicts.length > 0
            ? `
- CONFLITOS: estes arquivos foram escritos por mais de um pedaço. Escreva obrigatoriamente a versão final de cada um, juntando o que cada pedaço fez:
${project.conflicts.map((c) => `  - ${c.path} (${c.pieces.join(', ')})`).join('\n')}`
            : ''
        }${
          project.check
            ? project.check.ok
              ? `
- VERIFICAÇÃO: \`${project.check.command}\` passou${project.check.repairs > 0 ? ` depois de ${project.check.repairs} conserto(s) da equipe` : ''}. Não quebre o que já passa.`
              : `
- VERIFICAÇÃO: \`${project.check.command}\` FALHOU${project.check.repairs > 0 ? ` mesmo depois de ${project.check.repairs} conserto(s) da equipe` : ''}. Conserte os arquivos para ela passar. Fim da saída:
\`\`\`text
${project.check.output || '(sem saída)'}
\`\`\``
            : ''
        }`
      : ''
  }`;
}
