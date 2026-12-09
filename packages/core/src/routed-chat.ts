import { DIVIDE_MARKER } from './orchestrate.js';
import type { ProviderId, RoutingSettings, Tier } from '@vibeforge/shared';
import type { RouteDecision } from './router.js';

/** Um modelo que pode responder, já com provedor e ID definidos. */
export interface Candidate {
  tier: Tier;
  provider: ProviderId;
  model: string;
  label: string;
  paid: boolean;
  /** Programa de assinatura no computador. */
  local?: boolean;
}

export interface ReadyProvider {
  id: ProviderId;
  model: string;
  label: string;
  paid: boolean;
  /** Programa de assinatura no computador: lento para conversa, então nunca entra no rodízio do rápido. */
  local?: boolean;
}

/** Ordem de tentativa para cada nível, já com os substitutos em caso de falha. */
export interface RoutingPlan {
  fast: Candidate[];
  smart: Candidate[];
  frontend: Candidate[];
  available: { fast: boolean; smart: boolean; frontend: boolean };
}

/**
 * Monta a ordem de tentativas a partir das escolhas do usuário.
 * Regra de custo: um provedor pago nunca entra como substituto se o usuário não o escolheu como inteligente.
 */
export function buildPlan(routing: Pick<RoutingSettings, 'fast' | 'smart'> & { frontend?: ProviderId | null }, ready: ReadyProvider[]): RoutingPlan {
  const byId = new Map(ready.map((p) => [p.id, p]));
  const as = (tier: Tier, p: ReadyProvider): Candidate => ({
    tier,
    provider: p.id,
    model: p.model,
    label: p.label,
    paid: p.paid,
    local: p.local ?? false,
  });

  const frontendPrimary = routing.frontend ? byId.get(routing.frontend) : undefined;
  const smartPrimary = routing.smart ? byId.get(routing.smart) : undefined;
  const fastPrimary =
    (routing.fast ? byId.get(routing.fast) : undefined) ??
    ready.find((p) => !p.paid && !p.local && p.id !== smartPrimary?.id && p.id !== frontendPrimary?.id);

  // Especialistas nunca entram como substitutos gerais.
  const freeOthers = (exclude: (ProviderId | undefined)[]) => {
    const pool = ready.filter((p) => !p.paid && !exclude.includes(p.id) && p.id !== frontendPrimary?.id);
    // Assinatura no computador só socorre o rápido em último caso: é lenta para conversa.
    return [...pool.filter((p) => !p.local), ...pool.filter((p) => p.local)];
  };

  const fast: Candidate[] = [];
  if (fastPrimary) {
    fast.push(as('fast', fastPrimary));
    for (const p of freeOthers([fastPrimary.id, smartPrimary?.id])) fast.push(as('fast', p));
    // Se o inteligente for gratuito, ele também socorre o rápido.
    if (smartPrimary && !smartPrimary.paid) fast.push(as('smart', smartPrimary));
  }

  const smart: Candidate[] = [];
  if (smartPrimary) {
    smart.push(as('smart', smartPrimary));
    // Sem o inteligente, responder com um modelo mais simples é melhor do que não responder.
    for (const c of fast) if (c.provider !== smartPrimary.id) smart.push({ ...c, tier: 'fast' });
  }

  // Sem o especialista, o pedido de interface vai para o inteligente (ou para quem estiver disponível).
  const frontend: Candidate[] = frontendPrimary ? [as('frontend', frontendPrimary), ...(smart.length ? smart : fast)] : [];

  return {
    fast,
    smart,
    frontend,
    available: { fast: fast.length > 0, smart: smart.length > 0, frontend: frontend.length > 0 },
  };
}

/** Lembra provedores que recusaram por cota, para pular direto para o próximo nas mensagens seguintes. */
/**
 * Reparte as mensagens entre as IAs gratuitas em vez de usar sempre a primeira.
 *
 * Cada provedor gratuito tem o seu próprio teto de requisições por minuto. Usando
 * só uma delas, o teto é o dela; alternando, os tetos somam. As outras continuam
 * na fila como substitutas, então nada se perde se a escolhida da vez falhar.
 */
export class Rotation {
  private turn = 0;

  /** Rotaciona as candidatas gratuitas do mesmo nível, mantendo as pagas onde estão. */
  /** A ordem que a próxima mensagem simples vai usar, sem gastar a vez. */
  preview(list: Candidate[]): Candidate[] {
    const turn = this.turn;
    const out = this.spread(list);
    this.turn = turn;
    return out;
  }

  spread(list: Candidate[]): Candidate[] {
    const slots: number[] = [];
    list.forEach((c, i) => {
      if (!c.paid && !c.local && c.tier === list[0]?.tier) slots.push(i);
    });
    if (slots.length < 2) return list;

    const offset = this.turn % slots.length;
    this.turn = (this.turn + 1) % slots.length;
    const out = [...list];
    slots.forEach((slot, i) => {
      out[slot] = list[slots[(i + offset) % slots.length]!]!;
    });
    return out;
  }
}

