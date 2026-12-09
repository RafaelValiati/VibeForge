import type { ModelHealth, ModelProfile, ModelStats, ProviderId, RoutingSettings } from '@vibeforge/shared';

/**
 * Perfis por família de modelo, reconhecidos pelo ID. Ordem importa: a primeira regra que casar vence.
 * É uma estimativa inicial; o histórico real e o teste de velocidade ajustam a escolha.
 */
const PROFILE_RULES: Array<{ test: (provider: ProviderId, model: string) => boolean; profile: ModelProfile }> = [
  {
    test: (p) => p === 'claude-code',
    // Agente, não modelo cru: é forte e deliberado, por isso entra como inteligente e nunca como rápido.
    profile: { family: 'Claude Code, no seu computador', strength: 5, speed: 1, skills: ['planning', 'code', 'chat'] },
  },
  {
    test: (p) => p === 'codex',
    // GPT pela assinatura: forte para escrever código, mas o orquestrador é quem planeja (o Claude).
    profile: { family: 'GPT pelo Codex, no seu computador', strength: 5, speed: 1, skills: ['code', 'chat'] },
  },
  {
    test: (p, m) => p === 'v0' || /^v0-/.test(m),
    profile: { family: 'Vercel v0', strength: 4, speed: 3, skills: ['frontend', 'code'] },
  },
  { test: (_, m) => /opus/.test(m), profile: { family: 'Claude Opus', strength: 5, speed: 2, skills: ['planning', 'code', 'chat'] } },
  { test: (_, m) => /sonnet/.test(m), profile: { family: 'Claude Sonnet', strength: 5, speed: 3, skills: ['planning', 'code', 'chat'] } },
  { test: (_, m) => /haiku/.test(m), profile: { family: 'Claude Haiku', strength: 3, speed: 5, skills: ['chat', 'code'] } },
  {
    test: (_, m) => /(gpt|o\d).*(mini|nano)/.test(m),
    profile: { family: 'GPT compacto', strength: 3, speed: 5, skills: ['chat', 'code'] },
  },
  {
    test: (_, m) => /(^|\/)(gpt-?[4-9]|o[1-9])/.test(m) && !/gpt-oss/.test(m),
    profile: { family: 'GPT', strength: 5, speed: 3, skills: ['planning', 'code', 'chat'] },
  },
  { test: (_, m) => /gemini.*pro/.test(m), profile: { family: 'Gemini Pro', strength: 5, speed: 3, skills: ['planning', 'code', 'chat'] } },
  { test: (_, m) => /gemini.*(flash|lite)/.test(m), profile: { family: 'Gemini Flash', strength: 3, speed: 5, skills: ['chat', 'code'] } },
  { test: (_, m) => /coder|codestral|devstral/.test(m), profile: { family: 'modelo de código', strength: 4, speed: 4, skills: ['code'] } },
  {
    test: (_, m) => /(70b|72b|120b|235b|405b|480b|maverick|kimi|deepseek|qwen3|large)/.test(m),
    profile: { family: 'modelo aberto grande', strength: 4, speed: 4, skills: ['chat', 'code'] },
  },
  {
    test: (_, m) => /(\b|-)(1b|3b|7b|8b|9b|12b|20b)(\b|-)|instant|small|mini|gemma|scout/.test(m),
    profile: { family: 'modelo aberto leve', strength: 2, speed: 5, skills: ['chat'] },
  },
  { test: (_, m) => m === 'openrouter/free', profile: { family: 'roteador gratuito', strength: 3, speed: 3, skills: ['chat'] } },
];

