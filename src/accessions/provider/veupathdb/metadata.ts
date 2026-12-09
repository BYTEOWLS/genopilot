import { emptyGenomeMetadata, type GenomeAttribute, type GenomeMetadata } from '../../metadata.js';
import type { AccessionReference } from '../reference.js';
import { preparationDescription } from './normalization.js';
import { siteFor } from './sites.js';
import { parameters, type VeupathdbGenomeDownloadParameters } from './reference.js';

/** Provider-reported organism facts persisted in catalogs and cache records; absent facts stay absent. */
export type VeupathdbOrganismMetadata = VeupathdbGenomeDownloadParameters & {
  organism?: string;
  organism_id?: string;
  assembly?: string;
  strain?: string;
  species?: string;
  annotation_version?: string;
  tax_id?: number;
  number_of_contigs?: number;
  supercontig_count?: number;
  chromosome_count?: number;
  megabps?: number;
  retrieved_at?: string;
};

const textFields = [
  'organism',
  'organism_id',
  'assembly',
  'strain',
  'species',
  'annotation_version',
  'retrieved_at',
] as const;

const numberFields = [
  'tax_id',
  'number_of_contigs',
  'supercontig_count',
  'chromosome_count',
  'megabps',
] as const;

const fields = ['site', 'release', 'organism_abbreviation', ...textFields, ...numberFields];

export function reportedText(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return text && !/^(?:N\/A|null|not available|not provided|-)$/i.test(text) ? text : undefined;
}

export function reportedNumber(value: unknown, integer = true): number | undefined {
  const number =
    typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof number === 'number' &&
    Number.isFinite(number) &&
    number >= 0 &&
    (!integer || Number.isSafeInteger(number))
    ? number
    : undefined;
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function metadata(value: unknown): VeupathdbOrganismMetadata | null {
  if (value === null) {
    return null;
  }
  if (!isRecord(value) || Object.keys(value).some(key => !fields.includes(key))) {
    throw new Error('Invalid VEuPathDB metadata.');
  }
  const params = parameters(
    Object.fromEntries(['site', 'release', 'organism_abbreviation'].map(key => [key, value[key]])),
  );
  for (const key of textFields) {
    if (value[key] !== undefined && reportedText(value[key]) !== value[key]) {
      throw new Error('Invalid VEuPathDB metadata field.');
    }
  }
  for (const key of numberFields) {
    if (
      value[key] !== undefined &&
      (typeof value[key] !== 'number' ||
        reportedNumber(value[key], key !== 'megabps') === undefined ||
        (key === 'tax_id' && Number(value[key]) < 1))
    ) {
      throw new Error('Invalid VEuPathDB numeric metadata field.');
    }
  }
  if (
    value.retrieved_at !== undefined &&
    (typeof value.retrieved_at !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value.retrieved_at) ||
      Number.isNaN(Date.parse(value.retrieved_at)))
  ) {
    throw new Error('Invalid VEuPathDB retrieval timestamp.');
  }
  return { ...value, ...params } as VeupathdbOrganismMetadata;
}

export function metadataSummary(value: unknown): string {
  const facts = metadata(value);
  return facts
    ? [
        facts.organism ?? facts.organism_abbreviation,
        facts.site,
        `release ${facts.release}`,
        facts.assembly,
      ]
        .filter(Boolean)
        .join(' · ')
    : 'metadata not retrieved';
}

export function mapMetadata(value: unknown, reference?: AccessionReference): GenomeMetadata {
  const facts = metadata(value);
  const site = reference ? parameters(reference.parameters).site : facts?.site;
  const preparation: GenomeAttribute[] = site ? [{
    id: 'annotation_preparation',
    label: 'Annotation on download',
    value: preparationDescription(siteFor(site).annotationPolicy),
  }] : [];
  if (!facts) {
    return {
      ...emptyGenomeMetadata(),
      provider_attributes: preparation,
    };
  }
  const custom: [string, string, string | number | undefined][] = [
    ['site', 'Site', facts.site],
    ['release', 'Database release', facts.release],
    ['organism_abbreviation', 'File abbreviation', facts.organism_abbreviation],
    ['organism_id', 'Organism record', facts.organism_id],
    ['species', 'Species', facts.species],
    ['assembly', 'Genome version / assembly ID', facts.assembly],
    ['annotation_version', 'Annotation version', facts.annotation_version],
    ['chromosome_count', 'Chromosomes', facts.chromosome_count],
    ['supercontig_count', 'Supercontigs', facts.supercontig_count],
    ['megabps', 'Reported genome size (Mb)', facts.megabps],
  ];
  return {
    assembly: {
      ...(facts.organism ? { organism: facts.organism } : {}),
      ...(facts.tax_id ? { tax_id: facts.tax_id } : {}),
      ...(facts.strain ? { strain: facts.strain } : {}),
    },
    statistics:
      facts.number_of_contigs === undefined ? {} : { number_of_contigs: facts.number_of_contigs },
    provider_attributes: [
      ...preparation,
      ...custom
        .filter((row): row is [string, string, string | number] => row[2] !== undefined)
        .map(([id, label, value]): GenomeAttribute => ({
          id,
          label,
          value,
        })),
    ],
    ...(facts.retrieved_at
      ? { retrieved_at: facts.retrieved_at, retrieval_source: `${facts.site} organism report` }
      : {}),
  };
}
