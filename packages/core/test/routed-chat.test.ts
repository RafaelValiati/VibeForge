import type { ProviderId } from '@vibeforge/shared';
import { describe, expect, it } from 'vitest';
import {
  CooldownTracker,
  Rotation,
  ESCALATION_MARKER,
  buildPlan,
  runRoutedChat,
  type Candidate,
  type RoutedEvent,
  type RoutedResult,
} from '../src/routed-chat.js';
import type { RouteDecision } from '../src/router.js';

const ready = [
  { id: 'groq' as const, model: 'g', label: 'Groq', paid: false },
  { id: 'gemini' as const, model: 'm', label: 'Gemini', paid: false },
  { id: 'claude' as const, model: 'c', label: 'Claude', paid: true },
];

type Script = Record<string, string[] | Error>;

function streamFrom(script: Script, calls: Array<{ provider: string; system: string }>) {
  return async function* (candidate: Candidate, req: { system: string; signal: AbortSignal }) {
    calls.push({ provider: candidate.provider, system: req.system });
    const plan = script[candidate.provider];
    if (plan instanceof Error) throw plan;
    for (const chunk of plan ?? []) {
      if (req.signal.aborted) return;
      yield { type: 'text' as const, text: chunk };
    }
  };
}

async function run(decision: RouteDecision, script: Script, cooldowns = new CooldownTracker()) {
  const calls: Array<{ provider: string; system: string }> = [];
  const events: RoutedEvent[] = [];
  const gen = runRoutedChat({
    decision,
    plan: buildPlan({ fast: 'groq', smart: 'claude' }, ready),
    systemPrompt: 'SYS',
    stream: streamFrom(script, calls),
    signal: new AbortController().signal,
    cooldowns,
    describeError: () => 'erro',
    retries: 0,
    waitMs: () => 0,
  });
  let step = await gen.next();
  while (!step.done) {
    events.push(step.value);
    step = await gen.next();
  }
  const result: RoutedResult = step.value;
  const text = events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('');
  return { result, events, calls, text };
}

const http = (statusCode: number) => Object.assign(new Error(`HTTP ${statusCode}`), { statusCode });

describe('buildPlan', () => {
  it('nunca usa um provedor pago que não foi escolhido', () => {
    const plan = buildPlan({ fast: 'groq', smart: 'gemini' }, ready);
    expect([...plan.fast, ...plan.smart].map((c) => c.provider)).not.toContain('claude');
  });

  it('inteligente pago não socorre o rápido; o rápido socorre o inteligente', () => {
    const plan = buildPlan({ fast: 'groq', smart: 'claude' }, ready);
    expect(plan.fast.map((c) => c.provider)).toEqual(['groq', 'gemini']);
    expect(plan.smart.map((c) => `${c.provider}:${c.tier}`)).toEqual(['claude:smart', 'groq:fast', 'gemini:fast']);
  });

  it('sem escolha explícita, usa o primeiro gratuito como rápido', () => {
    const plan = buildPlan({ fast: null, smart: null }, ready);
    expect(plan.fast[0]?.provider).toBe('groq');
    expect(plan.available).toEqual({ fast: true, smart: false, frontend: false });
  });
});

