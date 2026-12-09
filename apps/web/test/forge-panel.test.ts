import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@vibeforge/shared';
import { latestPlan } from '../src/components/ForgePanel';

const msg = (role: 'user' | 'assistant', content: string): ChatMessage => ({
  id: Math.random().toString(),
  conversationId: 'c',
  role,
  content,
  provider: null,
  model: null,
  tier: null,
  attachments: [],
  routeReason: null,
  createdAt: 0,
});

describe('latestPlan', () => {
  it('pega a lista numerada da resposta mais recente, sem markdown', () => {
    const plan = latestPlan([
      msg('assistant', '1. velho\n2. plano'),
      msg('user', '1. lista do usuário\n2. não conta'),
      msg('assistant', 'Assim:\n\n1. **Cadastro** de receitas\n2) Busca por [ingrediente](http://x)\n3. `Lista` de compras'),
    ]);
    expect(plan).toEqual(['Cadastro de receitas', 'Busca por ingrediente', 'Lista de compras']);
  });

  it('ignora respostas com menos de dois itens', () => {
    expect(latestPlan([msg('assistant', '1. só um item')])).toEqual([]);
  });
});
