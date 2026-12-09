import type { AccessionProvider } from '../provider-model.js';
import { veupathdbSites } from './sites.js';
import { parameters, referenceFor, validateReference, resolveExact } from './reference.js';
import { metadata, metadataSummary, mapMetadata } from './metadata.js';
import { search, lookupMetadata } from './discovery.js';
import { download, downloadSummary } from './download.js';

export { veupathdbSites } from './sites.js';

export const veupathdbProvider: AccessionProvider = {
  id: 'veupathdb',
  label: 'VEuPathDB',
  description: 'Whole-genome downloads and current-release organism search.',
  cacheDirectory: 'veupathdb-accessions-cache',
  keyPageUrl: 'https://fungidb.org/fungidb/app/user/profile#serviceAccess',
  fields: [{ id: 'api-key', label: 'API key', kind: 'secret', required: true }],
  sites: veupathdbSites,
  artifacts: [
    { kind: 'fasta', label: 'Genome sequence (FASTA)' },
    { kind: 'gff3', label: 'Genome annotation (GFF3)' },
    { kind: 'proteins', label: 'Annotated proteins (FASTA)' },
    { kind: 'transcripts', label: 'Annotated transcripts (FASTA)' },
    { kind: 'cds', label: 'Annotated CDS (FASTA)' },
  ],
  downloadOptions: [
    {
      id: 'include-mitochondrial',
      label: 'Include mitochondrial sequences',
      defaultValue: false,
      description:
        'When unchecked, explicitly labeled mitochondrial sequences and their annotations are excluded from genomic FASTA/GFF3. Other artifacts remain whole-genome; unclassified sequences are retained.',
      checked: reference => !parameters(reference.parameters).exclude_mitochondrial,
      apply(reference, checked) {
        const { exclude_mitochondrial: _excluded, ...base } = parameters(
          validateReference(reference.id, reference.parameters).parameters,
        );
        return referenceFor({
          ...base,
          ...(!checked ? { exclude_mitochondrial: true as const } : {}),
        });
      },
    },
  ],
  validateReference,
  validateMetadata(value) {
    metadata(value);
  },
  downloadSummary,
  metadataSummary,
  mapMetadata,
  resolveExact,
  search,
  lookupMetadata,
  download,
};
