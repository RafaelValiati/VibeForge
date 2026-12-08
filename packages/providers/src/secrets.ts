import type { ProviderId } from '@vibeforge/shared';

/** Onde ficam as chaves de API. A implementação real usa o cofre do sistema operacional. */
export interface SecretStore {
  get(provider: ProviderId): Promise<string | null>;
  set(provider: ProviderId, value: string): Promise<void>;
  delete(provider: ProviderId): Promise<void>;
}

const SERVICE = 'vibeforge';
const account = (provider: ProviderId) => `${provider}:api-key`;

/** Cofre do sistema: Gerenciador de Credenciais no Windows, Keychain no macOS, Secret Service no Linux. */
export class KeyringSecretStore implements SecretStore {
  private async entry(provider: ProviderId) {
    const { AsyncEntry } = await import('@napi-rs/keyring');
    return new AsyncEntry(SERVICE, account(provider));
  }

  async get(provider: ProviderId): Promise<string | null> {
    return (await (await this.entry(provider)).getPassword()) ?? null;
  }

  async set(provider: ProviderId, value: string): Promise<void> {
    await (await this.entry(provider)).setPassword(value);
  }

  async delete(provider: ProviderId): Promise<void> {
    await (await this.entry(provider)).deletePassword();
  }
}

/** Guarda em memória. Usado nos testes e como último recurso quando não há cofre disponível. */
export class MemorySecretStore implements SecretStore {
  private readonly values = new Map<ProviderId, string>();

  async get(provider: ProviderId) {
    return this.values.get(provider) ?? null;
  }

  async set(provider: ProviderId, value: string) {
    this.values.set(provider, value);
  }

  async delete(provider: ProviderId) {
    this.values.delete(provider);
  }
}

/**
 * Para desenvolvimento: uma variável VIBEFORGE_<PROVEDOR>_API_KEY tem prioridade na leitura.
 * Gravação e remoção sempre vão para o cofre.
 */
export class EnvOverrideSecretStore implements SecretStore {
  constructor(
    private readonly inner: SecretStore,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  async get(provider: ProviderId) {
    const fromEnv = this.env[`VIBEFORGE_${provider.toUpperCase()}_API_KEY`]?.trim();
    return fromEnv ? fromEnv : this.inner.get(provider);
  }

  set(provider: ProviderId, value: string) {
    return this.inner.set(provider, value);
  }

  delete(provider: ProviderId) {
    return this.inner.delete(provider);
  }
}
