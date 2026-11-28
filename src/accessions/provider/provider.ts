import { fileKinds, type FileKind } from './artifacts.js';
import type { AccessionReference } from './reference.js';
import type { AccessionProvider, ProviderField } from './provider-model.js';

export class GenomeProviderRegistry {
  private readonly providers = new Map<string, AccessionProvider>();

  constructor(providers: readonly AccessionProvider[] = []) {
    for (const provider of providers) {
      this.register(provider);
    }
  }

  register(provider: AccessionProvider): void {
    if (
      !/^[a-z][a-z0-9-]*$/.test(provider.id) ||
      !/^[a-z][a-z0-9-]*$/.test(provider.cacheDirectory)
    ) {
      throw new Error('Invalid provider or cache directory ID.');
    }
    if (
      this.has(provider.id) ||
      this.list().some(other => other.cacheDirectory === provider.cacheDirectory)
    ) {
      throw new Error('Duplicate provider or cache directory.');
    }
    const artifacts = new Set<FileKind>();
    for (const artifact of provider.artifacts) {
      if (
        !fileKinds.includes(artifact.kind) ||
        !artifact.label.trim() ||
        artifacts.has(artifact.kind)
      ) {
        throw new Error('Invalid or duplicate provider artifact.');
      }
      artifacts.add(artifact.kind);
    }
    if (artifacts.size === 0) {
      throw new Error('A genome provider must declare downloadable artifacts.');
    }
    if (
      provider.sites &&
      (provider.sites.length === 0 ||
        new Set(provider.sites.map(site => site.id)).size !== provider.sites.length ||
        provider.sites.some(site => !/^[A-Za-z][A-Za-z0-9-]*$/.test(site.id) || !site.label.trim()))
    ) {
      throw new Error('Invalid provider discovery sites.');
    }
    const fields = new Set<string>();
    for (const field of provider.fields) {
      if (
        !/^[a-z][a-z0-9-]*$/.test(field.id) ||
        field.kind !== 'secret' ||
        typeof field.required !== 'boolean' ||
        fields.has(field.id)
      ) {
        throw new Error('Invalid or duplicate provider setup field.');
      }
      fields.add(field.id);
    }
    this.providers.set(provider.id, provider);
  }

  list(): AccessionProvider[] {
    return [...this.providers.values()];
  }

  has(id: string): boolean {
    return this.providers.has(id);
  }

  getProvider(id: string): AccessionProvider {
    const provider = this.providers.get(id);
    if (!provider) {
      throw new Error('Unknown genome provider.');
    }
    return provider;
  }

  validateReference(value: unknown): AccessionReference {
    if (
      typeof value !== 'object' ||
      value === null ||
      !('source' in value) ||
      !('id' in value) ||
      !('parameters' in value) ||
      typeof value.source !== 'string' ||
      typeof value.id !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value.id)
    ) {
      throw new Error(
        'Invalid genome reference: source, safe canonical id, and parameters are required.',
      );
    }
    const result = this.getProvider(value.source).validateReference(value.id, value.parameters);
    if (result.source !== value.source || result.id !== value.id) {
      throw new Error('Genome reference is not canonical.');
    }
    return result;
  }
}

export function missingProviderFields(
  provider: AccessionProvider,
  secrets: Readonly<Record<string, string>>,
): ProviderField[] {
  return provider.fields.filter(field => field.required && !secrets[field.id]?.trim());
}
