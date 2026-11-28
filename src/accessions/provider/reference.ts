/** Canonical provider identity and pinned, nonsecret download parameters. */
export type AccessionReference = {
  source: string;
  id: string;
  parameters: Record<string, unknown>;
};

export function referenceKey(reference: Pick<AccessionReference, 'source' | 'id'>): string {
  return JSON.stringify([reference.source, reference.id]);
}

export function sameReference(
  left: Pick<AccessionReference, 'source' | 'id'>,
  right: Pick<AccessionReference, 'source' | 'id'>,
): boolean {
  return left.source === right.source && left.id === right.id;
}
