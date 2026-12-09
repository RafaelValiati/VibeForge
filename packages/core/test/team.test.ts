import { describe, expect, it } from 'vitest';
import type { ProviderId } from '@vibeforge/shared';
import { assembleTeam, profileFor, type TeamMember } from '../src/team.js';

const member = (id: ProviderId, model: string, paid: boolean, extra: Partial<TeamMember> = {}): TeamMember => ({
  id,
  label: id,
  model,
  paid,
  profile: profileFor(id, model),
  health: null,
  stats: null,
  ...extra,
});

describe('profileFor', () => {
  it('reconhece famílias pelo nome do modelo', () => {
    expect(profileFor('claude', 'claude-sonnet-5-5')).toMatchObject({ family: 'Claude Sonnet', strength: 5 });
    expect(profileFor('claude', 'claude-haiku-5-5')).toMatchObject({ family: 'Claude Haiku', speed: 5 });
    expect(profileFor('openai', 'gpt-5-mini')).toMatchObject({ family: 'GPT compacto' });
    expect(profileFor('gemini', 'gemini-3-flash')).toMatchObject({ family: 'Gemini Flash' });
    expect(profileFor('groq', 'llama-3.1-8b-instant')).toMatchObject({ family: 'modelo aberto leve', strength: 2 });
    expect(profileFor('v0', 'v0-1.5-md').skills).toContain('frontend');
    expect(profileFor('groq', 'nome-desconhecido')).toMatchObject({ family: 'modelo no Groq' });
  });
});

describe('assembleTeam', () => {
  it('caso do Rafael: Claude e GPT pagos + Groq grátis', () => {
    const team = assembleTeam([
      member('claude', 'claude-sonnet-5-5', true),
      member('openai', 'gpt-5', true),
      member('groq', 'llama-3.3-70b-versatile', false),
    ]);
    expect(team.routing.fast).toBe('groq');
    expect(['claude', 'openai']).toContain(team.routing.smart);
  });

  it('o mais rápido medido desempata entre dois fortes', () => {
    const team = assembleTeam([
      member('claude', 'claude-sonnet-5-5', true, { health: { model: 'claude-sonnet-5-5', ok: true, latencyMs: 2500, error: null, fatal: false, checkedAt: 0 } }),
      member('openai', 'gpt-5', true, { health: { model: 'gpt-5', ok: true, latencyMs: 700, error: null, fatal: false, checkedAt: 0 } }),
    ]);
    expect(team.routing.smart).toBe('openai');
  });

  it('só pagos: um compacto mais veloz vira o rápido', () => {
    const team = assembleTeam([member('claude', 'claude-sonnet-5-5', true), member('openai', 'gpt-5-mini', true)]);
    expect(team.routing).toMatchObject({ smart: 'claude', fast: 'openai' });
  });

  it('só pagos e todos fortes: sem rápido, e avisa como economizar', () => {
    const team = assembleTeam([member('claude', 'claude-sonnet-5-5', true)]);
    expect(team.routing).toMatchObject({ smart: 'claude', fast: null });
    expect(team.notes.join(' ')).toMatch(/gratuita/);
  });

  it('uma única IA gratuita vira o rápido', () => {
    expect(assembleTeam([member('gemini', 'gemini-3-flash', false)]).routing).toMatchObject({ fast: 'gemini', smart: null });
  });

  it('v0 vira especialista em interface, nunca rápido ou inteligente', () => {
    const team = assembleTeam([member('v0', 'v0-1.5-md', true), member('groq', 'llama-3.1-8b-instant', false)]);
    expect(team.routing).toEqual({ fast: 'groq', smart: null, frontend: 'v0' });
  });

  it('modelo que falhou no teste fica de fora', () => {
    const team = assembleTeam([
      member('claude', 'claude-sonnet-5-5', true, { health: { model: 'claude-sonnet-5-5', ok: false, latencyMs: 100, error: 'chave recusada', fatal: true, checkedAt: 0 } }),
      member('gemini', 'gemini-3-flash', false),
    ]);
    expect(team.routing.smart).toBeNull();
    expect(team.notes[0]).toMatch(/ficou de fora/);
  });

  it('histórico de respostas refeitas rebaixa o modelo', () => {
    const team = assembleTeam([
      member('claude', 'claude-sonnet-5-5', true, { stats: { answers: 10, failures: 0, escalations: 0, redone: 9, avgFirstTokenMs: null } }),
      member('openai', 'gpt-5', true),
    ]);
    expect(team.routing.smart).toBe('openai');
  });
});

