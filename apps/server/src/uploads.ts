import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Arquivos que o usuário anexa no chat.
 *
 * Ficam na pasta do VibeForge, nunca dentro do projeto dele. O tipo é decidido pelo
 * conteúdo, não pelo nome nem pelo que o navegador disse: um .png que na verdade é
 * outra coisa não vira imagem.
 */

export type AttachmentKind = 'image' | 'text';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_BYTES = 200 * 1024;
export const MAX_PER_MESSAGE = 6;
/** O que de um arquivo de texto vai junto na mensagem. */
export const MAX_TEXT_IN_PROMPT = 60_000;

const IMAGE_TYPES: Array<{ mime: string; ext: string; test: (b: Buffer) => boolean }> = [
  { mime: 'image/png', ext: '.png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', ext: '.jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', ext: '.gif', test: (b) => b.subarray(0, 6).toString('latin1').startsWith('GIF8') },
  {
    mime: 'image/webp',
    ext: '.webp',
    test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];

export interface Sniffed {
  kind: AttachmentKind;
  mime: string;
  ext: string;
}

/** Decide o que é o arquivo olhando os primeiros bytes. Null: o VibeForge não aceita. */
export function sniff(bytes: Buffer, name: string): Sniffed | null {
  const image = IMAGE_TYPES.find((t) => bytes.length > 12 && t.test(bytes));
  if (image) return { kind: 'image', mime: image.mime, ext: image.ext };
  if (bytes.length === 0) return null;
  // Texto: tem que ser UTF-8 de verdade e sem bytes nulos, senão é binário.
  if (bytes.includes(0)) return null;
  const text = bytes.toString('utf8');
  if (text.includes('�')) return null;
  const ext = /\.[A-Za-z0-9]{1,12}$/.exec(name)?.[0]?.toLowerCase() ?? '.txt';
  return { kind: 'text', mime: 'text/plain; charset=utf-8', ext };
}

/** Deixa o nome seguro para mostrar e para gravar em disco. */
export function safeName(raw: string): string {
  const name = raw.split(/[\\/]/).pop()?.trim() ?? '';
  const clean = name.replace(/[\u0000-\u001f<>:"|?*]/g, '').replace(/^\.+/, '').slice(0, 120);
  return clean || 'arquivo';
}

export class UploadStore {
  constructor(private readonly dir: string) {}

  private path(id: string, ext: string): string {
    return join(this.dir, `${id}${ext}`);
  }

  async save(bytes: Buffer, ext: string): Promise<{ id: string; file: string }> {
    await mkdir(this.dir, { recursive: true });
    const id = randomUUID();
    const file = this.path(id, ext);
    await writeFile(file, bytes);
    return { id, file };
  }

  read(id: string, ext: string): Promise<Buffer> {
    return readFile(this.path(id, ext));
  }

  fileOf(id: string, ext: string): string {
    return this.path(id, ext);
  }

  async remove(id: string, ext: string): Promise<void> {
    await rm(this.path(id, ext), { force: true }).catch(() => undefined);
  }
}
