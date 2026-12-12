import {join} from 'node:path';
import {testMachine} from '../machine.js';

/** A valid, synthetic annotation-transfer result shared by the result and comparison tests. */
export const reports = {
  feature_transfer: 'results/feature-transfer.tsv',
  sequence_evidence: 'results/sequences/index.json',
  aggregated_metrics: 'results/metrics.json',
  completion_summary: 'results/summary.json',
  validation: 'results/validation.json',
  target_unresolved_bed: 'results/target-unresolved.bed',
};

export const evidencePaths = {
  raw_gff3: 'results/annotation/lifton.raw.gff3',
  lifton_diagnostics: 'results/annotation/lifton_output',
  run_manifest: 'results/annotation/lifton_output/run_manifest.json',
  completeness_by_feature_type: 'results/annotation/lifton_output/stats/completeness_by_feature_type.txt',
  mapped_features: 'results/annotation/lifton_output/stats/mapped_feature.txt',
  mapped_transcripts: 'results/annotation/lifton_output/stats/mapped_transcript.txt',
  unmapped_features: 'results/annotation/lifton_output/stats/unmapped_features.txt',
  extra_copy_features: 'results/annotation/lifton_output/stats/extra_copy_features.txt',
  selected_feature_types: 'results/annotation/lifton_output/intermediate_files/auto_feature_types.txt',
};

export const proteins = {
  minimum_protein_identity_percent: 99,
  rated_genes: 2,
  genes_by_category: {unmapped: 1, lost: 0, disrupted: 1, inframe_indel: 0, substitutions: 0, unchanged: 0},
  genes_by_review_reason: {
    unmapped_or_lost: 1,
    disrupted: 1,
    below_threshold: 1,
    unresolved_bases: 0,
    sequence_disagreement: 0,
  },
  genes_listed_for_review: 2,
  genes_by_match: {
    exact_match: 0,
    near_match: 0,
    needs_review: 2,
    unverified: 0,
  },
  unresolved_target_bases: {n: 5, other: 2},
  source: 'results/feature-transfer.tsv',
  unresolved_intervals: 'results/target-unresolved.bed',
};

export function validSummary(): Record<string, unknown> {
  const metrics = {
    schema_version: 1,
    generated_at: '2026-09-05T20:01:00.000Z',
    workflow: {id: 'annotation-transfer', version: 1},
    definitions: {mapped_features: 'Mapped reference features.'},
    detail_column_definitions: {target_id: 'Raw target ID.'},
    transfer: {
      reference_features: 3,
      reference_features_by_type: {gene: 3},
      mapped_features: 2,
      mapped_features_by_type: {gene: 2},
      unmapped_features: 1,
      unmapped_features_by_type: {gene: 1},
      mapping_fraction: 2 / 3,
      target_feature_copies: 3,
      target_feature_copies_by_type: {gene: 3},
      features_with_extra_copies: 1,
      features_with_extra_copies_by_type: {gene: 1},
      extra_copies: 1,
      miniprot_rescues: 1,
      transfer_methods_by_target_copy: {Liftoff: 2, miniprot: 1},
      changed_primary_protein_coding_features: 1,
      mutation_classifications_by_target_copy: {frameshift: 1},
      dna_identity_by_transcript_model: {unit: 'transcript_model', count: 2, minimum: 0.9, mean: 0.95, maximum: 1, rounded_count: 0},
      protein_identity_by_transcript_model: {unit: 'transcript_model', count: 0, minimum: null, mean: null, maximum: null, unavailable_reason: 'No values.', rounded_count: 0},
      authoritative_sources: ['results/annotation/lifton_output/run_manifest.json'],
      detail_enrichment_source: 'results/annotation/lifton.raw.gff3',
    },
    proteins: structuredClone(proteins),
    validation: {status: 'passed', errors: 0, warnings: 1, source: 'results/validation.json', explanation: 'GFF3 validation.'},
  };
  return {
    schema_version: 1,
    generated_at: '2026-09-05T20:01:00.000Z',
    workflow: {id: 'annotation-transfer', version: 1},
    run: {id: 'test-run', created_at: '2026-09-05T20:00:00.000Z', effective_cpus: 4},
    status: 'completed-with-warnings',
    status_explanation: 'Completed; review warnings.',
    execution_health: {
      status: 'healthy',
      pipeline_failures: 0,
      explanation: 'Synthetic successful execution.',
    },
    metrics: {schema_version: 1, path: 'results/metrics.json', payload: metrics},
    generated_reports: structuredClone(reports),
    source_evidence: Object.fromEntries(Object.entries(evidencePaths).map(([key, path]) => [key, {path, available: true}])),
  };
}

export function validConfiguration(directory: string): Record<string, unknown> {
  return {
    schema_version: 2,
    workflow_id: 'annotation-transfer',
    workflow_version: 1,
    genopilot: {version: '1.2.3', igv: '3.8.9'},
    inputs: {
      reference: {source: 'local', fasta: '/data/reference.fasta', gff3: '/data/reference.gff3'},
      target: {source: 'local', fasta: '/data/target.fasta'},
    },
    lifton: {profile: 'same-species'},
    review: {minimum_protein_identity: 99},
    resources: {cpu_mode: 'automatic', effective_cpus: 4, machine: testMachine},
    run: {
      output_root: join(directory, '..'),
      id: 'test-run',
      name: 'Test run',
      created_at: '2026-09-05T20:00:00.000Z',
      description: 'Synthetic result-reader test.',
    },
  };
}
