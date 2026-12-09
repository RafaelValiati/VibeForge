import { describe, expect, it } from 'vitest';
import { buildMap, extractSymbols, folderOf, mapPrompt, parseMapDescriptions, selectMap } from '../src/map.js';
import { mapDescriptions, parseMemory, serializeMemory, trimMemory, withMapDescriptions, type Memory } from '../src/memory.js';

describe('extractSymbols', () => {
  it('TypeScript: funções, classes, tipos, constantes e reexportações', () => {
    const code = [
      'export async function criarUsuario() {}',
      'export default function App() {}',
      'export class Repositorio {}',
      'export interface Usuario {}',
      'export type Id = string;',
      'export const rotas = [];',
      'export { listar, apagar as remover };',
      'function interna() {}',
      'const tambemInterna = 1;',
    ].join('\n');
    expect(extractSymbols('src/usuarios.ts', code)).toEqual(['criarUsuario', 'App', 'Repositorio', 'Usuario', 'Id', 'rotas', 'listar', 'remover']);
  });

  it('Python: só o que está no topo e não começa com _', () => {
    const code = 'def publica():\n    def dentro(): pass\nclass Modelo:\n    def metodo(self): pass\ndef _privada(): pass\n';
    expect(extractSymbols('app/models.py', code)).toEqual(['publica', 'Modelo']);
  });

  it('C e C++: classes com corpo e funções definidas no topo, sem confundir com if/for', () => {
    const code = [
      'class Forward;',
      'class RegionalProgression : public Mod {',
      'struct Config {',
      'void RegionalProgression::OnTick(float dt) {',
      'static int contarRegioes(const World* w) {',
      'extern "C" __declspec(dllexport) void ModInit() {',
      'int main() {',
      '  if (x) {',
      'for (int i = 0; i < n; i++) {',
      'void declarada(int a);',
    ].join('\n');
    expect(extractSymbols('src/mod.cpp', code)).toEqual(['RegionalProgression', 'Config', 'RegionalProgression::OnTick', 'contarRegioes', 'ModInit', 'main']);
  });

  it('Lua: funções, locais e de tabela', () => {
    expect(extractSymbols('mod.lua', 'function iniciar()\nlocal function ajuda()\nfunction M.rodar()\nfunction obj:parar()')).toEqual([
      'iniciar',
      'ajuda',
      'M.rodar',
      'obj:parar',
    ]);
  });

  it('Go, Rust, Kotlin, PHP e Ruby', () => {
    expect(extractSymbols('a.go', 'func Rodar() {}\nfunc (s *Srv) Parar() {}\nfunc interna() {}\ntype Config struct{}')).toEqual(['Rodar', 'Parar', 'Config']);
    expect(extractSymbols('a.rs', 'pub fn iniciar() {}\npub(crate) struct Estado;\nfn privada() {}')).toEqual(['iniciar', 'Estado']);
    expect(extractSymbols('a.kt', 'data class Pedido(val id: Int)\nfun calcular() = 1')).toEqual(['Pedido', 'calcular']);
    expect(extractSymbols('a.php', '<?php\nclass Carrinho {}\nfunction total() {}')).toEqual(['Carrinho', 'total']);
    expect(extractSymbols('a.rb', 'module Loja\n  class Item\n    def preco?\n')).toEqual(['Loja', 'Item', 'preco?']);
  });

  it('arquivo que não é código não tem símbolos', () => {
    expect(extractSymbols('README.md', 'export function nada() {}')).toEqual([]);
  });
});

describe('buildMap e folderOf', () => {
  it('agrupa por pasta, cortando em três níveis', () => {
    expect(folderOf('src/a.ts')).toBe('src/');
    expect(folderOf('a.ts')).toBe('./');
    expect(folderOf('apps/web/src/components/ui/Botao.tsx')).toBe('apps/web/src/');
  });

  it('conta arquivos, junta símbolos e usa as frases que já existem', () => {
    const map = buildMap(
      [
        { path: 'src/rotas/usuarios.ts', symbols: ['criarUsuario'] },
        { path: 'src/rotas/pagamentos.ts', symbols: ['cobrar', 'criarUsuario'] },
        { path: 'README.md', symbols: [] },
      ],
      { 'src/rotas/': 'Rotas HTTP.' },
    );
    expect(map).toEqual([
      { folder: './', files: 1, symbols: [], sample: ['README.md'], description: null },
      { folder: 'src/rotas/', files: 2, symbols: ['criarUsuario', 'cobrar'], sample: ['usuarios.ts', 'pagamentos.ts'], description: 'Rotas HTTP.' },
    ]);
  });
});