describe('runRoutedChat', () => {
  it('responde com o rápido quando ele não pede ajuda', async () => {
    const { result, text, calls } = await run(
      { tier: 'fast', reason: 'triagem', triage: true },
      { groq: ['Uma API é ', 'um contrato.'] },
    );
    expect(text).toBe('Uma API é um contrato.');
    expect(result.candidate.provider).toBe('groq');
    expect(calls[0]?.system).toContain(ESCALATION_MARKER);
  });

  it('escala para o inteligente quando o rápido devolve o marcador, sem vazar texto', async () => {
    const { result, text, events } = await run(
      { tier: 'fast', reason: 'triagem', triage: true },
      { groq: ['[[ESC', 'ALAR]]'], claude: ['Resposta ', 'profunda.'] },
    );
    expect(text).toBe('Resposta profunda.');
    expect(result.candidate.provider).toBe('claude');
    expect(result.reason).toBe('o modelo rápido pediu ajuda ao inteligente');
    expect(events.filter((e) => e.type === 'route').map((e) => (e as { candidate: Candidate }).candidate.provider)).toEqual([
      'groq',
      'claude',
    ]);
  });

  it('o inteligente não recebe a instrução de triagem', async () => {
    const { calls } = await run({ tier: 'smart', reason: 'código', triage: false }, { claude: ['ok'] });
    expect(calls[0]?.system).toBe('SYS');
  });

  it('troca de provedor quando o primeiro recusa por cota e lembra disso', async () => {
    const cooldowns = new CooldownTracker();
    const first = await run({ tier: 'fast', reason: 'simples', triage: false }, { groq: http(429), gemini: ['oi!'] }, cooldowns);
    expect(first.text).toBe('oi!');
    expect(first.result.candidate.provider).toBe('gemini');
    expect(first.events.some((e) => e.type === 'notice')).toBe(true);

    // Na mensagem seguinte, vai direto para o Gemini, sem esperar o Groq falhar de novo.
    const second = await run({ tier: 'fast', reason: 'simples', triage: false }, { groq: http(429), gemini: ['de novo'] }, cooldowns);
    expect(second.calls.map((c) => c.provider)).toEqual(['gemini']);
  });

  it('se o inteligente falhar, responde com o rápido e avisa', async () => {
    const { result, events } = await run({ tier: 'smart', reason: 'código', triage: false }, { claude: http(529), groq: ['resposta simples'] });
    expect(result.candidate).toMatchObject({ provider: 'groq', tier: 'fast' });
    expect(events.find((e) => e.type === 'notice')).toBeTruthy();
  });

  it('lança erro quando nenhum modelo responde', async () => {
    await expect(run({ tier: 'fast', reason: 'x', triage: false }, { groq: http(500), gemini: http(500) })).rejects.toThrow();
  });
});

describe('plano com especialista', () => {
  it('especialista primeiro, depois o inteligente; nunca como substituto do rápido', () => {
    const plan = buildPlan({ fast: 'groq', smart: 'claude', frontend: 'v0' }, [
      ...ready,
      { id: 'v0' as const, model: 'v0-1.5-md', label: 'v0', paid: true },
    ]);
    expect(plan.frontend.map((c) => `${c.provider}:${c.tier}`)).toEqual(['v0:frontend', 'claude:smart', 'groq:fast', 'gemini:fast']);
    expect(plan.fast.map((c) => c.provider)).not.toContain('v0');
  });
});

describe('insistir quando não há outra IA', () => {
  async function runWithRetries(script: Script, retries = 2) {
    const calls: Array<{ provider: string; system: string }> = [];
    const events: RoutedEvent[] = [];
    const gen = runRoutedChat({
      decision: { tier: 'fast', reason: 'simples', triage: false },
      // Só uma IA configurada: é o caso do usuário com apenas o Gemini.
      plan: buildPlan({ fast: 'groq', smart: null }, [ready[0]!]),
      systemPrompt: 'SYS',
      stream: streamFrom(script, calls),
      signal: new AbortController().signal,
      cooldowns: new CooldownTracker(),
      describeError: () => 'provedor com problemas',
      retries,
      waitMs: () => 0,
    });
    let step = await gen.next();
    while (!step.done) {
      events.push(step.value);
      step = await gen.next();
    }
    return { calls, events, text: events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('') };
  }

  it('tenta de novo e consegue na segunda', async () => {
    let attempt = 0;
    const calls: Array<{ provider: string; system: string }> = [];
    const gen = runRoutedChat({
      decision: { tier: 'fast', reason: 'simples', triage: false },
      plan: buildPlan({ fast: 'groq', smart: null }, [ready[0]!]),
      systemPrompt: 'SYS',
      stream: async function* (candidate, req) {
        calls.push({ provider: candidate.provider, system: req.system });
        attempt += 1;
        if (attempt === 1) throw Object.assign(new Error('503'), { statusCode: 503 });
        yield { type: 'text' as const, text: 'deu certo' };
      },
      signal: new AbortController().signal,
      cooldowns: new CooldownTracker(),
      describeError: () => 'provedor com problemas',
      retries: 2,
      waitMs: () => 0,
    });
    const events: RoutedEvent[] = [];
    let step = await gen.next();
    while (!step.done) {
      events.push(step.value);
      step = await gen.next();
    }
    expect(calls).toHaveLength(2);
    expect(events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('')).toBe('deu certo');
    expect((events.find((e) => e.type === 'notice') as { message: string }).message).toMatch(/Tentando de novo \(1 de 2\)/);
  });

  it('desiste depois do limite de tentativas', async () => {
    await expect(runWithRetries({ groq: http(503) }, 2)).rejects.toThrow();
  });

  it('não insiste quando a chave está errada: insistir não resolveria', async () => {
    const calls: Array<{ provider: string; system: string }> = [];
    const gen = runRoutedChat({
      decision: { tier: 'fast', reason: 'simples', triage: false },
      plan: buildPlan({ fast: 'groq', smart: null }, [ready[0]!]),
      systemPrompt: 'SYS',
      stream: streamFrom({ groq: http(401) }, calls),
      signal: new AbortController().signal,
      cooldowns: new CooldownTracker(),
      describeError: () => 'chave recusada',
      retries: 2,
      waitMs: () => 0,
    });
    await expect(
      (async () => {
        let step = await gen.next();
        while (!step.done) step = await gen.next();
      })(),
    ).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });
});

