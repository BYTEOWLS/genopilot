import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import type {WorkflowManifest} from '../../../src/workflows/manifest.js';
import {isAnnotationTransferResult, loadWorkflowResult} from '../../../src/workflows/results.js';
import {discoverWorkflowRuns} from '../../../src/workflows/run-discovery.js';
import {testMachine} from '../machine.js';

function manifest(overrides: Partial<WorkflowManifest> = {}): WorkflowManifest {
  return {
    schema_version: 1,
    workflow_version: 1,
    id: 'annotation-transfer',
    label: 'Transfer genome annotation',
    description: 'Description may change.',
    entry_snakefile: 'Snakefile',
    'parameter-definitions': 'manifest.parameters.yaml',
    stages: [],
    artifacts: [],
    ...overrides,
  };
}

const reports = {
  feature_transfer: 'results/feature-transfer.tsv',
  sequence_evidence: 'results/sequences/index.json',
  aggregated_metrics: 'results/metrics.json',
  completion_summary: 'results/summary.json',
  validation: 'results/validation.json',
  target_unresolved_bed: 'results/target-unresolved.bed',
};

const evidencePaths = {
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

const proteins = {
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

function validSummary(): Record<string, unknown> {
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
      dna_identity_by_transcript_model: {unit: 'transcript_model', count: 2, minimum: 0.9, mean: 0.95, maximum: 1},
      protein_identity_by_transcript_model: {unit: 'transcript_model', count: 0, minimum: null, mean: null, maximum: null, unavailable_reason: 'No values.'},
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

function validConfiguration(directory: string): Record<string, unknown> {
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

async function prepareRun(summary: unknown = validSummary()): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'genopilot-results-'));
  await mkdir(join(directory, 'results'), {recursive: true});
  await writeFile(join(directory, 'config.yaml'), JSON.stringify(validConfiguration(directory)), 'utf8');
  await writeFile(join(directory, 'results/summary.json'), JSON.stringify(summary), 'utf8');
  return directory;
}

test('loads a valid annotation-transfer summary into a small presentation model', async () => {
  const directory = await prepareRun();
  await writeFile(join(directory, 'results/metrics.json'), '{}', 'utf8');

  const loaded = await loadWorkflowResult(directory, manifest());

  assert.equal(loaded.kind, 'compatible');
  if (loaded.kind === 'compatible') {
    assert.equal(loaded.configuration.run.name, 'Test run');
    assert.equal(loaded.result.status, 'completed-with-warnings');
    assert.equal(loaded.result.transfer.mappedFeatures, 2);
    assert.equal(loaded.result.transfer.mappingFraction, 2 / 3);
    assert.equal(loaded.result.metricsPath.available, true);
    assert.equal(loaded.result.reports.feature_transfer?.available, false);
    assert.deepEqual(loaded.result.definitions, {
      metrics: {mapped_features: 'Mapped reference features.'},
      detailColumns: {target_id: 'Raw target ID.'},
    });
  }
});

test('loads persisted validation messages for existing runs', async () => {
  const directory = await prepareRun();
  const warning = 'line 42: feature has no ID attribute';
  await writeFile(join(directory, reports.validation), JSON.stringify({
    schema_version: 1,
    status: 'passed',
    gff3: {
      errors: [],
      warnings: [warning],
    },
  }));
  const loaded = await loadWorkflowResult(directory, manifest());
  assert.equal(loaded.kind, 'compatible');
  if (isAnnotationTransferResult(loaded)) {
    assert.deepEqual(loaded.result.validation.warningMessages, [warning]);
    assert.deepEqual(loaded.result.validation.errorMessages, []);
    assert.equal(loaded.result.validation.detailsUnavailable, undefined);
  }
});

test('retains every finding and its original line number without grouping', async () => {
  const summary = validSummary();
  const metrics = summary.metrics as {
    payload: {
      validation: {
        warnings: number;
      };
    };
  };
  metrics.payload.validation.warnings = 10002;
  const directory = await prepareRun(summary);
  await writeFile(join(directory, reports.validation), JSON.stringify({
    schema_version: 1,
    status: 'passed',
    gff3: {
      errors: [],
      warnings: [
        ...Array.from({length: 10000}, (_, index) => `line ${String(index + 1)}: phase should be '.' for non-CDS feature 'exon'`),
        'line 10001: feature has no ID attribute',
        'missing pragma',
      ],
    },
  }));
  const loaded = await loadWorkflowResult(directory, manifest());
  assert.ok(isAnnotationTransferResult(loaded));
  const messages = loaded.result.validation.warningMessages!;
  assert.equal(messages.length, 10002);
  assert.equal(messages[0], "line 1: phase should be '.' for non-CDS feature 'exon'");
  assert.equal(messages[9999], "line 10000: phase should be '.' for non-CDS feature 'exon'");
  assert.equal(messages[10000], 'line 10001: feature has no ID attribute');
  assert.equal(messages[10001], 'missing pragma');
});

test('retains summary metrics when validation details are unavailable or inconsistent', async () => {
  for (const contents of [undefined, '{', JSON.stringify({
    schema_version: 1,
    status: 'passed',
    gff3: {
      errors: [],
      warnings: [],
    },
  }), JSON.stringify({
    schema_version: 1,
    status: 'passed',
    gff3: {
      errors: [],
      warnings: [42],
    },
  })]) {
    const directory = await prepareRun();
    if (contents !== undefined) {
      await writeFile(join(directory, reports.validation), contents);
    }
    const loaded = await loadWorkflowResult(directory, manifest());
    assert.equal(loaded.kind, 'compatible');
    if (isAnnotationTransferResult(loaded)) {
      assert.equal(loaded.result.validation.warnings, 1);
      assert.ok(loaded.result.validation.detailsUnavailable);
      assert.equal(loaded.result.validation.warningMessages, undefined);
    }
  }
});

test('ignores a changed packaged workflow label when stable identity agrees', async () => {
  const directory = await prepareRun();
  const loaded = await loadWorkflowResult(directory, manifest({label: 'A revised label', description: 'Revised presentation.'}));
  assert.equal(loaded.kind, 'compatible');
});

test('rejects an incomplete saved configuration after resolving its workflow identity', async () => {
  const directory = await prepareRun();
  await writeFile(
    join(directory, 'config.yaml'),
    'workflow_id: annotation-transfer\nworkflow_version: 1\n',
    'utf8',
  );

  const loaded = await loadWorkflowResult(directory, manifest());

  assert.equal(loaded.kind, 'incompatible');
  if (loaded.kind === 'incompatible') {
    assert.equal(loaded.error.kind, 'invalid-configuration');
  }
});

test('reports a summary workflow ID mismatch as an invalid summary', async () => {
  const summary = validSummary();
  (summary.workflow as Record<string, unknown>).id = 'other-workflow';
  const directory = await prepareRun(summary);
  const loaded = await loadWorkflowResult(directory, manifest());

  assert.equal(loaded.kind, 'incompatible');
  if (loaded.kind === 'incompatible') {
    assert.equal(loaded.error.kind, 'invalid-summary');
    assert.ok(loaded.error.issues?.some(issue => issue.path === '$.workflow.id'));
  }
});

test('returns a structured error for an unsupported workflow version', async () => {
  const directory = await prepareRun();
  await writeFile(join(directory, 'config.yaml'), 'workflow_id: annotation-transfer\nworkflow_version: 2\n', 'utf8');
  const loaded = await loadWorkflowResult(directory, manifest({workflow_version: 2}));

  assert.equal(loaded.kind, 'incompatible');
  if (loaded.kind === 'incompatible') {
    assert.equal(loaded.error.kind, 'unsupported-workflow');
  }
});

test('rejects unsupported summary and metrics schema versions', async () => {
  for (const mutate of [
    (summary: Record<string, unknown>) => { summary.schema_version = 2; },
    (summary: Record<string, unknown>) => { (summary.metrics as Record<string, unknown>).schema_version = 2; },
    (summary: Record<string, unknown>) => {
      const metrics = summary.metrics as Record<string, unknown>;
      (metrics.payload as Record<string, unknown>).schema_version = 2;
    },
  ]) {
    const summary = validSummary();
    mutate(summary);
    const loaded = await loadWorkflowResult(await prepareRun(summary), manifest());
    assert.equal(loaded.kind, 'incompatible');
    if (loaded.kind === 'incompatible') {
      assert.equal(loaded.error.kind, 'invalid-summary');
    }
  }
});

test('rejects malformed or contradictory workflow-specific metrics', async () => {
  for (const mutate of [
    (transfer: Record<string, unknown>) => { transfer.mapped_features = -1; },
    (transfer: Record<string, unknown>) => { transfer.mapping_fraction = 0.5; },
    (transfer: Record<string, unknown>) => {
      (transfer.dna_identity_by_transcript_model as Record<string, unknown>).maximum = 1.1;
    },
  ]) {
    const summary = validSummary();
    const metrics = (summary.metrics as Record<string, unknown>).payload as Record<string, unknown>;
    mutate(metrics.transfer as Record<string, unknown>);
    const loaded = await loadWorkflowResult(await prepareRun(summary), manifest());
    assert.equal(loaded.kind, 'incompatible');
    if (loaded.kind === 'incompatible') {
      assert.equal(loaded.error.kind, 'invalid-summary');
    }
  }
});

test('rejects a completion status that contradicts persisted validation', async () => {
  const summary = validSummary();
  summary.status = 'completed';
  const loaded = await loadWorkflowResult(await prepareRun(summary), manifest());

  assert.equal(loaded.kind, 'incompatible');
  if (loaded.kind === 'incompatible') {
    assert.ok(loaded.error.issues?.some(issue => issue.path === '$.status'));
  }
});

test('rejects a summary copied from a different run configuration', async () => {
  const summary = validSummary();
  (summary.run as Record<string, unknown>).id = 'another-run';
  const loaded = await loadWorkflowResult(await prepareRun(summary), manifest());

  assert.equal(loaded.kind, 'incompatible');
  if (loaded.kind === 'incompatible') {
    assert.ok(loaded.error.issues?.some(issue => issue.path === '$.run.id'));
  }
});

test('reports a missing summary independently from workflow compatibility', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'genopilot-results-'));
  await writeFile(join(directory, 'config.yaml'), JSON.stringify(validConfiguration(directory)), 'utf8');
  const loaded = await loadWorkflowResult(directory, manifest());

  assert.equal(loaded.kind, 'incompatible');
  if (loaded.kind === 'incompatible') {
    assert.equal(loaded.error.kind, 'missing-summary');
  }
});