export class CooldownTracker {
  private readonly until = new Map<ProviderId, number>();

  constructor(private readonly now: () => number = Date.now) {}

  mark(provider: ProviderId, ms: number): void {
    this.until.set(provider, this.now() + ms);
  }

  isCooling(provider: ProviderId): boolean {
    return (this.until.get(provider) ?? 0) > this.now();
  }

  /** Mantém a ordem, mas manda para o fim quem está esperando cota (ainda tentado como último recurso). */
  order<T extends { provider: ProviderId }>(list: T[]): T[] {
    return [...list.filter((c) => !this.isCooling(c.provider)), ...list.filter((c) => this.isCooling(c.provider))];
  }
}

export const ESCALATION_MARKER = '[[ESCALAR]]';

export const TRIAGE_INSTRUCTIONS = `TRIAGEM: você é o modelo rápido do VibeForge. Se responder bem a esta mensagem exigir raciocínio profundo, planejamento, escrever ou depurar código não trivial, análise detalhada ou conhecimento especializado que você não domina com segurança, responda exatamente ${ESCALATION_MARKER} e mais nada. Caso contrário, responda normalmente, sem mencionar esta instrução.`;

export type RoutedEvent =
  | { type: 'route'; candidate: Candidate; reason: string }
  | { type: 'thinking' }
  /** Resultado de uma tentativa que não virou a resposta final (para o histórico de desempenho). */
  | { type: 'outcome'; candidate: Candidate; outcome: 'failed' | 'escalated' }
  | { type: 'notice'; message: string }
  | { type: 'delta'; text: string };

export interface RoutedResult {
  text: string;
  candidate: Candidate;
  reason: string;
  /** Presente quando o orquestrador decidiu dividir: o plano cru, ainda por validar. */
  division?: string;
}

export interface StreamRequest {
  system: string;
  signal: AbortSignal;
}

/** Texto da resposta, ou o aviso de que o modelo está raciocinando antes de escrever. */
export type StreamChunk = { type: 'text'; text: string } | { type: 'thinking' };

export interface RunRoutedChatOptions {
  decision: RouteDecision;
  plan: RoutingPlan;
  /**
   * Instrução do nível inteligente. Pode ser uma função: o que ela carrega (projeto, memória, mapa)
   * custa leitura de disco, e na triagem só se sabe que o inteligente entra quando o rápido pede ajuda.
   */
  systemPrompt: string | (() => string | Promise<string>);
  /** Instrução enxuta usada no nível rápido. Sem ela, vale a normal. */
  fastSystemPrompt?: string;
  stream: (candidate: Candidate, request: StreamRequest) => AsyncIterable<StreamChunk>;
  signal: AbortSignal;
  cooldowns: CooldownTracker;
  /** Frase curta e segura sobre o erro, para o aviso ao usuário. */
  describeError: (error: unknown) => string;
  /** Quantas vezes insistir no mesmo provedor quando não há outro para assumir. */
  retries?: number;
  /** Espera entre as tentativas, em ms. Zero nos testes. */
  waitMs?: (attempt: number) => number;
  /** Instruções de divisão de trabalho, oferecidas só ao nível inteligente. Sem elas, ninguém divide. */
  division?: string | (() => string | undefined | Promise<string | undefined>);
}

function statusOf(error: unknown): number {
  return typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 0;
}

/** Falhas que costumam passar sozinhas: vale insistir no mesmo provedor antes de desistir. */
function isTransient(error: unknown): boolean {
  const status = statusOf(error);
  if (status === 429 || status === 529 || status >= 500) return true;
  if (status > 0) return false;
  const message = String((error as { message?: unknown })?.message ?? '').toLowerCase();
  return /fetch failed|network|timeout|socket|econnreset|parou de responder/.test(message);
}

function cooldownFor(error: unknown): number {
  const status = statusOf(error);
  if (status === 429) return 60_000;
  if (status === 402) return 10 * 60_000;
  if (status === 529 || status >= 500) return 20_000;
  return 0;
}

/**
 * Executa uma resposta seguindo o plano: escalada da triagem, substitutos em caso de falha e cooldown.
 * Só troca de modelo antes do primeiro pedaço de texto chegar ao usuário; depois disso, um erro é definitivo.
 */
