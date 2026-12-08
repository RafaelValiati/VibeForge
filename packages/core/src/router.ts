import type { RoutingMode, Tier } from '@vibeforge/shared';

/**
 * Decisão de roteamento instantânea, feita por regras locais (sem chamar IA, sem gastar cota).
 *
 * - Casos óbvios vão direto para o nível certo.
 * - Casos do meio vão para o rápido em modo "triagem": ele pode pedir ajuda ao inteligente.
 */
export interface RouteDecision {
  tier: Tier;
  /** Motivo em linguagem simples, mostrado ao usuário. */
  reason: string;
  /** O rápido responde, mas pode devolver o marcador de escalada. */
  triage: boolean;
}

export interface RouteInput {
  text: string;
  mode: RoutingMode;
  available: { fast: boolean; smart: boolean; frontend?: boolean };
  /** Última resposta da IA nesta conversa, para manter o nível em assuntos complexos. */
  previous?: { tier: Tier | null; createdAt: number } | null;
  now?: number;
}

/** Por quanto tempo um assunto complexo "puxa" as mensagens seguintes para o inteligente. */
export const COMPLEX_CONTEXT_WINDOW_MS = 20 * 60 * 1000;

const SOCIAL = new Set([
  'oi', 'ola', 'opa', 'eai', 'e', 'ai', 'ae', 'hey', 'hello', 'hi', 'bom', 'boa', 'dia', 'tarde', 'noite',
  'tudo', 'bem', 'bom', 'joia', 'blz', 'beleza', 'valeu', 'vlw', 'obrigado', 'obrigada', 'brigado', 'brigada',
  'muito', 'mt', 'thanks', 'thank', 'you', 'tchau', 'ate', 'mais', 'logo', 'falou', 'flw', 'mano', 'cara',
  'man', 'irmao', 'parceiro', 'como', 'vai', 'voce', 'vc', 'esta', 'ta', 'td', 'tranquilo', 'suave',
  'haha', 'kkk', 'kkkk', 'kkkkk', 'rs', 'legal', 'massa', 'show', 'top', 'perfeito', 'otimo', 'boaa',
]);

/** Respostas curtas que seguem o assunto anterior ("sim", "pode fazer"). */
const SHORT_REPLY = new Set([
  'sim', 'nao', 'ok', 'okay', 'certo', 'pode', 'bora', 'manda', 'faz', 'fazer', 'isso', 'esse', 'essa',
  'segue', 'continua', 'continue', 'vai', 'claro', 'fechado', 'fechou', 'entendi', 'exato', 'aham', 'uhum',
  'a', 'o', 'primeira', 'segunda', 'terceira', 'opcao', '1', '2', '3', 'quero', 'prefiro', 'ja', 'agora',
]);

const COMPLEX_RULES: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(planej\w*|arquitetur\w*|estrutur(a|ar|e) (o|do|meu|esse|um) (projeto|sistema|app)|roadmap|modelag\w*|esquema do banco)\b/,
    reason: 'pedido de planejamento ou arquitetura',
  },
  {
    pattern: /\b(debug\w*|depur\w*|bug\w*|erro\w*|nao (funciona|esta funcionando|roda|compila)|quebr(ou|ando)|crash\w*|exce(c|ss)ao)\b/,
    reason: 'investigação de erro',
  },
  {
    pattern: /\b(refator\w*|revis(a|e|ar|ao) (o|do|meu|esse|este|nosso)? ?codigo|code review|otimiz\w*|performance|desempenho)\b/,
    reason: 'revisão ou melhoria de código',
  },
  {
    pattern: /\b(seguranca|vulnerab\w*|autentica\w*|criptograf\w*|escalabil\w*|concorrencia)\b/,
    reason: 'tema técnico delicado',
  },
  {
    pattern: /\b(implement\w*|programa\w*|escrev\w* (um|uma|o|a) (codigo|funcao|script|classe|componente|teste)|(cri|faz|mont|desenvolv)\w* (um|uma|o|a|meu|minha) (app|aplicativo|sistema|site|api|jogo|bot|backend|frontend|tela|pagina))\b/,
    reason: 'pedido de implementação',
  },
  {
    pattern: /\b(compar\w*|pros e contras|vantagens e desvantagens|qual (e|seria) (melhor|a melhor|o melhor)|estrategi\w*|trade-?offs?)\b/,
    reason: 'análise ou comparação',
  },
  {
    pattern: /\b(passo a passo detalhado|em detalhes|aprofund\w*|explique (a fundo|em profundidade)|demonstr\w*|prov(e|ar) que|calcul\w*|matematic\w*|algoritm\w*)\b/,
    reason: 'explicação aprofundada',
  },
];