const PROVIDER_DEFAULT: Record<ProviderId, ModelProfile> = {
  claude: { family: 'Claude', strength: 5, speed: 3, skills: ['planning', 'code', 'chat'] },
  'claude-code': { family: 'Claude Code, no seu computador', strength: 5, speed: 1, skills: ['planning', 'code', 'chat'] },
  openai: { family: 'GPT', strength: 4, speed: 3, skills: ['planning', 'code', 'chat'] },
  gemini: { family: 'Gemini', strength: 3, speed: 4, skills: ['chat', 'code'] },
  groq: { family: 'modelo no Groq', strength: 3, speed: 5, skills: ['chat'] },
  openrouter: { family: 'modelo no OpenRouter', strength: 3, speed: 3, skills: ['chat'] },
  v0: { family: 'Vercel v0', strength: 4, speed: 3, skills: ['frontend', 'code'] },
  codex: { family: 'GPT pelo Codex, no seu computador', strength: 5, speed: 1, skills: ['code', 'chat'] },
};

export function profileFor(provider: ProviderId, model: string): ModelProfile {
  const id = model.toLowerCase();
  const profile = PROFILE_RULES.find((r) => r.test(provider, id))?.profile ?? PROVIDER_DEFAULT[provider];
  // No Groq o que manda é a infraestrutura, não o tamanho do modelo: tudo lá responde muito rápido.
  return provider === 'groq' ? { ...profile, speed: 5 } : profile;
}

/** Converte o tempo medido no teste em nota de velocidade (1 a 5). */
export function speedFromLatency(ms: number): number {
  if (ms < 800) return 5;
  if (ms < 1500) return 4;
  if (ms < 3000) return 3;
  if (ms < 6000) return 2;
  return 1;
}

export interface TeamMember {
  id: ProviderId;
  label: string;
  model: string;
  paid: boolean;
  /** Agente instalado no computador: pesado e deliberado, nunca ocupa o papel de rápido. */
  localAgent?: boolean;
  profile: ModelProfile;
  health: ModelHealth | null;
  stats: ModelStats | null;
}

/** Nota de qualidade: força do perfil, descontada quando o histórico mostra falhas ou respostas refeitas. */
export function qualityOf(member: TeamMember): number {
  let quality = member.profile.strength;
  const s = member.stats;
  if (s && s.answers >= 5) {
    const total = s.answers + s.failures;
    quality -= 2 * (s.redone / s.answers) + 2 * (s.failures / Math.max(1, total));
  }
  return quality;
}

/** Tempo realmente medido no teste rápido, quando existe. Menor é melhor. */
export function measuredLatency(member: TeamMember): number | null {
  if (member.localAgent) return null; // ali o teste só mede a detecção do programa
  const health = member.health;
  return health?.ok && health.model === member.model ? health.latencyMs : null;
}

/** Desempata duas IAs com a mesma nota de velocidade usando o tempo medido. */
function byRealSpeed(a: TeamMember, b: TeamMember): number {
  const fast = speedOf(b) - speedOf(a);
  if (fast !== 0) return fast;
  const [la, lb] = [measuredLatency(a), measuredLatency(b)];
  if (la !== null && lb !== null && la !== lb) return la - lb;
  return qualityOf(b) - qualityOf(a);
}

export function speedOf(member: TeamMember): number {
  // Num agente local o teste só mede a detecção do programa, que é instantânea e não diz nada
  // sobre o tempo de resposta. Por isso o perfil manda.
  if (member.localAgent) return member.profile.speed;
  if (member.health?.ok && member.health.model === member.model) return speedFromLatency(member.health.latencyMs);
  if (member.stats?.avgFirstTokenMs) return speedFromLatency(member.stats.avgFirstTokenMs);
  return member.profile.speed;
}

export interface AssembledTeam {
  routing: Pick<RoutingSettings, 'fast' | 'smart' | 'frontend'>;
  notes: string[];
}

/**
 * Monta o time a partir das IAs prontas do usuário:
 * - Inteligente: a mais forte (descontando histórico ruim), especialistas de fora.
 * - Rápido: a mais veloz entre as gratuitas; se não houver gratuita, uma paga claramente mais veloz que o inteligente.
 * - Especialista em interface: um modelo com essa habilidade (ex.: v0), quando existir.
 * Modelos que falharam no teste rápido ficam de fora.
 */
