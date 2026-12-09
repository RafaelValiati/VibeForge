import { looksSecret } from './memory.js';

/**
 * O mapa do projeto: para cada pasta, o que mora ali e o que ela oferece.
 *
 * As funções e classes de cada arquivo são lidas do código na hora, sem IA: ficam
 * sempre atualizadas e não custam nada. Só a frase que descreve cada pasta é escrita
 * por uma IA grátis, e ela fica guardada na memória (parte "Mapa"), onde dá para
 * corrigir à mão.
 */

export interface FileSymbols {
  path: string;
  symbols: string[];
}

export interface MapFolder {
  folder: string;
  files: number;
  symbols: string[];
  /** Algumas pastas e arquivos de exemplo, para quem vai descrever a pasta. */
  sample: string[];
  description: string | null;
}

export const CODE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|py|go|rs|java|kt|kts|cs|php|rb|c|h|cc|cpp|cxx|hh|hpp|hxx|lua)$/i;
/** O que o Inteligente recebe do mapa em cada mensagem. */
export const MAP_BUDGET = 3_500;

/** Pastas por pedido: lote pequeno cabe na resposta curta de um modelo grátis e falha em pedaço, não inteiro. */
export const MAP_BATCH = 10;
const MAX_SYMBOLS_PER_FILE = 12;
const MAX_SYMBOLS_PER_FOLDER = 16;
const FOLDER_DEPTH = 3;

const uniq = (list: string[]) => [...new Set(list.filter(Boolean))];

function matches(content: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(pattern)) {
    const name = m.slice(1).find(Boolean);
    if (name) out.push(name);
  }
  return out;
}

