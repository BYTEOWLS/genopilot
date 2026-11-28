import {
  isVersionedAssemblyAccession,
  normalizeAccession,
  ncbiAccessionFormatMessage,
} from './accession.js';
import type { AccessionReference } from '../reference.js';
import type { ProviderContext } from '../provider-model.js';

export function validateReference(id: string, parameters: unknown): AccessionReference {
  if (!isVersionedAssemblyAccession(id)) {
    throw new Error(ncbiAccessionFormatMessage);
  }
  if (
    typeof parameters !== 'object' ||
    parameters === null ||
    Array.isArray(parameters) ||
    Object.keys(parameters).length !== 0
  ) {
    throw new Error('NCBI parameters must be an empty mapping.');
  }
  return { source: 'ncbi', id, parameters: {} };
}

export async function resolveExact(
  id: string,
  context: ProviderContext,
): Promise<AccessionReference> {
  context.signal.throwIfAborted();
  return validateReference(normalizeAccession(id), {});
}
