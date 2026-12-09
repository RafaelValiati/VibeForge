/**
 * Como as IAs devolvem arquivos: blocos de código com o caminho na abertura.
 *
 *   ```ts arquivo=src/rotas/usuarios.ts
 *   ...conteúdo completo do arquivo...
 *   ```
 *
 * No chat isso aparece como um bloco de código comum. Para o VibeForge, é um
 * arquivo a gravar. As IAs nunca gravam direto: quem grava é o VibeForge, depois
 * de conferir o caminho.
 *
 * Arquivo novo ou pequeno vem inteiro. Arquivo grande que já existe vem como trocas
 * ("procure este trecho, troque por este"): reescrever um arquivo de mil linhas
 * estoura a resposta de um modelo grátis, e o arquivo chegava cortado no meio.
 *
 *   ```trocar arquivo=src/App.tsx
 *   <<<<<<< PROCURAR
 *   const a = 1;
 *   =======
 *   const a = 2;
 *   >>>>>>> FIM
 *   ```
 */

export interface Replacement {
  search: string;
  replace: string;
}

export interface FileEdit {
  path: string;
  content: string;
  /** Verdadeiro: apagar o arquivo (o conteúdo é ignorado). */
  delete?: boolean;
  /** Trocas num arquivo que já existe, em vez do conteúdo inteiro. */
  replacements?: Replacement[];
  /** O pedido manda remover código: o arquivo pode encolher sem ser tomado por cortado. */
  allowShrink?: boolean;
}

export const MAX_FILES_PER_PIECE = 40;
export const MAX_FILE_CHARS = 400_000;
const MAX_PATH = 300;

/**
 * Confere e normaliza um caminho dentro do projeto. Devolve null quando o caminho
 * poderia escapar da pasta ou mexer no que não deve: absoluto, com "..", dentro de .git.
 */