describe('Rotation', () => {
  const cand = (provider: ProviderId, paid: boolean): Candidate => ({
    tier: 'fast',
    provider,
    model: 'm',
    label: provider,
    paid,
  });

  it('alterna qual gratuita atende primeiro, somando os tetos por minuto', () => {
    const rotation = new Rotation();
    const list = [cand('groq', false), cand('gemini', false)];
    expect(rotation.spread(list).map((c) => c.provider)).toEqual(['groq', 'gemini']);
    expect(rotation.spread(list).map((c) => c.provider)).toEqual(['gemini', 'groq']);
    expect(rotation.spread(list).map((c) => c.provider)).toEqual(['groq', 'gemini']);
  });

  it('a que não atendeu continua na fila como substituta', () => {
    const rotation = new Rotation();
    const list = [cand('groq', false), cand('gemini', false)];
    rotation.spread(list);
    expect(rotation.spread(list)).toHaveLength(2);
  });

  it('não mexe numa lista com uma só gratuita', () => {
    const rotation = new Rotation();
    const list = [cand('groq', false)];
    expect(rotation.spread(list).map((c) => c.provider)).toEqual(['groq']);
    expect(rotation.spread(list).map((c) => c.provider)).toEqual(['groq']);
  });

  it('não promove uma gratuita acima da paga que o usuário escolheu', () => {
    const rotation = new Rotation();
    const list = [cand('claude', true), cand('groq', false), cand('gemini', false)];
    expect(rotation.spread(list).map((c) => c.provider)).toEqual(['claude', 'groq', 'gemini']);
  });
});

describe('assinaturas no computador', () => {
  const ready = [
    { id: 'claude-code' as const, model: 'sonnet', label: 'Claude', paid: false, local: true },
    { id: 'groq' as const, model: 'llama-3.1-8b-instant', label: 'Groq', paid: false },
    { id: 'gemini' as const, model: 'gemini-3.8-flash', label: 'Gemini', paid: false },
    { id: 'codex' as const, model: 'padrao', label: 'GPT', paid: false, local: true },
  ];

  it('o GPT pela assinatura só socorre o rápido em último caso', () => {
    const plan = buildPlan({ fast: 'groq', smart: 'claude-code' }, ready);
    // Grátis primeiro; depois o GPT; o Claude, que orquestra, é o último a gastar cota com conversa.
    expect(plan.fast.map((c) => c.provider)).toEqual(['groq', 'gemini', 'codex', 'claude-code']);
  });

  it('nunca entra no rodízio das mensagens simples', () => {
    const plan = buildPlan({ fast: 'groq', smart: 'claude-code' }, ready);
    const rotation = new Rotation();
    for (let i = 0; i < 6; i += 1) {
      expect(rotation.spread(plan.fast)[0]!.provider).not.toBe('codex');
    }
  });

  it('sem rápido escolhido, uma assinatura não vira o rápido', () => {
    const plan = buildPlan({ fast: null, smart: 'claude-code' }, ready);
    expect(plan.fast[0]!.provider).toBe('groq');
  });
});