test('rejects absolute and traversing persisted artifact paths', async () => {
  for (const unsafePath of ['/tmp/outside.tsv', '../outside.tsv']) {
    const summary = validSummary();
    (summary.generated_reports as Record<string, unknown>).feature_transfer = unsafePath;
    const loaded = await loadWorkflowResult(await prepareRun(summary), manifest());
    assert.equal(loaded.kind, 'incompatible');
    if (loaded.kind === 'incompatible') {
      assert.ok(loaded.error.issues?.some(issue => issue.path === '$.generated_reports.feature_transfer'));
    }
  }
});

test('keeps valid metrics available while reporting each missing artifact separately', async () => {
  const directory = await prepareRun();
  await mkdir(join(directory, 'results/annotation'), {recursive: true});
  await writeFile(join(directory, 'results/annotation/lifton.raw.gff3'), '##gff-version 3\n', 'utf8');
  const loaded = await loadWorkflowResult(directory, manifest());

  assert.equal(loaded.kind, 'compatible');
  if (isAnnotationTransferResult(loaded)) {
    assert.equal(loaded.result.transfer.referenceFeatures, 3);
    assert.equal(loaded.result.evidence.raw_gff3?.available, true);
    assert.equal(loaded.result.evidence.run_manifest?.available, false);
    assert.equal(loaded.result.reports.validation?.available, false);
  }
});