describe('agente local no time', () => {
  const local = (extra: Partial<TeamMember> = {}): TeamMember => ({
    ...member('claude-code', 'sonnet', false),
    localAgent: true,
    ...extra,
  });

  it('vira o inteligente, nunca o rápido, mesmo detectado num piscar de olhos', () => {
    const team = assembleTeam([
      local({ health: { model: 'sonnet', ok: true, latencyMs: 120, error: null, fatal: false, checkedAt: 0 } }),
      member('groq', 'llama-3.1-8b-instant', false),
    ]);
    expect(team.routing).toMatchObject({ smart: 'claude-code', fast: 'groq' });
  });

  it('sozinho, continua sendo o inteligente e o app pede uma IA rápida', () => {
    const team = assembleTeam([local()]);
    expect(team.routing).toMatchObject({ smart: 'claude-code', fast: null });
    expect(team.notes.join(' ')).toMatch(/assinatura/);
  });

  it('não é rebaixado por um pago mais fraco', () => {
    const team = assembleTeam([local(), member('openai', 'gpt-5-mini', true)]);
    expect(team.routing.smart).toBe('claude-code');
  });
});

describe('falha no teste rápido', () => {
  const health = (ok: boolean, fatal: boolean, error: string | null) => ({
    model: 'gemini-3.8-flash',
    ok,
    fatal,
    latencyMs: 100,
    error,
    checkedAt: 0,
  });

  it('demora não desconecta uma IA que o usuário configurou', () => {
    const team = assembleTeam([
      member('gemini', 'gemini-3.8-flash', false, { health: health(false, false, 'O provedor demorou demais para responder.') }),
    ]);
    expect(team.routing.fast).toBe('gemini');
    expect(team.notes.join(' ')).toMatch(/continua no time/);
  });

  it('chave ou modelo errados tiram a IA do time', () => {
    const team = assembleTeam([
      member('gemini', 'gemini-3.8-flash', false, { health: health(false, true, 'A chave de API foi recusada pelo provedor.') }),
    ]);
    expect(team.routing.fast).toBeNull();
    expect(team.notes.join(' ')).toMatch(/ficou de fora/);
  });
});

describe('reservas e velocidade do Groq', () => {
  const withLatency = (m: TeamMember, latencyMs: number): TeamMember => ({
    ...m,
    health: { model: m.model, ok: true, fatal: false, latencyMs, error: null, checkedAt: 0 },
  });

  it('no Groq a infraestrutura conta mais que o tamanho do modelo', () => {
    expect(profileFor('groq', 'llama-3.3-70b-versatile').speed).toBe(5);
  });

  it('empate na nota é desempatado pelo tempo medido de verdade', () => {
    const team = assembleTeam([
      withLatency({ ...member('claude-code', 'sonnet', false), localAgent: true }, 50),
      withLatency(member('groq', 'llama-3.1-8b-instant', false), 220),
      withLatency(member('gemini', 'gemini-3.8-flash', false), 1400),
    ]);
    // O Groq respondeu bem mais rápido: é ele quem atende as mensagens simples.
    expect(team.routing).toMatchObject({ fast: 'groq', smart: 'claude-code' });
    expect(team.notes.join(' ')).toMatch(/gemini fica de reserva/);
  });

  it('diz quem ficou de reserva, em vez de a IA parecer ignorada', () => {
    const team = assembleTeam([
      member('groq', 'llama-3.1-8b-instant', false),
      member('gemini', 'gemini-3.8-flash', false),
      { ...member('claude-code', 'sonnet', false), localAgent: true },
    ]);
    expect(team.routing.smart).toBe('claude-code');
    const reserva = team.notes.find((n) => n.includes('de reserva'));
    expect(reserva).toBeTruthy();
  });
});

describe('as duas assinaturas', () => {
  it('com Claude e GPT, o Claude orquestra: é ele que sabe planejar', () => {
    const team = assembleTeam([
      { ...member('codex', 'padrao', false), localAgent: true },
      { ...member('claude-code', 'sonnet', false), localAgent: true },
      member('groq', 'llama-3.1-8b-instant', false),
    ]);
    expect(team.routing).toMatchObject({ smart: 'claude-code', fast: 'groq' });
  });
});

describe('o que já está pago vem antes', () => {
  it('a assinatura orquestra no lugar de uma API cobrada por requisição de mesma força', () => {
    const team = assembleTeam([
      member('openai', 'gpt-5', true),
      { ...member('claude-code', 'sonnet', false), localAgent: true },
      member('groq', 'llama-3.1-8b-instant', false),
    ]);
    expect(team.routing.smart).toBe('claude-code');
  });
});