export function normalizeProjectPath(raw: string): string | null {
  let path = raw.trim().replace(/^["'`]|["'`]$/g, '').replace(/\\/g, '/');
  if (!path || path.length > MAX_PATH || path.includes('\0')) return null;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.startsWith('~')) return null;
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') return null;
    if (segment.toLowerCase() === '.git') return null;
    // No Windows, nome terminado em ponto ou espaço aponta para outro arquivo.
    if (/[. ]$/.test(segment)) return null;
    if (/[<>:"|?*\u0000-\u001f]/.test(segment)) return null;
    segments.push(segment);
  }
  path = segments.join('/');
  return path || null;
}

const OPEN = /^(`{3,}|~{3,})([^\n]*)$/;
const PATH_ATTR = /(?:^|\s)(?:arquivo|file|path|caminho)=("[^"]+"|'[^']+'|\S+)/i;
const DELETE_WORD = /(?:^|\s)(?:apagar|delete|remover)(?:\s|$)/i;
const REPLACE_WORD = /(?:^|\s)(?:trocar|editar|edit|replace)(?:\s|$)/i;
const HUNK_OPEN = /^<{5,}\s*(?:PROCURAR|SEARCH)\s*$/i;
const HUNK_SPLIT = /^={5,}\s*$/;
const HUNK_CLOSE = /^>{5,}\s*(?:FIM|TROCAR|REPLACE|END)?\s*$/i;

/** As trocas de um bloco. Null quando o bloco está mal formado (melhor recusar do que adivinhar). */
function parseHunks(lines: string[]): Replacement[] | null {
  const hunks: Replacement[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.trim() === '') {
      i += 1;
      continue;
    }
    if (!HUNK_OPEN.test(lines[i]!.trim())) return null;
    const split = lines.findIndex((l, j) => j > i && HUNK_SPLIT.test(l.trim()));
    if (split === -1) return null;
    const close = lines.findIndex((l, j) => j > split && HUNK_CLOSE.test(l.trim()));
    if (close === -1) return null;
    const search = lines.slice(i + 1, split).join('\n');
    if (!search.trim()) return null;
    hunks.push({ search, replace: lines.slice(split + 1, close).join('\n') });
    i = close + 1;
  }
  return hunks.length > 0 ? hunks : null;
}

export interface ParsedFiles {
  files: FileEdit[];
  /** Caminhos recusados, para avisar quem escreveu. */
  rejected: string[];
}

/** Acha os arquivos num texto. Blocos de código sem caminho são só texto e ficam de fora. */
export function parseFileBlocks(text: string): ParsedFiles {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const byPath = new Map<string, FileEdit>();
  const rejected: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const open = OPEN.exec(lines[i]!.trim());
    if (!open) continue;
    const fence = open[1]!;
    const info = open[2] ?? '';
    // Fecha com a mesma cerca (ou maior), sozinha na linha.
    let end = i + 1;
    while (end < lines.length) {
      const line = lines[end]!.trim();
      if (line.length >= fence.length && line === fence[0]!.repeat(line.length)) break;
      end += 1;
    }
    const attr = PATH_ATTR.exec(info);
    if (attr) {
      const raw = attr[1]!.replace(/^["']|["']$/g, '');
      const path = normalizeProjectPath(raw);
      const body = lines.slice(i + 1, end);
      const content = body.join('\n');
      if (!path) rejected.push(raw);
      // Bloco que não fechou: a resposta parou no meio (quase sempre o limite de tamanho do modelo).
      else if (end >= lines.length) rejected.push(`${raw} (cortado: o bloco não fechou)`);
      else if (DELETE_WORD.test(info)) byPath.set(path, { path, content: '', delete: true });
      else if (REPLACE_WORD.test(info)) {
        const hunks = parseHunks(body);
        if (!hunks) rejected.push(`${raw} (troca mal formada)`);
        else {
          const previous = byPath.get(path);
          // Duas trocas no mesmo arquivo somam; uma troca depois do arquivo inteiro vale sobre ele.
          if (previous?.replacements) previous.replacements.push(...hunks);
          else byPath.set(path, { path, content: '', replacements: hunks });
        }
      } else if (content.length > MAX_FILE_CHARS) rejected.push(`${raw} (grande demais)`);
      else byPath.set(path, { path, content: content.endsWith('\n') || content === '' ? content : `${content}\n` });
    }
    i = end; // pula o bloco inteiro, com ou sem caminho
  }

  const files = [...byPath.values()];
  if (files.length > MAX_FILES_PER_PIECE) {
    rejected.push(...files.slice(MAX_FILES_PER_PIECE).map((f) => `${f.path} (arquivos demais)`));
    return { files: files.slice(0, MAX_FILES_PER_PIECE), rejected };
  }
  return { files, rejected };
}

/** Linha comparável: sem \r e sem espaço no fim (o que um modelo mais erra ao copiar um trecho). */
const norm = (line: string) => line.replace(/\r$/, '').trimEnd();

/**
 * Aplica as trocas num texto. Cada trecho precisa aparecer exatamente uma vez: zero
 * vezes é trecho inventado, duas é ambíguo. Diferença de quebra de linha (CRLF) e de
 * espaço no fim da linha não conta. Devolve o texto novo ou o motivo da recusa.
 */
export function applyReplacements(text: string, hunks: Replacement[]): { text: string } | { error: string } {
  const crlf = text.includes('\r\n');
  let lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const hunk of hunks) {
    const search = hunk.search.replace(/\r\n/g, '\n').split('\n');
    while (search.length > 1 && search[0]!.trim() === '') search.shift();
    while (search.length > 1 && search.at(-1)!.trim() === '') search.pop();
    const want = search.map(norm);
    const found: number[] = [];
    for (let i = 0; i + want.length <= lines.length; i += 1) {
      let ok = true;
      for (let j = 0; j < want.length; j += 1) {
        if (norm(lines[i + j]!) !== want[j]) {
          ok = false;
          break;
        }
      }
      if (ok) found.push(i);
    }
    const first = want.find((l) => l.trim()) ?? want[0] ?? '';
    if (found.length === 0) return { error: `trecho não encontrado: "${first.trim().slice(0, 80)}"` };
    if (found.length > 1) return { error: `trecho aparece ${found.length} vezes, troca ambígua: "${first.trim().slice(0, 80)}"` };
    const at = found[0]!;
    const replacement = hunk.replace === '' ? [] : hunk.replace.replace(/\r\n/g, '\n').split('\n');
    lines = [...lines.slice(0, at), ...replacement, ...lines.slice(at + want.length)];
  }
  const joined = lines.join('\n');
  return { text: crlf ? joined.replace(/\n/g, '\r\n') : joined };
}

/** Arquivos com menos linhas que isso podem encolher à vontade. */
const SHRINK_MIN_LINES = 40;

/**
 * Um arquivo que já existia e volta com menos da metade das linhas, sem o pedido
 * mandar remover código, quase sempre é resposta cortada. Devolve o motivo, ou null.
 */
export function shrinkProblem(before: string, after: string): string | null {
  const old = before.split('\n').length;
  const now = after.split('\n').length;
  if (old < SHRINK_MIN_LINES || now >= old / 2) return null;
  return `encolheu de ${old} para ${now} linhas sem o pedido mandar remover código (parece cortado)`;
}

/** O pedido fala em remover código: aí encolher é esperado. */
export const ASKS_REMOVAL = /\b(remov|apag|exclu|delet|limp|enxug|simplifi|reduz|tir[ae]r?\b)/i;

/** O que os executores precisam saber para devolver arquivos. */
export const FILE_FORMAT_INSTRUCTIONS = `FORMATO DOS ARQUIVOS: o VibeForge grava o que você devolver nestes blocos. Escolha um dos dois jeitos para cada arquivo.

1) Arquivo NOVO, ou arquivo pequeno (até umas 150 linhas): o arquivo inteiro.

\`\`\`ts arquivo=src/caminho/do/arquivo.ts
(conteúdo COMPLETO do arquivo, do começo ao fim)
\`\`\`

2) Arquivo que JÁ EXISTE e é maior: só as trocas, nunca o arquivo inteiro.

\`\`\`trocar arquivo=src/App.tsx
<<<<<<< PROCURAR
(trecho que existe hoje no arquivo, copiado exatamente, com 2 ou 3 linhas de contexto)
=======
(como o trecho deve ficar)
>>>>>>> FIM
\`\`\`

Regras:
- No modo 1, sempre o arquivo inteiro: nunca "o resto continua igual".
- No modo 2, o trecho de PROCURAR precisa aparecer uma vez só no arquivo, igualzinho. Vários pares PROCURAR/FIM podem ir no mesmo bloco, na ordem do arquivo. Para inserir, procure a linha vizinha e devolva ela com a novidade junto.
- Caminho relativo, com barras normais, sem "..".
- Se o conteúdo tiver três crases, abra e feche o bloco com quatro (\`\`\`\`).
- Feche sempre o bloco. Bloco sem fechamento é tratado como resposta cortada e jogado fora.
- Para apagar um arquivo, um bloco vazio com a palavra apagar: \`\`\`apagar arquivo=src/velho.ts\` e, na linha de baixo, \`\`\`. Só apague o que a instrução pedir.
- Fora dos blocos, no máximo duas frases sobre o que você fez.`;