const FRONTEND = /\b(front-?end|interface|tela|telas|layout|componente\w*|react|css|tailwind|html|botao|botoes|formulario|design|responsiv\w*|landing( page)?|pagina|paginas|ui|ux|visual|navbar|menu|dashboard)\b/;

/** Pedido que envolve interface visual (telas, componentes, estilo). */
export function isFrontendRequest(text: string): boolean {
  return FRONTEND.test(normalize(text));
}

const CODE_LINE = /([;{}]\s*$)|=>|^\s*(def|class|function|const|let|var|import|from|export|return|public|private|async|await|if|for|while)\b/m;
const STACK_TRACE =
  /(traceback \(most recent call last\)|^\s+at .+[(:]\d+[:)]|\b(type|syntax|reference|value|key|index|attribute|runtime)error\b|exception in thread|segmentation fault|npm err!|cannot find module|undefined is not)/im;

/** Remove acentos e pontuação para comparar palavras. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function words(normalized: string): string[] {
  return normalized.replace(/[^a-z0-9\s]/g, ' ').split(' ').filter(Boolean);
}

export function looksLikeCode(text: string): boolean {
  if (text.includes('```')) return true;
  if (STACK_TRACE.test(text)) return true;
  const codeLines = text.split('\n').filter((line) => CODE_LINE.test(line)).length;
  return codeLines >= 2;
}

export function complexityReason(text: string): string | null {
  if (looksLikeCode(text)) return 'código ou erro na mensagem';
  if (text.length > 700) return 'mensagem longa e detalhada';
  const normalized = normalize(text);
  for (const rule of COMPLEX_RULES) if (rule.pattern.test(normalized)) return rule.reason;
  return null;
}

/** Saudação, agradecimento ou conversa social curta. */
export function isSmallTalk(text: string): boolean {
  const tokens = words(normalize(text));
  return tokens.length > 0 && tokens.length <= 8 && tokens.every((t) => SOCIAL.has(t));
}

export function decideRoute(input: RouteInput): RouteDecision {
  const { available } = input;
  if (!available.fast && !available.smart) {
    if (available.frontend) return { tier: 'frontend', reason: 'só o especialista em interface está configurado', triage: false };
    throw new Error('Nenhum modelo configurado.');
  }
  if (!available.smart) return { tier: 'fast', reason: 'só o modelo rápido está configurado', triage: false };
  if (!available.fast) return { tier: 'smart', reason: 'só o modelo inteligente está configurado', triage: false };

  if (input.mode === 'fast') return { tier: 'fast', reason: 'você escolheu o rápido', triage: false };
  if (input.mode === 'smart') return { tier: 'smart', reason: 'você escolheu o inteligente', triage: false };

  const normalized = normalize(input.text);
  const tokens = words(normalized);
  const now = input.now ?? Date.now();
  const inComplexContext =
    input.previous?.tier === 'smart' && now - input.previous.createdAt <= COMPLEX_CONTEXT_WINDOW_MS;

  if (isSmallTalk(input.text)) {
    return { tier: 'fast', reason: 'mensagem simples', triage: false };
  }

  const complex = complexityReason(input.text);
  if (complex && available.frontend && isFrontendRequest(input.text)) {
    return { tier: 'frontend', reason: 'pedido de interface para o especialista', triage: false };
  }
  if (complex) return { tier: 'smart', reason: complex, triage: false };

  const shortReply = tokens.length > 0 && tokens.length <= 6 && tokens.every((t) => SHORT_REPLY.has(t) || SOCIAL.has(t));
  if (inComplexContext) {
    return { tier: 'smart', reason: shortReply ? 'resposta a um assunto complexo' : 'continuação de um assunto complexo', triage: false };
  }
  if (shortReply) return { tier: 'fast', reason: 'resposta curta', triage: false };

  return { tier: 'fast', reason: 'triagem do modelo rápido', triage: true };
}
