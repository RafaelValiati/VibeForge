import type { ProviderId, Skill } from '@vibeforge/shared';
import { profileFor } from './team.js';

/**
 * O peso de uma tarefa, que decide qual modelo da IA atende.
 *
 * - `leve`: mexer em texto, renomear, preencher o óbvio. O modelo mais rápido resolve.
 * - `media`: escrever uma função já especificada, um teste de caso definido.
 * - `forte`: decidir arquitetura, achar a causa de um bug, revisar o trabalho dos outros.
 */
export type Weight = 'leve' | 'media' | 'forte';

export interface ModelRoster {
  provider: ProviderId;
  /** O principal primeiro; os extras depois. Nunca vazio. */
  models: string[];
}

export interface ModelPick {
  provider: ProviderId;
  model: string;
  /** Em linguagem simples, por que este modelo e não outro da mesma IA. */
  reason: string;
}

const WEIGHT_FLOOR: Record<Weight, number> = { leve: 1, media: 3, forte: 4 };

/**
 * Escolhe qual modelo de uma IA atende a tarefa.
 *
 * A regra é "o mais barato que dá conta", não "o melhor disponível": tarefa leve
 * num modelo forte é cota queimada sem ganho nenhum. Quando nenhum modelo alcança
 * o piso pedido, vai o mais forte que existir — melhor tentar do que não tentar.
 */
export function chooseModel(roster: ModelRoster, weight: Weight, skill?: Skill): ModelPick {
  const models = roster.models.filter((m) => m.trim() !== '');
  if (models.length === 0) throw new Error(`Nenhum modelo configurado em ${roster.provider}.`);

  const graded = models.map((model) => ({ model, profile: profileFor(roster.provider, model) }));

  if (skill) {
    const specialists = graded.filter((g) => g.profile.skills.includes(skill));
    if (specialists.length > 0) {
      const best = [...specialists].sort((a, b) => b.profile.strength - a.profile.strength)[0]!;
      return { provider: roster.provider, model: best.model, reason: `especialista em ${skill}` };
    }
  }

  const floor = WEIGHT_FLOOR[weight];
  // O mais rápido que ainda alcança o piso de capacidade pedido.
  const enough = graded
    .filter((g) => g.profile.strength >= floor)
    .sort((a, b) => b.profile.speed - a.profile.speed || a.profile.strength - b.profile.strength);

  if (enough.length > 0) {
    const pick = enough[0]!;
    return {
      provider: roster.provider,
      model: pick.model,
      reason:
        weight === 'leve'
          ? 'tarefa simples: o modelo mais rápido resolve'
          : `tarefa ${weight}: o mais rápido que dá conta (${pick.profile.family})`,
    };
  }

  const strongest = [...graded].sort((a, b) => b.profile.strength - a.profile.strength)[0]!;
  return {
    provider: roster.provider,
    model: strongest.model,
    reason: `nenhum modelo desta IA alcança uma tarefa ${weight}; vai o mais forte que ela tem (${strongest.profile.family})`,
  };
}

/**
 * Monta a lista de executores para o despachante, um por IA, já com o modelo certo
 * para o peso da tarefa. Uma IA por vaga: é assim que o teto por minuto é respeitado.
 */
export function pickExecutors(rosters: ModelRoster[], weight: Weight, skill?: Skill): ModelPick[] {
  return rosters.filter((r) => r.models.length > 0).map((r) => chooseModel(r, weight, skill));
}