describe('selectMap', () => {
  const folders = buildMap(
    [
      { path: 'src/pagamentos/stripe.ts', symbols: ['cobrarCartao', 'gerarPix'] },
      { path: 'src/auth/sessao.ts', symbols: ['criarSessao'] },
      ...Array.from({ length: 80 }, (_, i) => ({ path: `pacote${i}/mod/arquivo.ts`, symbols: [`funcao${i}`] })),
    ],
    { 'src/pagamentos/': 'Integração com o Stripe.' },
  );

  it('a pasta do pedido vem primeiro, com o que ela exporta', () => {
    const text = selectMap(folders, 'quero aceitar pix nos pagamentos');
    const first = text.split('\n')[1]!;
    expect(first).toBe('- src/pagamentos/ (1 arquivo): Integração com o Stripe. Exporta: cobrarCartao, gerarPix.');
  });

  it('respeita o teto e diz quantas pastas ficaram de fora', () => {
    const text = selectMap(folders, 'pix', 1_200);
    expect(text.length).toBeLessThanOrEqual(1_300);
    expect(text).toMatch(/\(mais \d+ pastas fora desta lista\)/);
  });

  it('projeto sem arquivos, mapa vazio', () => {
    expect(selectMap([], 'x')).toBe('');
  });
});

describe('frases das pastas', () => {
  it('o pedido lista as pastas, alguns arquivos e o que exportam', () => {
    const text = mapPrompt(buildMap([{ path: 'src/rotas/usuarios.ts', symbols: ['criarUsuario'] }], {}));
    expect(text).toContain('- src/rotas/');
    expect(text).toContain('usuarios.ts');
    expect(text).toContain('criarUsuario');
  });

  it('só aceita frases das pastas pedidas, sem segredo, numa linha', () => {
    const out = parseMapDescriptions(
      '```json\n{"pastas":[{"pasta":"src/rotas","descricao":"Rotas\\nHTTP."},{"pasta":"outra/","descricao":"x"},{"pasta":"src/db/","descricao":"senha=supersegredo1"}]}\n```',
      ['src/rotas/', 'src/db/'],
    );
    expect(out).toEqual({ 'src/rotas/': 'Rotas HTTP.' });
  });

  it('resposta quebrada vira nada', () => {
    expect(parseMapDescriptions('não sei', ['a/'])).toEqual({});
  });
});

describe('o mapa na memória', () => {
  it('lê e escreve a parte Mapa', () => {
    const m = parseMemory('## Mapa\n- src/rotas/: Rotas HTTP.\n- src/db/ — Acesso ao banco.\n');
    expect(mapDescriptions(m)).toEqual({ 'src/rotas/': 'Rotas HTTP.', 'src/db/': 'Acesso ao banco.' });
    expect(serializeMemory(m)).toContain('## Mapa');
  });

  it('nunca troca uma frase que já existe (a sua correção vence)', () => {
    const m = parseMemory('## Mapa\n- src/rotas/: Corrigida à mão.\n');
    const { memory, added } = withMapDescriptions(m, { 'src/rotas/': 'Outra frase.', 'src/db/': 'Banco.' });
    expect(added).toBe(1);
    expect(mapDescriptions(memory)).toEqual({ 'src/rotas/': 'Corrigida à mão.', 'src/db/': 'Banco.' });
  });

  it('um mapa grande não empurra as decisões para fora do teto', () => {
    const m: Memory = parseMemory('## Decisões\n- Decisão automática. (commit: abc1234)\n');
    const { memory } = withMapDescriptions(
      m,
      Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`pasta${i}/`, `Uma frase comprida o bastante para ocupar espaço ${i}.`])),
    );
    expect(trimMemory(memory).memory.sections.decisoes).toHaveLength(1);
  });
});
