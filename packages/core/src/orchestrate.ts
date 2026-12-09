import { PIECE_WEIGHTS, type PieceWeight } from '@vibeforge/shared';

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

export function divisionInstructions(executors: string[], maxPieces = MAX_PIECES): string {
  return `DIVISÃO DE TRABALHO: você é o orquestrador do VibeForge e tem uma equipe de executores mais baratos (${executors.join(', ')}) que trabalham ao mesmo tempo.

Divida só quando o pedido tiver PELO MENOS 2 partes independentes que um executor consegue fazer sozinho a partir de uma instrução bem escrita (por exemplo: arquivos ou funções diferentes, os testes de algo já especificado, textos separados). Nesse caso, responda SOMENTE com ${DIVIDE_MARKER} seguido de um JSON neste formato, e nada mais:
{"pedacos":[{"titulo":"...","instrucao":"...","peso":"leve|media|forte"}]}

Regras:
- De 2 a ${maxPieces} pedaços.
- Cada instrução precisa ser completa e autossuficiente: o executor não vê a conversa nem os outros pedaços. Inclua nomes, assinaturas, linguagem, formato esperado e restrições.
- Nenhum pedaço pode depender do resultado de outro.
- Peso: "leve" para o mecânico, "media" para escrever algo já especificado, "forte" só para o que exige raciocínio.
- Depois você vai revisar e juntar tudo, então não reserve nenhum pedaço para você.

Se o pedido for uma pergunta, uma explicação, uma decisão, uma conversa, ou se dividir não poupar trabalho de verdade, responda normalmente e não mencione esta instrução.`;
}

export interface DivisionPiece {
  id: string;
  title: string;
  prompt: string;
  weight: PieceWeight;
}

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
    pieces.push({ id: `p${pieces.length + 1}`, title, prompt, weight });
  }
  // Um pedaço só não é divisão: é o orquestrador terceirizando a resposta inteira.
  return pieces.length >= 2 ? pieces : null;
}

/** Instrução dos executores: fazer o pedaço, inteiro, sem conversa. */
export const WORKER_SYSTEM_PROMPT = `Você é um executor numa equipe do VibeForge. Outra IA dividiu um trabalho maior e te passou um pedaço.
Faça exatamente o que a instrução pede, completo, sem perguntas e sem introdução. Se for código, entregue o código inteiro do pedaço, pronto para usar. Não invente requisitos que não foram pedidos. Texto para pessoas vai em português do Brasil.`;

export interface PieceResult {
  piece: DivisionPiece;
  label: string | null;
  output: string | null;
  error: string | null;
}

/** O pedido de revisão que o orquestrador recebe depois que a equipe trabalhou. */
export function reviewRequest(question: string, results: PieceResult[]): string {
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
- Não repita as instruções nem descreva a divisão em detalhes; no máximo uma frase dizendo que a equipe dividiu o trabalho.`;
}