function withProteins(change: (value: typeof proteins) => unknown): Record<string, unknown> {
  const summary = validSummary();
  const metrics = summary.metrics as {payload: Record<string, unknown>};
  metrics.payload.proteins = change(structuredClone(proteins));
  return summary;
}

test('reads the protein rating and the unresolved-bases report', async () => {
  const loaded = await loadWorkflowResult(await prepareRun(), manifest());
  assert.ok(isAnnotationTransferResult(loaded));
  assert.equal(loaded.result.proteins?.minimumProteinIdentityPercent, 99);
  assert.equal(loaded.result.proteins?.genesByCategory.disrupted, 1);
  assert.equal(loaded.result.proteins?.genesByReviewReason.below_threshold, 1);
  assert.deepEqual(loaded.result.proteins?.unresolvedTargetBases, {n: 5, other: 2});
  assert.deepEqual(loaded.result.proteins?.genesByMatch, {
    exactMatch: 0,
    nearMatch: 0,
    needsReview: 2,
    unverified: 0,
  });
  assert.equal(loaded.result.reports.target_unresolved_bed?.path, 'results/target-unresolved.bed');

  for (const missing of ['proteins', 'report']) {
    const summary = validSummary();
    if (missing === 'proteins') {
      delete (summary.metrics as {payload: Record<string, unknown>}).payload.proteins;
    } else {
      delete (summary.generated_reports as Record<string, string>).target_unresolved_bed;
    }
    assert.equal((await loadWorkflowResult(await prepareRun(summary), manifest())).kind, 'incompatible', `requires the ${missing}`);
  }
});

