import type { AccessionReference } from '../reference.js';
import type { GenomeResult, ProviderContext } from '../provider-model.js';
import {
  type VeupathdbOrganismMetadata,
  metadata,
  reportedNumber,
  reportedText,
} from './metadata.js';
import { siteFor } from './sites.js';
import { parameters, referenceFor, validateReference } from './reference.js';
import { json } from './request.js';

/** Pairs a canonical genome reference with its facts from current-release organism discovery. */
type VeupathdbDiscoveredGenome = {
  reference: AccessionReference;
  metadata: VeupathdbOrganismMetadata;
};

/** Complete organism listing for one release, checked for release changes during pagination. */
type VeupathdbReleaseDiscovery = {
  release: number;
  entries: VeupathdbDiscoveredGenome[];
};

const organismAttributes = [
  'primary_key',
  'name_for_filenames',
  'project_id',
  'genome_version',
  'strain',
  'species',
  'ncbi_tax_id',
  'annotation_version',
  'contigCount',
  'supercontigCount',
  'chromosomeCount',
  'megabps',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Current-release discovery is bounded and name-filtered locally, not a gene text search. */
async function discover(context: ProviderContext): Promise<VeupathdbReleaseDiscovery> {
  const site = siteFor(context.site);
  const base = `https://${site.host}/a/service`;
  const root = await json(base, context);
  if (
    !isRecord(root) ||
    root.projectId !== site.id ||
    typeof root.buildNumber !== 'string' ||
    !/^[1-9]\d*$/.test(root.buildNumber)
  ) {
    throw new Error('VEuPathDB service did not identify the selected site and release.');
  }
  const release = Number(root.buildNumber);
  if (!Number.isSafeInteger(release)) {
    throw new Error('Invalid VEuPathDB service release.');
  }
  const entries: VeupathdbDiscoveredGenome[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  do {
    const url = new URL(`${base}/record-types/organism/searches/GenomeDataTypes/reports/standard`);
    url.searchParams.set(
      'reportConfig',
      JSON.stringify({
        attributes: organismAttributes,
        tables: [],
        attributeFormat: 'text',
        pagination: { offset: entries.length, numRecords: 200 },
        sorting: [{ attributeName: 'primary_key', direction: 'ASC' }],
      }),
    );
    const page = await json(url.href, context);
    if (
      !isRecord(page) ||
      !isRecord(page.meta) ||
      !Array.isArray(page.records) ||
      !Number.isSafeInteger(page.meta.totalCount) ||
      Number(page.meta.totalCount) < 0 ||
      page.meta.responseCount !== page.records.length ||
      page.records.length > 200 ||
      (total !== undefined && total !== page.meta.totalCount)
    ) {
      throw new Error('VEuPathDB returned an inconsistent organism listing. Retry discovery.');
    }
    total = page.meta.totalCount as number;
    if (
      (page.records.length === 0 && entries.length < total) ||
      entries.length + page.records.length > total
    ) {
      throw new Error('VEuPathDB returned an incomplete organism listing.');
    }
    for (const record of page.records) {
      if (
        !isRecord(record) ||
        !isRecord(record.attributes) ||
        !Array.isArray(record.id) ||
        !Array.isArray(record.tableErrors) ||
        record.tableErrors.length
      ) {
        throw new Error('Invalid VEuPathDB organism record.');
      }
      const attr = record.attributes;
      const organismId = record.id.find((id: unknown) => isRecord(id) && id.name === 'source_id');
      const project = record.id.find((id: unknown) => isRecord(id) && id.name === 'project_id');
      if (
        !isRecord(organismId) ||
        typeof organismId.value !== 'string' ||
        !isRecord(project) ||
        project.value !== site.id ||
        attr.project_id !== site.id ||
        typeof attr.primary_key !== 'string' ||
        !attr.primary_key.trim()
      ) {
        throw new Error('VEuPathDB organism identity does not match the selected site.');
      }
      const params = parameters({
        site: site.id,
        release,
        organism_abbreviation: attr.name_for_filenames,
      });
      const reference = referenceFor(params);
      if (seen.has(reference.id)) {
        throw new Error('VEuPathDB returned duplicate organisms across discovery pages.');
      }
      seen.add(reference.id);
      const taxId = reportedNumber(attr.ncbi_tax_id);
      const optional = {
        assembly: reportedText(attr.genome_version),
        strain: reportedText(attr.strain),
        species: reportedText(attr.species),
        annotation_version: reportedText(attr.annotation_version),
        tax_id: taxId && taxId > 0 ? taxId : undefined,
        number_of_contigs: reportedNumber(attr.contigCount),
        supercontig_count: reportedNumber(attr.supercontigCount),
        chromosome_count: reportedNumber(attr.chromosomeCount),
        megabps: reportedNumber(attr.megabps, false),
      };
      entries.push({
        reference,
        metadata: metadata({
          ...params,
          organism: reportedText(attr.primary_key),
          organism_id: organismId.value,
          ...Object.fromEntries(
            Object.entries(optional).filter(([, value]) => value !== undefined),
          ),
          retrieved_at: new Date().toISOString(),
        })!,
      });
    }
  } while (entries.length < total);
  const after = await json(base, context);
  if (!isRecord(after) || after.projectId !== site.id || after.buildNumber !== String(release)) {
    throw new Error('VEuPathDB changed release during discovery. Retry.');
  }
  return { release, entries };
}

export async function search(query: string, context: ProviderContext): Promise<GenomeResult[]> {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    throw new Error('Enter an organism name, ID, or abbreviation to search.');
  }
  const { entries } = await discover(context);
  return entries
    .filter(({ reference, metadata }) =>
      words.every(word =>
        `${metadata.organism} ${metadata.organism_id} ${reference.id}`.toLowerCase().includes(word),
      ),
    )
    .map(({ reference, metadata }) => ({
      reference,
      summary: `${metadata.organism} · ${reference.id}${metadata.assembly ? ` · ${metadata.assembly}` : ''}`,
    }));
}

export async function lookupMetadata(
  reference: AccessionReference,
  context: ProviderContext,
): Promise<VeupathdbOrganismMetadata> {
  const params = parameters(validateReference(reference.id, reference.parameters).parameters);
  const found = await discover({ ...context, site: params.site });
  // Current organism facts must never be represented as historical-release metadata.
  if (found.release !== params.release) {
    return {
      site: params.site,
      release: params.release,
      organism_abbreviation: params.organism_abbreviation,
    };
  }
  const entry = found.entries.find(
    entry => entry.metadata.organism_abbreviation === params.organism_abbreviation,
  );
  if (!entry) {
    throw new Error('The organism is not present in the selected site release.');
  }
  return entry.metadata;
}