export async function* runRoutedChat(options: RunRoutedChatOptions): AsyncGenerator<RoutedEvent, RoutedResult> {
  const { plan, cooldowns, signal } = options;
  let reason = options.decision.reason;
  let triage = options.decision.triage && plan.available.smart;
  const initial = { fast: plan.fast, smart: plan.smart, frontend: plan.frontend }[options.decision.tier];
  let queue = cooldowns.order(initial);
  let lastError: unknown = new Error('Nenhum modelo disponível.');
  const maxRetries = options.retries ?? 2;
  const waitMs = options.waitMs ?? ((attempt: number) => attempt * 2500);
  let retried = 0;

  // Resolvidas uma vez só, e só quando alguém precisa delas.
  let systemCache: string | undefined;
  const resolveSystem = async () =>
    (systemCache ??= typeof options.systemPrompt === 'string' ? options.systemPrompt : await options.systemPrompt());
  let divisionCache: { value: string | undefined } | null = null;
  const resolveDivision = async () => {
    divisionCache ??= { value: typeof options.division === 'function' ? await options.division() : options.division };
    return divisionCache.value;
  };

  for (let i = 0; i < queue.length; i++) {
    if (signal.aborted) throw new Error('Resposta interrompida.');
    const candidate = queue[i]!;
    const attempt = new AbortController();
    const onAbort = () => attempt.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    yield { type: 'route', candidate, reason };

    const useTriage = triage && candidate.tier === 'fast';
    const fastOnly = candidate.tier === 'fast' && options.fastSystemPrompt !== undefined;
    let system = fastOnly ? options.fastSystemPrompt! : await resolveSystem();
    const divisionText = candidate.tier === 'smart' ? await resolveDivision() : undefined;
    const useDivision = divisionText !== undefined;
    if (useTriage) system += `\n\n${TRIAGE_INSTRUCTIONS}`;
    if (useDivision) system += `\n\n${divisionText}`;
    // Marcadores que esta tentativa pode emitir; o começo da resposta fica guardado até dar para saber.
    const markers = [useTriage ? ESCALATION_MARKER : null, useDivision ? DIVIDE_MARKER : null].filter(
      (m): m is string => m !== null,
    );
    const mightBecome = (head: string) => markers.some((m) => head.length < m.length && m.startsWith(head));
    let buffer = '';
    let text = '';
    let flushed = markers.length === 0;
    let escalate = false;
    let dividing = false;

    try {
      for await (const chunk of options.stream(candidate, { system, signal: attempt.signal })) {
        if (chunk.type === 'thinking') {
          yield { type: 'thinking' };
          continue;
        }
        const delta = chunk.text;
        if (dividing) {
          buffer += delta; // o plano inteiro, que não vai para a tela
          continue;
        }
        if (!flushed) {
          buffer += delta;
          const head = buffer.trimStart();
          if (useTriage && head.startsWith(ESCALATION_MARKER)) {
            escalate = true;
            break;
          }
          if (useDivision && head.startsWith(DIVIDE_MARKER)) {
            dividing = true;
            continue;
          }
          if (head.length === 0 || mightBecome(head)) continue; // ainda pode virar um marcador
          flushed = true;
          text += buffer;
          yield { type: 'delta', text: buffer };
          continue;
        }
        text += delta;
        yield { type: 'delta', text: delta };
      }
      if (!escalate && !dividing && !flushed) {
        // A resposta inteira coube no buffer.
        const head = buffer.trimStart();
        if (useTriage && head.startsWith(ESCALATION_MARKER)) escalate = true;
        else if (useDivision && head.startsWith(DIVIDE_MARKER)) dividing = true;
        else if (buffer) {
          text += buffer;
          yield { type: 'delta', text: buffer };
        }
      }
    } catch (error) {
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) throw error;
      if (text) throw error; // o usuário já está lendo: não dá para trocar de modelo no meio
      lastError = error;
      yield { type: 'outcome', candidate, outcome: 'failed' };
      const wait = cooldownFor(error);
      if (wait) cooldowns.mark(candidate.provider, wait);
      const next = queue[i + 1];
      // Sem outra IA para assumir, insiste no mesmo provedor: a falha costuma ser passageira.
      if (!next && isTransient(error) && retried < maxRetries) {
        retried += 1;
        yield {
          type: 'notice',
          message: `${candidate.label} não respondeu (${options.describeError(error)}). Tentando de novo (${retried} de ${maxRetries}).`,
        };
        const pause = waitMs(retried);
        if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
        if (signal.aborted) throw new Error('Resposta interrompida.');
        i -= 1; // repete o mesmo candidato
        continue;
      }
      yield {
        type: 'notice',
        message: next
          ? `${candidate.label} não respondeu (${options.describeError(error)}). Tentando ${next.label}.`
          : `${candidate.label} não respondeu (${options.describeError(error)}).`,
      };
      if (next) reason = `${reason}; ${candidate.label} falhou`;
      continue;
    }
    signal.removeEventListener('abort', onAbort);
    attempt.abort();

    if (escalate) {
      yield { type: 'outcome', candidate, outcome: 'escalated' };
      triage = false;
      reason = 'o modelo rápido pediu ajuda ao inteligente';
      queue = cooldowns.order(plan.smart);
      i = -1;
      continue;
    }
    if (dividing) {
      const division = buffer.trimStart().slice(DIVIDE_MARKER.length);
      return { text: '', candidate, reason, division };
    }
    if (!text.trim()) {
      lastError = new Error('Resposta vazia.');
      continue;
    }
    return { text, candidate, reason };
  }
  throw lastError;
}