/** Nomes que um arquivo oferece para o resto do projeto. Só leitura de texto: nada roda. */
export function extractSymbols(path: string, content: string): string[] {
  const ext = /\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  let names: string[] = [];
  if (['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte'].includes(ext)) {
    names = matches(
      content,
      /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|abstract\s+class|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm,
    );
    for (const block of content.matchAll(/^\s*export\s*(?:type\s*)?\{([^}]*)\}/gm)) {
      for (const part of block[1]!.split(',')) {
        const name = part.trim().split(/\s+as\s+/).at(-1)?.trim();
        if (name && /^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default') names.push(name);
      }
    }
  } else if (ext === 'py') {
    names = matches(content, /^(?:async\s+)?def\s+([A-Za-z]\w*)|^class\s+([A-Za-z]\w*)/gm);
  } else if (ext === 'go') {
    names = matches(content, /^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)|^type\s+([A-Z]\w*)/gm);
  } else if (ext === 'rs') {
    names = matches(content, /^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?(?:fn|struct|enum|trait|type|const|mod)\s+([A-Za-z_]\w*)/gm);
  } else if (['java', 'kt', 'kts', 'cs'].includes(ext)) {
    names = [
      ...matches(content, /^\s*(?:public\s+|internal\s+)?(?:static\s+|final\s+|abstract\s+|sealed\s+|partial\s+|data\s+|open\s+)*(?:class|interface|enum|record|object)\s+([A-Z]\w*)/gm),
      ...matches(content, /^fun\s+([A-Za-z_]\w*)/gm),
    ];
  } else if (ext === 'php') {
    names = matches(content, /^\s*(?:final\s+|abstract\s+)?(?:class|interface|trait)\s+(\w+)|^\s*function\s+(\w+)/gm);
  } else if (ext === 'rb') {
    names = matches(content, /^\s*(?:class|module)\s+([A-Z]\w*)|^\s*def\s+(?:self\.)?([a-z_]\w*[?!]?)/gm);
  } else if (['c', 'h', 'cc', 'cpp', 'cxx', 'hh', 'hpp', 'hxx'].includes(ext)) {
    names = [
      // Classe ou struct com corpo (declaração adiantada, "class X;", não conta).
      ...matches(content, /^\s*(?:class|struct)\s+(?:\w+\s+)?([A-Za-z_]\w*)\s*(?:final\s*)?[:{]/gm),
      // Função definida no topo do arquivo: tipo, nome, parâmetros e a chave na mesma linha.
      ...matches(
        content,
        /^(?:extern\s+"C"\s+)?(?:__declspec\(\w+\)\s+)?(?!(?:if|for|while|switch|return|else|do|case)\b)[A-Za-z_][\w:<>,\s*&]*?[\s*&]([A-Za-z_][\w:~]*)\s*\([^;{}]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?\{/gm,
      ),
    ];
  } else if (ext === 'lua') {
    names = matches(content, /^\s*(?:local\s+)?function\s+([\w.:]+)/gm);
  }
  return uniq(names).slice(0, MAX_SYMBOLS_PER_FILE);
}

/** A pasta de um arquivo, cortada em três níveis para o mapa não virar a lista inteira. */
export function folderOf(path: string): string {
  const parts = path.split('/');
  parts.pop();
  if (parts.length === 0) return './';
  return `${parts.slice(0, FOLDER_DEPTH).join('/')}/`;
}

/** Junta os arquivos por pasta, com as frases que já existem na memória. */
export function buildMap(files: FileSymbols[], descriptions: Record<string, string>): MapFolder[] {
  const byFolder = new Map<string, MapFolder>();
  for (const file of files) {
    const folder = folderOf(file.path);
    const entry = byFolder.get(folder) ?? { folder, files: 0, symbols: [], sample: [], description: descriptions[folder] ?? null };
    entry.files += 1;
    if (entry.sample.length < 10) entry.sample.push(file.path.slice(folder === './' ? 0 : folder.length));
    if (entry.symbols.length < MAX_SYMBOLS_PER_FOLDER) entry.symbols = uniq([...entry.symbols, ...file.symbols]).slice(0, MAX_SYMBOLS_PER_FOLDER);
    byFolder.set(folder, entry);
  }
  return [...byFolder.values()].sort((a, b) => a.folder.localeCompare(b.folder));
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** criarUsuario → criar usuario; rotas/usuarios → rotas usuarios. */
const words = (text: string) =>
  new Set(
    fold(text.replace(/([a-z])([A-Z])/g, '$1 $2'))
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4),
  );

function line(folder: MapFolder, withSymbols: boolean): string {
  const extra = folder.symbols.length > 6 ? `, +${folder.symbols.length - 6}` : '';
  const symbols = withSymbols && folder.symbols.length > 0 ? ` Exporta: ${folder.symbols.slice(0, 6).join(', ')}${extra}.` : '';
  const description = folder.description ? ` ${folder.description.replace(/\.?$/, '.')}` : '';
  return `- ${folder.folder} (${folder.files} ${folder.files === 1 ? 'arquivo' : 'arquivos'}):${description}${symbols}`;
}

/**
 * O que vai do mapa para o Inteligente: as pastas que têm a ver com o pedido primeiro,
 * completas; as outras, só o nome e a frase, enquanto couber.
 */
export function selectMap(folders: MapFolder[], query: string, budget = MAP_BUDGET): string {
  if (folders.length === 0) return '';
  const asked = words(query);
  const score = (f: MapFolder) => {
    let s = 0;
    for (const w of words(`${f.folder} ${f.description ?? ''} ${f.symbols.join(' ')}`)) if (asked.has(w)) s += 1;
    return s;
  };
  const ranked = folders.map((f) => ({ f, s: score(f) })).sort((a, b) => b.s - a.s || b.f.files - a.f.files);
  const header = 'MAPA DO PROJETO: as pastas, o que fazem e o que oferecem. Use para saber onde procurar; abra só os arquivos de que precisar.';
  const lines: string[] = [];
  let used = header.length;
  let left = 0;
  for (const { f, s } of ranked) {
    const text = line(f, s > 0 || lines.length < 8);
    if (used + text.length + 1 > budget) {
      left += 1;
      continue;
    }
    lines.push(text);
    used += text.length + 1;
  }
  if (left > 0) lines.push(`- (mais ${left} ${left === 1 ? 'pasta' : 'pastas'} fora desta lista)`);
  return `${header}\n${lines.join('\n')}`;
}

/** Pede a uma IA grátis uma frase para cada pasta ainda sem descrição. */
export function mapPrompt(folders: MapFolder[]): string {
  const list = folders
    .map(
      (f) =>
        `- ${f.folder}\n  arquivos: ${f.sample.join(', ')}${f.files > f.sample.length ? ` (e mais ${f.files - f.sample.length})` : ''}\n  exporta: ${f.symbols.join(', ') || '(nada detectado)'}`,
    )
    .join('\n');
  return `Descreva cada pasta deste projeto de software em UMA frase curta, em português: o que mora ali. Use só o que os nomes mostram; se não der para saber, escreva o que os arquivos sugerem, sem inventar.

${list}

Responda SOMENTE com um JSON neste formato, sem mais nada:
{"pastas":[{"pasta":"caminho/","descricao":"uma frase"}]}`;
}

/** Lê as frases, só para as pastas pedidas. Resposta quebrada vira "nada". */
export function parseMapDescriptions(raw: string, allowed: string[]): Record<string, string> {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return {};
  const ok = new Set(allowed);
  const out: Record<string, string> = {};
  try {
    const data = JSON.parse(text.slice(start, end + 1)) as { pastas?: unknown };
    if (!Array.isArray(data.pastas)) return {};
    for (const item of data.pastas) {
      if (!item || typeof item !== 'object') continue;
      const { pasta, descricao } = item as { pasta?: unknown; descricao?: unknown };
      if (typeof pasta !== 'string' || typeof descricao !== 'string') continue;
      const folder = pasta.trim().replace(/^\.\/(?=.)/, '').replace(/\/?$/, '/');
      const key = ok.has(folder) ? folder : ok.has(pasta.trim()) ? pasta.trim() : null;
      const sentence = descricao.replace(/\s+/g, ' ').trim();
      if (!key || !sentence || looksSecret(sentence)) continue;
      out[key] = sentence.length > 160 ? `${sentence.slice(0, 159)}…` : sentence;
    }
  } catch {
    return {};
  }
  return out;
}
