import type { AccessionReference } from '../reference.js';
import type { ProviderContext } from '../provider-model.js';
import { siteFor } from './sites.js';

/** Pins the site, release, organism, and mitochondrial policy used for reference identity and downloads. */
export type VeupathdbGenomeDownloadParameters = {
  site: string;
  release: number;
  organism_abbreviation: string;
  exclude_mitochondrial?: true;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parameters(value: unknown): VeupathdbGenomeDownloadParameters {
  if (
    !isRecord(value) ||
    Object.keys(value).some(
      key => !['site', 'release', 'organism_abbreviation', 'exclude_mitochondrial'].includes(key),
    ) ||
    (value.exclude_mitochondrial !== undefined && value.exclude_mitochondrial !== true) ||
    typeof value.site !== 'string' ||
    !Number.isSafeInteger(value.release) ||
    Number(value.release) < 1 ||
    typeof value.organism_abbreviation !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value.organism_abbreviation) ||
    value.organism_abbreviation.endsWith('__nuclear')
  ) {
    throw new Error('Invalid VEuPathDB site, pinned release, or organism abbreviation.');
  }
  siteFor(value.site);
  return {
    site: value.site,
    release: value.release as number,
    organism_abbreviation: value.organism_abbreviation,
    ...(value.exclude_mitochondrial === true ? { exclude_mitochondrial: true as const } : {}),
  };
}

export function referenceFor(params: VeupathdbGenomeDownloadParameters): AccessionReference {
  return {
    source: 'veupathdb',
    id: `${params.site}-${params.release}_${params.organism_abbreviation}${params.exclude_mitochondrial ? '__nuclear' : ''}`,
    parameters: { ...params },
  };
}

export function validateReference(id: string, value: unknown): AccessionReference {
  const reference = referenceFor(parameters(value));
  if (reference.id !== id) {
    throw new Error('VEuPathDB parameters do not match the canonical genome ID.');
  }
  return reference;
}

export async function resolveExact(
  id: string,
  context: ProviderContext,
): Promise<AccessionReference> {
  context.signal.throwIfAborted();
  const nuclear = id.trim().endsWith('__nuclear');
  const match = /^([A-Za-z]+DB)-([1-9]\d*)_([A-Za-z0-9][A-Za-z0-9_.-]*)$/.exec(
    nuclear ? id.trim().slice(0, -9) : id.trim(),
  );
  if (!match) {
    throw new Error(
      'Enter a pinned ID such as <site>-<release>_<organism abbreviation>, or search by organism name.',
    );
  }
  const params = parameters({
    site: match[1],
    release: Number(match[2]),
    organism_abbreviation: match[3],
    ...(nuclear ? { exclude_mitochondrial: true } : {}),
  });
  if (context.site !== undefined && params.site !== context.site) {
    throw new Error('The pinned ID belongs to another site. Change the selected site first.');
  }
  return referenceFor(params);
}
