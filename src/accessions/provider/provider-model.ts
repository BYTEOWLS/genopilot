import type { GenomeMetadata } from '../metadata.js';
import type { AccessionReference } from './reference.js';
import type { FileKind, GenomeArtifact } from './artifacts.js';
import type { DownloadFacts, GenomeDownloadProgress } from './download.js';

/** Credential field rendered by provider setup and stored outside catalogs. */
export type ProviderField = {
  id: string;
  label: string;
  kind: 'secret';
  required: boolean;
};

/** Request-scoped credentials, cancellation, transport, and progress reporting. */
export type ProviderContext = {
  signal: AbortSignal;
  secrets: Readonly<Record<string, string>>;
  fetchImpl?: typeof fetch;
  onProgress?: (progress: GenomeDownloadProgress) => void;
  /** Provider-declared discovery site; credentials remain separate. */
  site?: string;
};

/** Selectable discovery result; selecting it does not start a download. */
export type GenomeResult = {
  reference: AccessionReference;
  summary: string;
};

/** Provider-owned identity, validation, metadata, discovery, and staged downloads. */
export interface AccessionProvider {
  id: string;
  label: string;
  description: string;
  cacheDirectory: string;
  fields: readonly ProviderField[];
  /** The page where users create or copy their API key. */
  keyPageUrl?: string;
  artifacts: readonly GenomeArtifact[];
  /** Nonsecret choices become part of the canonical reference and cache identity. */
  downloadOptions?: readonly {
    id: string;
    label: string;
    description: string;
    defaultValue: boolean;
    checked(reference: AccessionReference): boolean;
    apply(reference: AccessionReference, checked: boolean): AccessionReference;
  }[];
  sites?: readonly {
    id: string;
    label: string;
    description?: string;
  }[];
  validateReference(id: string, parameters: unknown): AccessionReference;
  validateMetadata(metadata: unknown): void;
  metadataSummary(metadata: unknown): string;
  downloadSummary?(facts: Record<string, unknown>): string | undefined;
  /** Map validated provider facts into the shared genome contract, including unavailable facts. */
  mapMetadata(metadata: unknown, reference?: AccessionReference): GenomeMetadata;
  resolveExact(id: string, context: ProviderContext): Promise<AccessionReference>;
  download(
    reference: AccessionReference,
    kinds: readonly FileKind[],
    stagingDirectory: string,
    context: ProviderContext,
  ): Promise<DownloadFacts>;
  lookupMetadata?(reference: AccessionReference, context: ProviderContext): Promise<unknown>;
  search?(query: string, context: ProviderContext): Promise<GenomeResult[]>;
  browse?(context: ProviderContext): Promise<GenomeResult[]>;
}
