/**
 * Como as IAs devolvem arquivos: blocos de código com o caminho na abertura.
 *
 *   ```ts arquivo=src/rotas/usuarios.ts
 *   ...conteúdo completo do arquivo...
 *   ```
 *
 * No chat isso aparece como um bloco de código comum. Para o VibeForge, é um
 * arquivo a gravar. As IAs nunca gravam direto: quem grava é o VibeForge, depois
 * de conferir o caminho. Conteúdo inteiro, não trecho: modelo barato erra muito
 * menos reescrevendo um arquivo do que aplicando um remendo.
 */

export interface FileEdit {
  path: string;
  content: string;
  /** Verdadeiro: apagar o arquivo (o conteúdo é ignorado). */
  delete?: boolean;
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
      const content = lines.slice(i + 1, end).join('\n');
      if (!path) rejected.push(raw);
      else if (DELETE_WORD.test(info)) byPath.set(path, { path, content: '', delete: true });
      else if (content.length > MAX_FILE_CHARS) rejected.push(`${raw} (grande demais)`);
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

/** O que os executores precisam saber para devolver arquivos. */
export const FILE_FORMAT_INSTRUCTIONS = `FORMATO DOS ARQUIVOS: para cada arquivo que você criar ou alterar, escreva um bloco de código com o caminho relativo à raiz do projeto, assim:

\`\`\`ts arquivo=src/caminho/do/arquivo.ts
(conteúdo COMPLETO do arquivo, do começo ao fim)
\`\`\`

Regras:
- Sempre o arquivo inteiro, nunca um trecho ou "o resto continua igual".
- Caminho relativo, com barras normais, sem "..".
- Se o conteúdo tiver três crases, abra e feche o bloco com quatro (\`\`\`\`).
- Para apagar um arquivo, um bloco vazio com a palavra apagar: \`\`\`apagar arquivo=src/velho.ts\` e, na linha de baixo, \`\`\`. Só apague o que a instrução pedir.
- Fora dos blocos, no máximo duas frases sobre o que você fez.`;
