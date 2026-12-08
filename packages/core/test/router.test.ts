import { describe, expect, it } from 'vitest';
import { COMPLEX_CONTEXT_WINDOW_MS, decideRoute } from '../src/router.js';

const both = { fast: true, smart: true };
const route = (text: string, extra: Partial<Parameters<typeof decideRoute>[0]> = {}) =>
  decideRoute({ text, mode: 'auto', available: both, now: 1_000_000_000, ...extra });

describe('decideRoute', () => {
  it.each(['oi', 'Oi, tudo bem?', 'e aí mano', 'valeu!!', 'Bom dia', 'obrigado, muito bom', 'kkkk'])(
    'saudação "%s" vai para o rápido, sem triagem',
    (text) => {
      expect(route(text)).toEqual({ tier: 'fast', reason: 'mensagem simples', triage: false });
    },
  );

  it.each([
    ['Planeja a arquitetura de um app de delivery', 'pedido de planejamento ou arquitetura'],
    ['Por que esse código não funciona?', 'investigação de erro'],
    ['Tá dando erro quando eu salvo', 'investigação de erro'],
    ['Refatora essa parte pra mim', 'revisão ou melhoria de código'],
    ['Cria um app de receitas com login', 'pedido de implementação'],
    ['Compara React com Vue pro meu caso', 'análise ou comparação'],
  ])('"%s" vai direto para o inteligente', (text, reason) => {
    expect(route(text)).toEqual({ tier: 'smart', reason, triage: false });
  });

  it('código colado vai para o inteligente', () => {
    expect(route('olha isso:\n```js\nconst a = 1;\n```').tier).toBe('smart');
    expect(route('function soma(a, b) {\n  return a + b;\n}').tier).toBe('smart');
    expect(route('Traceback (most recent call last):\n  File "app.py", line 3').tier).toBe('smart');
  });

  it('mensagem muito longa vai para o inteligente', () => {
    expect(route('a '.repeat(400)).reason).toBe('mensagem longa e detalhada');
  });

  it('pergunta comum vai para o rápido com triagem', () => {
    expect(route('O que é uma API?')).toEqual({ tier: 'fast', reason: 'triagem do modelo rápido', triage: true });
  });

  it('"sim" depois de uma resposta do inteligente continua no inteligente', () => {
    const previous = { tier: 'smart' as const, createdAt: 1_000_000_000 - 60_000 };
    expect(route('sim, pode fazer', { previous })).toMatchObject({ tier: 'smart', reason: 'resposta a um assunto complexo' });
    expect(route('e a parte do login?', { previous })).toMatchObject({ tier: 'smart', triage: false });
    // agradecimento continua barato mesmo em assunto complexo
    expect(route('valeu!', { previous }).tier).toBe('fast');
  });

  it('o contexto complexo expira', () => {
    const previous = { tier: 'smart' as const, createdAt: 1_000_000_000 - COMPLEX_CONTEXT_WINDOW_MS - 1 };
    expect(route('sim', { previous })).toMatchObject({ tier: 'fast', reason: 'resposta curta' });
  });

  it('respeita a escolha manual', () => {
    expect(route('oi', { mode: 'smart' })).toMatchObject({ tier: 'smart', reason: 'você escolheu o inteligente' });
    expect(route('Planeja tudo', { mode: 'fast' })).toMatchObject({ tier: 'fast', triage: false });
  });

  it('com um só modelo configurado, usa ele sem triagem', () => {
    expect(route('Planeja tudo', { available: { fast: true, smart: false } })).toMatchObject({ tier: 'fast', triage: false });
    expect(route('oi', { available: { fast: false, smart: true } })).toMatchObject({ tier: 'smart', triage: false });
  });
});

describe('especialista em interface', () => {
  it('pedido de construir tela vai para o especialista quando ele existe', () => {
    expect(route('Cria uma tela de login bonita em React', { available: { fast: true, smart: true, frontend: true } })).toEqual({
      tier: 'frontend',
      reason: 'pedido de interface para o especialista',
      triage: false,
    });
  });

  it('sem especialista, o mesmo pedido vai para o inteligente', () => {
    expect(route('Cria uma tela de login bonita em React').tier).toBe('smart');
  });

  it('pergunta simples sobre CSS não gasta o especialista pago', () => {
    expect(route('o que é css?', { available: { fast: true, smart: true, frontend: true } }).tier).toBe('fast');
  });
});
