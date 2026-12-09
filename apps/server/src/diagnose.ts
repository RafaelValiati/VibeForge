import type { TraceDiagnosis, TraceEvent, TraceProblem, TraceSummary } from '@vibeforge/shared';

/**
 * Lê o rastro de um pedido e aponta o que atrapalhou, sem IA: pedaços que falharam e
 * por quê, recusas das checagens, verificação, voltas da revisão e quanto do texto
 * foi para o Claude. Cada problema vem com o que mudar para não se repetir.
 */

type Kind = 'cortado' | 'trecho' | 'encolheu' | 'sem-arquivo' | 'cota' | 'outro';

function kindOf(reason: string): Kind {
  if (/cortado|não fechou/i.test(reason)) return 'cortado';
  if (/trecho não encontrado|ambígua|aparece \d+ vezes|não existe para trocar|arquivo que não existe/i.test(reason)) return 'trecho';
  if (/encolheu/i.test(reason)) return 'encolheu';
  if (/nenhum arquivo/i.test(reason)) return 'sem-arquivo';
  if (/cota|limite de uso|429/i.test(reason)) return 'cota';
  return 'outro';
}

const TIPS: Record<Kind, string> = {
  cortado:
    'A resposta passou do tamanho que o modelo grátis consegue devolver. O pedaço precisa ser menor: um arquivo por pedaço, ou trocas em vez do arquivo inteiro.',
  trecho:
    'O executor copiou errado o trecho a trocar. Acontece com arquivos grandes: mandar só a parte relevante do arquivo (com número de linha) ajuda mais do que mandar o arquivo inteiro.',
  encolheu:
    'O executor devolveu o arquivo pela metade. É o mesmo problema da resposta cortada: arquivo grande deve ir por trocas.',
  'sem-arquivo':
    'O executor respondeu sem nenhum bloco de arquivo. A instrução do pedaço não deixou claro o que escrever, ou o modelo é fraco demais para o formato: vale pesar o pedaço como "forte".',
  cota: 'A IA grátis bateu no limite de uso. Mais provedores grátis na rotação dão mais fôlego.',
  outro: 'Erro do provedor ou da conexão. Se repetir, vale conferir a chave e o modelo nas Configurações.',
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export function diagnose(events: TraceEvent[], status: TraceSummary['status']): TraceDiagnosis {
  const totals = { ms: events.at(-1)?.at ?? 0, smartCalls: 0, smartInputChars: 0, workerCalls: 0, workerInputChars: 0, outputChars: 0, smartReads: 0 };
  const pieces = new Map<string, { title: string; attempts: number; executors: string[]; outcome: 'feito' | 'falhou'; errors: string[] }>();
  const checks: TraceDiagnosis['checks'] = [];
  const refused: string[] = [];
  let redoRounds = 0;
  let reviewFixes = 0;
  let planBroken = false;
  let conflicts = 0;

  for (const e of events) {
    if (e.kind === 'ia') {
      const chars = (e.chars ?? {}) as { system?: number; input?: number; output?: number };
      const input = num(chars.system) + num(chars.input);
      totals.outputChars += num(chars.output);
      if (e.tier === 'smart') {
        totals.smartCalls += 1;
        totals.smartInputChars += input;
        const tools = (e.tools ?? {}) as Record<string, number>;
        totals.smartReads += Object.values(tools).reduce((a, b) => a + b, 0);
      } else if (e.tier === 'worker') {
        totals.workerCalls += 1;
        totals.workerInputChars += input;
      }
    } else if (e.kind === 'evento') {
      const ev = e.event as { type?: string; message?: string; piece?: { id: string; title: string; status: string; label: string | null; error: string | null } };
      if (ev?.type === 'piece' && ev.piece) {
        const p = pieces.get(ev.piece.id) ?? { title: ev.piece.title, attempts: 0, executors: [], outcome: 'falhou' as const, errors: [] };
        if (ev.piece.status === 'running') {
          p.attempts += 1;
          if (ev.piece.label) p.executors.push(ev.piece.label);
        }
        if (ev.piece.status === 'done') p.outcome = 'feito';
        if ((ev.piece.status === 'retry' || ev.piece.status === 'failed') && ev.piece.error) p.errors.push(ev.piece.error);
        pieces.set(ev.piece.id, p);
      }
      if (ev?.type === 'notice') {
        const message = str(ev.message);
        if (/mandou \d+ pedaço/.test(message)) redoRounds += 1;
        if (/plano veio incompleto/.test(message)) planBroken = true;
      }
    } else if (e.kind === 'verificacao') {
      checks.push({ command: str(e.command), ok: e.ok === true, ms: num(e.ms), stage: str(e.stage) });
    } else if (e.kind === 'juntar') {
      refused.push(...((e.refused as string[] | undefined) ?? []));
      conflicts += ((e.conflicts as unknown[] | undefined) ?? []).length;
      if (e.stage === 'revisao') reviewFixes += ((e.written as unknown[] | undefined) ?? []).length;
    }
  }

  const list = [...pieces.values()];
  const problems: TraceProblem[] = [];

  if (planBroken) {
    problems.push({
      level: 'grave',
      text: 'O Claude tentou dividir, mas o plano veio quebrado, e ele acabou respondendo sozinho.',
      tip: 'O JSON do plano saiu inválido. As instruções de divisão podem estar longas demais; um exemplo pronto de plano ajuda o modelo a acertar o formato.',
    });
  }

  for (const p of list.filter((x) => x.outcome === 'falhou')) {
    const kind = kindOf(p.errors.at(-1) ?? '');
    problems.push({
      level: 'grave',
      text: `O pedaço "${p.title}" falhou em todas as ${p.attempts} tentativas (${[...new Set(p.executors)].join(', ') || 'ninguém pegou'}). Último motivo: ${p.errors.at(-1) ?? 'sem detalhe'}.`,
      tip: TIPS[kind],
    });
  }

  // Motivos de refação que se repetem, mesmo quando o pedaço acabou saindo.
  const retried = list.flatMap((p) => (p.outcome === 'feito' ? p.errors : []));
  const byKind = new Map<Kind, number>();
  for (const reason of retried) byKind.set(kindOf(reason), (byKind.get(kindOf(reason)) ?? 0) + 1);
  for (const [kind, count] of byKind) {
    problems.push({ level: 'atencao', text: `${count} ${count === 1 ? 'pedaço precisou' : 'pedaços precisaram'} ser refeitos por: ${kind === 'outro' ? 'erro do provedor' : kind}.`, tip: TIPS[kind] });
  }

  if (refused.length > 0) {
    const kinds = new Set(refused.map(kindOf));
    problems.push({
      level: 'grave',
      text: `${refused.length} ${refused.length === 1 ? 'arquivo foi recusado' : 'arquivos foram recusados'} na hora de juntar: ${refused.slice(0, 4).join('; ')}${refused.length > 4 ? '…' : ''}`,
      tip: [...kinds].map((k) => TIPS[k]).join(' '),
    });
  }

  if (conflicts > 0) {
    problems.push({
      level: 'atencao',
      text: `${conflicts} ${conflicts === 1 ? 'arquivo foi escrito' : 'arquivos foram escritos'} por mais de um pedaço.`,
      tip: 'Dois pedaços no mesmo arquivo obrigam o Claude a juntar na mão. O plano deve dar cada arquivo a um pedaço só, ou pedir trocas em trechos diferentes.',
    });
  }

  const last = checks.at(-1);
  if (last && !last.ok) {
    problems.push({
      level: 'grave',
      text: `A verificação (${last.command}) terminou falhando, mesmo depois dos consertos.`,
      tip: 'O código não fecha entre os pedaços. Quase sempre é contrato fraco: tipos e assinaturas precisam estar escritos no contrato, não deixados para cada executor decidir.',
    });
  } else if (checks.filter((c) => !c.ok).length > 0) {
    problems.push({
      level: 'atencao',
      text: `A verificação falhou ${checks.filter((c) => !c.ok).length} ${checks.filter((c) => !c.ok).length === 1 ? 'vez' : 'vezes'} antes de passar.`,
      tip: 'Cada falha custa um conserto. Se o erro é sempre do mesmo tipo (import, nome, tipo), o contrato do plano devia ter fixado isso.',
    });
  }
  if (checks.length === 0 && list.length > 0 && status !== 'falhou') {
    problems.push({
      level: 'atencao',
      text: 'Nenhuma verificação rodou: ninguém conferiu se o código compila antes da revisão.',
      tip: 'Ligue a verificação na tela do projeto (por exemplo, npm run check). É a checagem mais barata que existe: não gasta IA nenhuma.',
    });
  }

  if (redoRounds > 0) {
    problems.push({
      level: 'atencao',
      text: `A revisão devolveu pedaços ${redoRounds} ${redoRounds === 1 ? 'vez' : 'vezes'}.`,
      tip: 'Cada volta é mais uma revisão do Claude. Se o que ele critica é sempre parecido, a instrução e o critério de pronto do plano deviam ter dito isso desde o início.',
    });
  }

  if (reviewFixes >= 3) {
    problems.push({
      level: 'atencao',
      text: `O Claude reescreveu ${reviewFixes} arquivos na revisão.`,
      tip: 'Trabalho que a equipe deveria ter entregado. Ou os pedaços estão grandes e difíceis demais para os grátis, ou o contrato deixou decisões em aberto.',
    });
  }

  const totalInput = totals.smartInputChars + totals.workerInputChars;
  if (totals.smartCalls >= 4 || (totalInput > 20_000 && totals.smartInputChars / totalInput > 0.6)) {
    problems.push({
      level: 'atencao',
      text: `O Claude foi chamado ${totals.smartCalls} ${totals.smartCalls === 1 ? 'vez' : 'vezes'} e recebeu ${Math.round((totals.smartInputChars / Math.max(1, totalInput)) * 100)}% de todo o texto enviado às IAs.`,
      tip: 'A esteira está apoiada demais no Claude. As voltas e consertos acima mostram onde: cada problema resolvido antes da revisão é uma chamada a menos.',
    });
  }
  if (totals.smartReads >= 15) {
    problems.push({
      level: 'atencao',
      text: `O Claude abriu ${totals.smartReads} arquivos por conta própria.`,
      tip: 'Explorar o projeto gasta cota. O mapa do projeto (tela do projeto → Montar mapa) diz onde cada coisa mora e corta essa exploração.',
    });
  }

  return { totals, pieces: list, checks, refused, redoRounds, reviewFixes, problems };
}
