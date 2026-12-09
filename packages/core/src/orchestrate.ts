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
{"pedacos":[{"titulo":"...","instrucao":"...","peso":"leve|media|forte"}]}

Regras:
- De 2 a ${maxPieces} pedaços.
- Cada instrução precisa ser completa e autossuficiente: o executor não vê a conversa nem os outros pedaços. Inclua nomes, assinaturas, linguagem, formato esperado e restrições.
- Nenhum pedaço pode depender do resultado de outro.
- Peso: "leve" para o mecânico, "media" para escrever algo já especificado, "forte" só para o que exige raciocínio.
- Depois você vai revisar e juntar tudo, então não reserve nenhum pedaço para você.

Se o pedido for uma pergunta, uma explicação, uma decisão, uma conversa, ou se dividir não poupar trabalho de verdade, responda normalmente e não mencione esta instrução.`;
  if (!project) return base;
  return `${base}

MODO PROJETO: você está na pasta do projeto "${project.name}" e pode ler os arquivos dele antes de planejar. A equipe vai escrever os arquivos de verdade, e o resultado vira uma branch nova para a pessoa revisar.
Em cada pedaço, inclua também:
- "ler": arquivos que o executor precisa ver para fazer o pedaço (o conteúdo vai junto com a instrução);
- "escrever": arquivos que ele vai criar ou alterar.
Dois pedaços nunca podem escrever o mesmo arquivo. Caminhos relativos à raiz do projeto.
Formato: {"pedacos":[{"titulo":"...","instrucao":"...","peso":"media","ler":["src/a.ts"],"escrever":["src/b.ts"]}]}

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
export function parseDivision(raw: string, maxPieces = MAX_PIECES): DivisionPiece[] | null {
  const data = extractJson(raw) as { pedacos?: unknown; pieces?: unknown } | null;
  const list = data && (Array.isArray(data.pedacos) ? data.pedacos : Array.isArray(data.pieces) ? data.pieces : null);
  if (!list) return null;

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
    });
  }
  // Um pedaço só não é divisão: é o orquestrador terceirizando a resposta inteira.
  return pieces.length >= 2 ? pieces : null;
}

/** Instrução dos executores: fazer o pedaço, inteiro, sem conversa. */
export const WORKER_SYSTEM_PROMPT = `Você é um executor numa equipe do VibeForge. Outra IA dividiu um trabalho maior e te passou um pedaço.
Faça exatamente o que a instrução pede, completo, sem perguntas e sem introdução. Se for código, entregue o código inteiro do pedaço, pronto para usar. Não invente requisitos que não foram pedidos. Texto para pessoas vai em português do Brasil.`;

export interface AttachedFile {
  path: string;
  /** Null: o arquivo ainda não existe. */
  content: string | null;
}

/** O que o executor recebe: a instrução e, no modo projeto, os arquivos e o formato de resposta. */
export function workerPrompt(piece: DivisionPiece, attached?: AttachedFile[], memory?: string): string {
  if (!attached) return memory ? `${memory}\n\n---\n\n${piece.prompt}` : piece.prompt;
  const files = attached.map((f) =>
    f.content === null
      ? `- ${f.path}: ainda não existe (você vai criar)`
      : `\`\`\`\`\` arquivo-atual=${f.path}\n${f.content}\n\`\`\`\`\``,
  );
  const writes = piece.writes.length > 0 ? `\n\nArquivos que você deve escrever: ${piece.writes.join(', ')}` : '';
  return `${memory ? `${memory}\n\n---\n\n` : ''}${piece.prompt}${writes}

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

/** Junta os arquivos da equipe e aponta onde dois pedaços escreveram o mesmo arquivo. */
export function mergeTeamFiles(results: PieceResult[]): TeamFiles {
  const byPath = new Map<string, { file: FileEdit; pieces: string[] }>();
  for (const result of results) {
    for (const file of result.files ?? []) {
      const entry = byPath.get(file.path);
      if (entry) {
        entry.pieces.push(result.piece.title);
        entry.file = file; // provisório: a revisão escolhe
      } else {
        byPath.set(file.path, { file, pieces: [result.piece.title] });
      }
    }
  }
  return {
    files: [...byPath.values()].map((e) => e.file),
    conflicts: [...byPath.entries()].filter(([, e]) => e.pieces.length > 1).map(([path, e]) => ({ path, pieces: e.pieces })),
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

Devolva só os arquivos que precisam mudar para a verificação passar. Não mude o comportamento pedido, não apague testes para eles passarem e não desligue a verificação.

${FILE_FORMAT_INSTRUCTIONS}`;
}

export function reviewRequest(
  question: string,
  results: PieceResult[],
  project?: { conflicts: TeamFiles['conflicts']; check?: CheckSummary | null },
): string {
  const parts = results.map((r, i) => {
    const header = `### Pedaço ${i + 1}: ${r.piece.title}${r.label ? ` (feito por ${r.label})` : ''}`;
    const brief = `Instrução que você deu:\n${r.piece.prompt}`;
    if (!r.output) return `${header}\n${brief}\n\nRESULTADO: ninguém conseguiu fazer (${r.error ?? 'sem detalhe'}). Faça você mesmo.`;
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

Agora revise como o responsável final:
- Confira cada resultado contra a instrução que você deu. Corrija erros, lacunas e inconsistências entre os pedaços.
- Junte tudo numa resposta única e coerente para a pessoa, como se fosse sua.
- O que falhou ou ficou fraco demais para salvar, faça você mesmo.
- Não repita as instruções nem descreva a divisão em detalhes; no máximo uma frase dizendo que a equipe dividiu o trabalho.${
    project
      ? `

MODO PROJETO: os arquivos que a equipe escreveu vão para uma branch nova assim que você terminar.
- Para corrigir um arquivo, escreva ele inteiro no mesmo formato (\`\`\`ts arquivo=caminho). A sua versão substitui a da equipe.
- Não reescreva arquivos que já estão certos: só o que precisa mudar.
- Na resposta, explique em poucas linhas o que foi feito e o que a pessoa deve conferir.${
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
