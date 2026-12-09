import { describe, expect, it } from 'vitest';
import { chooseModel, pickExecutors } from '../src/model-choice.js';

describe('chooseModel', () => {
  it('tarefa leve vai no modelo mais rápido da IA, não no mais forte', () => {
    const pick = chooseModel(
      { provider: 'groq', models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] },
      'leve',
    );
    expect(pick.model).toBe('llama-3.1-8b-instant');
  });

  it('tarefa forte sobe para o modelo capaz da mesma IA', () => {
    const pick = chooseModel(
      { provider: 'gemini', models: ['gemini-3.8-flash', 'gemini-3-pro'] },
      'forte',
    );
    expect(pick.model).toBe('gemini-3-pro');
  });

  it('pedido de interface vai no especialista, qualquer que seja o peso', () => {
    const pick = chooseModel({ provider: 'v0', models: ['v0-1.5-sm', 'v0-1.5-md'] }, 'leve', 'frontend');
    expect(pick.reason).toBe('especialista em frontend');
    expect(pick.model).toMatch(/^v0-/);
  });

  it('entre IAs do mesmo pedido, só a que tem a habilidade atende a interface', () => {
    const pick = chooseModel({ provider: 'groq', models: ['llama-3.1-8b-instant'] }, 'media', 'frontend');
    // O Groq não é especialista em interface: cai na regra normal de peso, sem fingir que é.
    expect(pick.reason).not.toMatch(/especialista/);
  });

  it('quando nenhum modelo alcança, tenta com o mais forte em vez de desistir', () => {
    const pick = chooseModel({ provider: 'groq', models: ['llama-3.1-8b-instant'] }, 'forte');
    expect(pick.model).toBe('llama-3.1-8b-instant');
    expect(pick.reason).toMatch(/mais forte que ela tem/);
  });

  it('um modelo só: é ele, sem drama', () => {
    expect(chooseModel({ provider: 'gemini', models: ['gemini-3.8-flash'] }, 'media').model).toBe('gemini-3.8-flash');
  });

  it('sem modelo configurado, avisa em vez de escolher errado', () => {
    expect(() => chooseModel({ provider: 'groq', models: [] }, 'leve')).toThrow(/Nenhum modelo configurado/);
  });
});

describe('pickExecutors', () => {
  it('um executor por IA, cada um no modelo certo para o peso', () => {
    const picks = pickExecutors(
      [
        { provider: 'groq', models: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile'] },
        { provider: 'gemini', models: ['gemini-3.8-flash', 'gemini-3-pro'] },
      ],
      'media',
    );
    expect(picks.map((p) => p.provider)).toEqual(['groq', 'gemini']);
    // Nenhuma IA aparece duas vezes: cada uma cuida de um pedaço por vez.
    expect(new Set(picks.map((p) => p.provider)).size).toBe(2);
  });

  it('ignora IA sem modelo em vez de quebrar a rodada', () => {
    const picks = pickExecutors(
      [
        { provider: 'groq', models: [] },
        { provider: 'gemini', models: ['gemini-3.8-flash'] },
      ],
      'leve',
    );
    expect(picks).toHaveLength(1);
  });
});