test('surfaces observed manifest failures through the shared shell without rewriting results', async () => {
  const directory = await prepareRun();
  const path = join(directory, evidencePaths.run_manifest);
  await mkdir(join(path, '..'), {
    recursive: true,
  });
  await writeFile(path, JSON.stringify({
    schema_version: 2,
    run: {
      status: 'partial_success',
    },
    counts: {
      pipeline_failures: 3,
    },
    failures: [{}, {}, {}],
  }));
  const before = await readFile(join(directory, 'results/summary.json'), 'utf8');
  const loaded = await loadWorkflowResult(directory, manifest());
  assert.ok(isAnnotationTransferResult(loaded));
  assert.equal(loaded.result.status, 'transfer-degraded');
  assert.equal(loaded.result.executionHealth?.pipelineFailures, 3);
  assert.equal(loaded.shell.runStatus, 'transfer-degraded');
  assert.equal(loaded.shell.status.variant, 'error');
  // Saved-run discovery agrees with the result page.
  const collection = await mkdtemp(join(tmpdir(), 'genopilot-results-collection-'));
  await mkdir(join(collection, manifest().id, 'degraded-run'), {
    recursive: true,
  });
  const [discovered] = await discoverWorkflowRuns(collection, manifest(), () => loadWorkflowResult(directory, manifest()));
  assert.equal(discovered?.status, 'transfer-degraded');
  assert.equal(await readFile(join(directory, 'results/summary.json'), 'utf8'), before);
});

test('loads the equality assessment in schema 1 and retains simultaneous structural failure', async () => {
  const summary = validSummary();
  summary.status = 'transfer-degraded';
  summary.execution_health = {
    status: 'degraded',
    pipeline_failures: 3,
    explanation: 'Synthetic partial execution.',
  };
  const metrics = summary.metrics as Record<string, unknown>;
  const payload = metrics.payload as Record<string, unknown>;
  payload.validation = {
    status: 'failed',
    errors: 1,
    warnings: 0,
    source: reports.validation,
    explanation: 'Synthetic structural failure.',
  };
  const directory = await prepareRun(summary);
  const loaded = await loadWorkflowResult(directory, manifest());
  assert.ok(isAnnotationTransferResult(loaded));
  assert.equal(loaded.result.status, 'transfer-degraded');
  assert.equal(loaded.result.validation.status, 'failed');
  assert.equal(JSON.parse(await readFile(join(directory, 'results/summary.json'), 'utf8')).schema_version, 1);
  assert.equal(loaded.result.proteins.genesByMatch.unverified, 0);
});

test('rejects older assessment shapes without reinterpreting or rewriting them', async () => {
  for (const missing of ['execution_health', 'sequence_disagreement', 'unverified']) {
    const summary = validSummary();
    const payload = (summary.metrics as Record<string, unknown>).payload as Record<string, unknown>;
    const proteins = payload.proteins as Record<string, unknown>;
    if (missing === 'execution_health') {
      delete summary.execution_health;
    } else {
      const field = missing === 'sequence_disagreement' ? 'genes_by_review_reason' : 'genes_by_match';
      delete (proteins[field] as Record<string, unknown>)[missing];
    }
    const directory = await prepareRun(summary);
    const path = join(directory, 'results/summary.json');
    const before = await readFile(path, 'utf8');
    assert.equal((await loadWorkflowResult(directory, manifest())).kind, 'incompatible');
    assert.equal(await readFile(path, 'utf8'), before);
  }
});

test('marks interrupted refreshes as incomplete instead of trusting a stale saved summary', async () => {
  const directory = await prepareRun();
  await writeFile(join(directory, 'results/.assessment-refresh.pending'), '{}');
  const loaded = await loadWorkflowResult(directory, manifest());
  assert.ok(isAnnotationTransferResult(loaded));
  assert.equal(loaded.result.status, 'assessment-incomplete');
  assert.equal(loaded.shell.runStatus, 'assessment-incomplete');
  assert.equal(loaded.shell.status.variant, 'error');
});

test('rejects a protein rating whose counts disagree or lack a category', async () => {
  for (const change of [
    (value: typeof proteins) => ({...value, rated_genes: 3}),
    (value: typeof proteins) => ({...value, genes_by_category: {...value.genes_by_category, unchanged: undefined}}),
    (value: typeof proteins) => ({...value, genes_by_review_reason: {...value.genes_by_review_reason, other: 1}}),
    (value: typeof proteins) => ({...value, minimum_protein_identity_percent: 101}),
    (value: typeof proteins) => ({...value, unresolved_target_bases: 7}),
    (value: typeof proteins) => ({...value, genes_by_match: {exact_match: 1, near_match: 0, needs_review: 1}}),
  ]) {
    const loaded = await loadWorkflowResult(await prepareRun(withProteins(change)), manifest());
    assert.equal(loaded.kind, 'incompatible');
  }
});
