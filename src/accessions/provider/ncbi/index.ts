import type { AccessionProvider } from '../provider-model.js';
import { validateReference, resolveExact } from './reference.js';
import { ncbiMetadata, metadataSummary, mapMetadata } from './metadata.js';
import { lookupMetadata } from './metadata-fetch.js';
import { download } from './download.js';

export { ncbiMetadata } from './metadata.js';

export const ncbiProvider: AccessionProvider = {
  id: 'ncbi',
  label: 'NCBI',
  description: 'Versioned genome assemblies from NCBI Datasets.',
  cacheDirectory: 'ncbi-accessions-cache',
  keyPageUrl: 'https://www.ncbi.nlm.nih.gov/account/settings/',
  fields: [{ id: 'api-key', label: 'API key', kind: 'secret', required: false }],
  artifacts: [
    { kind: 'fasta', label: 'Genome sequence (FASTA)' },
    { kind: 'gff3', label: 'Genome annotation (GFF3)' },
    { kind: 'proteins', label: 'Annotated proteins (FASTA)' },
  ],
  validateReference,
  validateMetadata(value) {
    ncbiMetadata(value);
  },
  metadataSummary,
  mapMetadata,
  resolveExact,
  lookupMetadata,
  download,
};
