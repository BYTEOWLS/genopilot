import type { ArtifactPaths } from './artifacts.js';

/** Actual transfer bytes or the current cache-publication stage. */
export type GenomeDownloadProgress =
  | {
      phase: 'requesting' | 'extracting' | 'verifying' | 'publishing';
    }
  | {
      phase: 'downloading';
      bytes: number;
      total?: number;
    };

/** Staged download contents and provenance, verified by the cache before publication. */
export type DownloadFacts = {
  files: ArtifactPaths;
  /** Byte-identical evidence for derived artifacts, under original/<artifact filename>. */
  originals?: ArtifactPaths;
  metadata: unknown;
  facts: Record<string, unknown>;
  annotation: 'available' | 'unavailable' | 'not-requested';
};