export function assembleTeam(members: TeamMember[]): AssembledTeam {
  const notes: string[] = [];
  const healthy = members.filter((m) => {
    const health = m.health?.model === m.model ? m.health : null;
    if (!health || health.ok) return true;
    if (health.fatal) {
      notes.push(`${m.label} ficou de fora: ${health.error ?? 'o teste rápido falhou'}`);
      return false;
    }
    // Demora ou instabilidade não desconectam uma IA que o usuário configurou: ela segue no time.
    notes.push(`${m.label} não respondeu ao teste rápido (${health.error ?? 'sem detalhe'}), mas continua no time.`);
    return true;
  });

  const specialist = healthy
    .filter((m) => m.profile.skills.includes('frontend'))
    .sort((a, b) => qualityOf(b) - qualityOf(a))[0];
  // Especialistas não fazem o papel de rápido nem de inteligente.
  const generalists = healthy.filter((m) => !m.profile.skills.includes('frontend'));

  // Empate de força: quem sabe planejar é o inteligente, porque é ele que orquestra os outros.
  const plans = (m: TeamMember) => Number(m.profile.skills.includes('planning'));
  // Depois, o que já está pago (grátis ou assinatura) vence o que cobra por requisição.
  const flat = (m: TeamMember) => Number(!m.paid);
  const byQuality = [...generalists].sort(
    (a, b) => qualityOf(b) - qualityOf(a) || plans(b) - plans(a) || flat(b) - flat(a) || speedOf(b) - speedOf(a),
  );
  const smartCandidate = byQuality[0];
  const free = generalists.filter((m) => !m.paid && !m.localAgent && m.id !== smartCandidate?.id).sort(byRealSpeed);

  let smart = smartCandidate ?? null;
  let fast = free[0] ?? null;

  if (smart && !fast) {
    const fasterPaid = generalists
      .filter((m) => m.id !== smart!.id && !m.localAgent && speedOf(m) > speedOf(smart!))
      .sort((a, b) => speedOf(b) - speedOf(a))[0];
    if (fasterPaid) fast = fasterPaid;
  }
  if (smart && fast && qualityOf(fast) > qualityOf(smart)) [smart, fast] = [fast, smart];
  if (smart && !fast && !smart.paid && !smart.localAgent) {
    // Uma única IA gratuita: ela é o rápido (nada de "inteligente" sem alguém mais forte).
    fast = smart;
    smart = null;
  }

  if (smart) {
    notes.push(
      smart.localAgent
        ? `${smart.label} é o inteligente: usa a sua assinatura pelo programa instalado no computador (${smart.profile.family}).`
        : `${smart.label} é o inteligente: o mais forte que você conectou (${smart.profile.family}).`,
    );
  }
  if (fast) {
    notes.push(
      fast.paid
        ? `${fast.label} é o rápido: o mais veloz entre as suas IAs. Conecte uma IA gratuita para economizar ainda mais.`
        : `${fast.label} é o rápido: gratuito e veloz, responde as mensagens simples.`,
    );
  }
  if (!fast && smart) notes.push('Sem um modelo rápido, todas as mensagens vão para o inteligente. Conecte uma IA gratuita (Groq ou Gemini) para economizar.');
  if (specialist) notes.push(`${specialist.label} é o especialista em interface: recebe pedidos de telas e componentes.`);
  if (!smart && !fast) notes.push('Conecte pelo menos uma IA para montar o time.');

  // Quem está conectado mas sem papel não está fora: entra quando a titular falha.
  const assigned = new Set([fast?.id, smart?.id, specialist?.id].filter(Boolean));
  const reserves = healthy.filter((m) => !assigned.has(m.id) && !m.paid);
  if (reserves.length > 0) {
    const names = reserves.map((m) => m.label).join(' e ');
    notes.push(`${names} ${reserves.length > 1 ? 'ficam' : 'fica'} de reserva: ${reserves.length > 1 ? 'entram' : 'entra'} se a IA principal falhar.`);
  }

  return { routing: { fast: fast?.id ?? null, smart: smart?.id ?? null, frontend: specialist?.id ?? null }, notes };
}
