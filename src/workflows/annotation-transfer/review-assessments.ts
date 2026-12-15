import type {Document} from '../../docs/documents.js';
import {inlineText} from '../../docs/markdown.js';

export const variationOptions = ['SNV', 'MNV', 'insertion', 'deletion', 'duplication', 'inversion', 'translocation', 'other', 'uncertain'] as const;
export const molecularOptions = [
  'synonymous', 'missense', 'frameshift', 'in_frame_insertion', 'in_frame_deletion',
  'start_lost', 'stop_gained', 'stop_lost', 'splice_related', 'other', 'uncertain',
] as const;
export const functionalOptions = [
  'not_assessed', 'likely_preserved', 'possibly_altered', 'predicted_partial_loss_of_function', 'predicted_loss_of_function', 'uncertain',
] as const;

/** Gene-level findings, not individual events or automatic consequences of a verdict. */
export type ReviewAssessments = {
  genomic: readonly (typeof variationOptions[number])[];
  molecular: readonly (typeof molecularOptions[number])[];
  functional: typeof functionalOptions[number];
};

export const emptyAssessments: ReviewAssessments = {
  genomic: [],
  molecular: [],
  functional: 'not_assessed',
};

function validSelection(value: unknown, options: readonly string[]): boolean {
  return Array.isArray(value) && new Set(value).size === value.length && value.every(item => options.includes(item));
}

export function validAssessments(value: unknown): value is ReviewAssessments {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const fields = value as ReviewAssessments;
  return validSelection(fields.genomic, variationOptions) && validSelection(fields.molecular, molecularOptions) &&
    functionalOptions.includes(fields.functional);
}

export function assessmentLabel(value: string): string {
  return value.replace('in_frame', 'in-frame').replace('splice_related', 'splice-related').replaceAll('_', ' ');
}

/** Use the results guide's tables so inline explanations and Help stay identical. */
export function optionExplanation(documents: readonly Document[], field: string, option: string): string | undefined {
  const blocks = documents.find(document => document.id === 'results')?.blocks ?? [];
  for (const block of blocks) {
    if (block.kind !== 'table' || inlineText(block.header[0] ?? []) !== field) {
      continue;
    }
    const row = block.rows.find(cells => inlineText(cells[0] ?? []).toLowerCase() === option.toLowerCase());
    if (row?.[1]) {
      return inlineText(row[1]);
    }
  }
  return undefined;
}

export function assessmentFacts(fields: ReviewAssessments) {
  return [
    {
      id: 'review.genomic',
      label: 'Genomic variation',
      value: fields.genomic.map(assessmentLabel).join(', ') || '—',
    },
    {
      id: 'review.molecular',
      label: 'Molecular consequence',
      value: fields.molecular.map(assessmentLabel).join(', ') || '—',
    },
    {
      id: 'review.functional',
      label: 'Functional consequence',
      value: assessmentLabel(fields.functional),
    },
  ];
}
