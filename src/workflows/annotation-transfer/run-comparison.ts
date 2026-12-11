import {createHash, randomBytes} from 'node:crypto';
import {mkdir, readFile, rm} from 'node:fs/promises';
import {join, relative, resolve} from 'node:path';
import {parseRecordedArtifacts} from '../artifact-index.js';
import {isRecord, type GenoPilotDetails} from '../configuration-validation.js';
import {parseExecutionRecords, RUN_TIMING_FILENAME, type RunTiming} from '../run-timing.js';
import {transferRunTiming} from './assessment-refresh.js';
import {writeNewFile} from '../write-new-file.js';
import {
  ANNOTATION_TRANSFER_WORKFLOW_ID,
  ANNOTATION_TRANSFER_WORKFLOW_VERSION,
  parseAnnotationTransferConfiguration,
  type AnnotationTransferConfiguration,
  type ReferenceInput,
  type TargetInput,
} from './configuration.js';
import {categoryLabels, proteinCategories, reasonLabels, reviewReasons} from './proteins.js';
import {machineSummary} from '../systems-check.js';
import {comparisonTable, tableContent, type TableFormat} from './comparison-table.js';
import {readAnnotationTransferResult, type AnnotationTransferResult} from './results.js';
import type {WorkflowManifest} from '../manifest.js';

/** Raised with every change to what the comparison checks, reads, or records. */
export const RUN_COMPARISON_VERSION = 1;
export const RUN_COMPARISONS_DIRECTORY = 'annotation-transfer-comparisons';

export function supportsRunComparison(manifest: WorkflowManifest): boolean {
  return manifest.id === ANNOTATION_TRANSFER_WORKFLOW_ID && manifest.workflow_version === ANNOTATION_TRANSFER_WORKFLOW_VERSION;
}

/** A saved input as its configuration names it: a local path, or a provider reference. */
export type ComparisonSource =
  | {
    kind: 'local';
    paths: string[];
  }
  | {
    kind: 'provider';
    provider: string;
    id: string;
    parameters: Record<string, unknown>;
  };

export type ComparableRun = {
  directory: string;
  id: string;
  name?: string;
  configuration: AnnotationTransferConfiguration;
  result: AnnotationTransferResult;
  workflowVersion: number;
  toolVersions: Record<string, unknown>;
  assessmentChecksums: Record<string, string>;
  /** The reference organism from the shared genome facts; local files have none. */
  species: {
    organism?: string;
    taxId?: number;
  };
  reference: {
    source: ComparisonSource;
    fastaSha256: string;
    gff3Sha256: string;
  };
  target: {
    source: ComparisonSource;
    fastaSha256: string;
  };
  /** The run's recorded executions; absent when GenoPilot recorded none. */
  timing?: RunTiming;
  /** SHA-256 of every file the comparison read, keyed by run-relative path. */
  filesRead: Record<string, string>;
};

export type RunLoad =
  | {
    kind: 'comparable';
    run: ComparableRun;
  }
  | {
    kind: 'not-comparable';
    reason: string;
    /** Whether an assessment refresh can make the run comparable. */
    refreshable: boolean;
  };

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function errorCode(error: unknown): string | undefined {
  return isRecord(error) && 'code' in error ? String(error.code) : undefined;
}

function notComparable(reason: string, refreshable = false): RunLoad {
  return {
    kind: 'not-comparable',
    reason,
    refreshable,
  };
}

function source(input: ReferenceInput | TargetInput): ComparisonSource {
  if (input.source === 'local') {
    return {
      kind: 'local',
      paths: 'gff3' in input ? [input.fasta, input.gff3] : [input.fasta],
    };
  }
  return {
    kind: 'provider',
    provider: input.reference.source,
    id: input.reference.id,
    parameters: input.reference.parameters,
  };
}

function speciesFacts(provenance: unknown): ComparableRun['species'] {
  const metadata = isRecord(provenance) && isRecord(provenance.metadata) ? provenance.metadata : {};
  const assembly = isRecord(metadata.assembly) ? metadata.assembly : {};
  const organism = typeof assembly.organism === 'string' && assembly.organism.length > 0 ? assembly.organism : undefined;
  const taxId = Number.isSafeInteger(assembly.tax_id) ? assembly.tax_id as number : undefined;
  const species: ComparableRun['species'] = {};
  if (organism !== undefined) {
    species.organism = organism;
  }
  if (taxId !== undefined) {
    species.taxId = taxId;
  }
  return species;
}

function statusReason(status: AnnotationTransferResult['status']): RunLoad | undefined {
  switch (status) {
    case 'transfer-degraded':
      return notComparable('Its transfer is degraded: LiftOn recorded partial execution or pipeline failures.');
    case 'validation-failed':
      return notComparable('Its transferred annotation failed structural validation.');
    case 'assessment-incomplete':
      return notComparable('Its assessment refresh is incomplete; retry the refresh to compare it.', true);
    default:
      return undefined;
  }
}

/**
 * Reads what a comparison needs from one saved run, without writing or starting anything. A run
 * that cannot be compared says why; values that are missing are reported, never taken as zero.
 */
export async function loadComparableRun(directory: string): Promise<RunLoad> {
  const filesRead: Record<string, string> = {};
  const read = async (path: string): Promise<Buffer | undefined> => {
    try {
      const content = await readFile(resolve(directory, path));
      filesRead[path] = sha256(content);
      return content;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
  };

  const configurationSource = await read('config.yaml');
  if (!configurationSource) {
    return notComparable('Its saved configuration is missing.');
  }
  let configuration: AnnotationTransferConfiguration;
  try {
    configuration = parseAnnotationTransferConfiguration(configurationSource.toString('utf8'));
  } catch {
    return notComparable('Its saved configuration is invalid or unsupported.');
  }

  const summarySource = await read('results/summary.json');
  if (!summarySource) {
    return notComparable('Its summary is missing: the run is incomplete, interrupted, or failed.');
  }
  let result: AnnotationTransferResult;
  try {
    result = await readAnnotationTransferResult(JSON.parse(summarySource.toString('utf8')), directory);
  } catch {
    return notComparable('Its summary is malformed or from an older assessment; refresh its assessment to compare it.', true);
  }
  const refused = statusReason(result.status);
  if (refused) {
    return refused;
  }
  // The result reader also read these to decide the status, so their checksums are recorded too.
  for (const path of [result.reports.validation, result.evidence.run_manifest]) {
    if (path?.available) {
      await read(relative(directory, path.absolutePath));
    }
  }

  const provenanceSource = await read('provenance/run.json');
  let provenance: unknown;
  try {
    provenance = provenanceSource ? JSON.parse(provenanceSource.toString('utf8')) : undefined;
  } catch {
    provenance = undefined;
  }
  if (!isRecord(provenance) || !isRecord(provenance.workflow) || !Number.isSafeInteger(provenance.workflow.version) ||
      !isRecord(provenance.tool_versions) || !isRecord(provenance.tool_versions.observed)) {
    return notComparable('Its run provenance is missing or malformed.');
  }
  const checksums = isRecord(provenance.assessment) ? provenance.assessment.implementation_checksums : undefined;
  if (!isRecord(checksums) || Object.keys(checksums).length === 0 || Object.values(checksums).some(value => typeof value !== 'string')) {
    return notComparable('Its assessment does not record its implementation checksums; refresh its assessment to compare it.', true);
  }

  const artifactsSource = await read('artifacts.yaml');
  let artifacts;
  try {
    artifacts = artifactsSource ? parseRecordedArtifacts(artifactsSource.toString('utf8'), join(directory, 'artifacts.yaml')) : undefined;
  } catch {
    artifacts = undefined;
  }
  const referenceFasta = artifacts?.get('resolved/reference.fasta')?.sha256;
  const referenceGff3 = artifacts?.get('resolved/reference.gff3')?.sha256;
  const targetFasta = artifacts?.get('resolved/target.fasta')?.sha256;
  if (!referenceFasta || !referenceGff3 || !targetFasta) {
    return notComparable('Its artifact index does not record the checksums of its resolved reference and target.');
  }

  const referenceProvenance = await read('provenance/reference.fasta.json');
  let referenceFacts: unknown;
  try {
    referenceFacts = referenceProvenance ? JSON.parse(referenceProvenance.toString('utf8')) : undefined;
  } catch {
    referenceFacts = undefined;
  }

  const timingSource = await read(RUN_TIMING_FILENAME);
  const timing = timingSource ? transferRunTiming(parseExecutionRecords(timingSource.toString('utf8'))) : undefined;

  const run: ComparableRun = {
    directory,
    id: configuration.run.id,
    configuration,
    result,
    workflowVersion: provenance.workflow.version as number,
    toolVersions: provenance.tool_versions.observed,
    assessmentChecksums: checksums as Record<string, string>,
    species: speciesFacts(referenceFacts),
    reference: {
      source: source(configuration.inputs.reference),
      fastaSha256: referenceFasta,
      gff3Sha256: referenceGff3,
    },
    target: {
      source: source(configuration.inputs.target),
      fastaSha256: targetFasta,
    },
    filesRead,
  };
  if (configuration.run.name) {
    run.name = configuration.run.name;
  }
  if (timing) {
    run.timing = timing;
  }
  return {
    kind: 'comparable',
    run,
  };
}

/** A required value that differs between runs, named by its persisted path. */
export type ComparisonMismatch = {
  field: string;
  /** The value of each run, in comparison order; missing values are `undefined`. */
  values: unknown[];
};

/** What may differ in the saved configuration: the inputs, the run's identity, its resources, and the GenoPilot that saved it. */
const configurationExclusions = ['inputs', 'run', 'resources', 'genopilot'] as const;

/** The saved configuration a comparison requires to be equal. */
function checkedConfiguration(configuration: AnnotationTransferConfiguration): Record<string, unknown> {
  const checked: Record<string, unknown> = {...configuration};
  for (const key of configurationExclusions) {
    delete checked[key];
  }
  return checked;
}

function differingPaths(values: readonly unknown[], path: string, mismatches: ComparisonMismatch[]): void {
  if (values.every(isRecord)) {
    const keys = [...new Set(values.flatMap(value => Object.keys(value)))].sort();
    for (const key of keys) {
      differingPaths(values.map(value => (value as Record<string, unknown>)[key]), path ? `${path}.${key}` : key, mismatches);
    }
    return;
  }
  const first = JSON.stringify(values[0]);
  if (values.some(value => JSON.stringify(value) !== first)) {
    mismatches.push({
      field: path,
      values: [...values],
    });
  }
}

/** Every required value that differs between the runs; none when they may be compared. */
function comparisonMismatches(runs: readonly ComparableRun[]): ComparisonMismatch[] {
  const mismatches: ComparisonMismatch[] = [];
  differingPaths(runs.map(run => checkedConfiguration(run.configuration)), '', mismatches);
  differingPaths(runs.map(run => run.workflowVersion), 'workflow.version', mismatches);
  differingPaths(runs.map(run => run.toolVersions), 'tool_versions.observed', mismatches);
  differingPaths(runs.map(run => run.assessmentChecksums), 'assessment.implementation_checksums', mismatches);
  return mismatches;
}

type InputMarks = {
  referenceDiffers: boolean;
  targetDiffers: boolean;
  /** Indexes of the other runs with identical reference and target. */
  duplicates: number[];
};

function referenceKey(run: ComparableRun): string {
  return `${run.reference.fastaSha256}:${run.reference.gff3Sha256}`;
}

/** Differences of each run's inputs from the baseline, the first run, and runs with identical inputs. */
function inputMarks(runs: readonly ComparableRun[]): InputMarks[] {
  const baseline = runs[0]!;
  return runs.map((run, index) => ({
    referenceDiffers: referenceKey(run) !== referenceKey(baseline),
    targetDiffers: run.target.fastaSha256 !== baseline.target.fastaSha256,
    duplicates: runs.flatMap((other, otherIndex) =>
      otherIndex !== index && referenceKey(other) === referenceKey(run) && other.target.fastaSha256 === run.target.fastaSha256
        ? [otherIndex]
        : []),
  }));
}

/** The result-page group a metric belongs to. */
export type MetricGroup = 'transfer' | 'evidence' | 'proteins' | 'validation' | 'run';

/** How a metric's value reads: a count, a fraction of one, milliseconds, or bytes. */
export type MetricUnit = 'count' | 'fraction' | 'duration' | 'bytes';

type ComparisonMetric = {
  /** Stable ID, such as `mapped` or `transfer_method.liftoff`. */
  id: string;
  group: MetricGroup;
  unit: MetricUnit;
};

/** A metric's value in one run; `undefined` when the run has none, which is never taken as zero. */
type MetricValues = Record<string, number | undefined>;

type MetricEntry = ComparisonMetric & {
  value: number | undefined;
};

/** The keys of the metrics that vary between runs, such as feature types: the union over the runs, sorted. */
type MetricKeys = {
  referenceFeatureTypes: string[];
  transferMethods: string[];
  mutationClasses: string[];
  stages: string[];
};

function entry(group: MetricGroup, unit: MetricUnit, id: string, value: number | null | undefined): MetricEntry {
  return {
    id,
    group,
    unit,
    value: value ?? undefined,
  };
}

/** One count per key; a key the run's map lacks counts as zero, as the map counted none of it. */
function countEntries(group: MetricGroup, prefix: string, keys: readonly string[], counts: Record<string, number>): MetricEntry[] {
  return keys.map(key => entry(group, 'count', `${prefix}.${key}`, counts[key] ?? 0));
}

function identityEntries(prefix: string, identity: AnnotationTransferResult['transfer']['dnaIdentityByTranscriptModel']): MetricEntry[] {
  return [
    entry('evidence', 'count', `${prefix}.count`, identity.count),
    entry('evidence', 'fraction', `${prefix}.minimum`, identity.minimum),
    entry('evidence', 'fraction', `${prefix}.mean`, identity.mean),
    entry('evidence', 'fraction', `${prefix}.maximum`, identity.maximum),
  ];
}

function metricKeys(runs: readonly ComparableRun[]): MetricKeys {
  const union = (keys: (run: ComparableRun) => string[]): string[] => [...new Set(runs.flatMap(keys))].sort();
  return {
    referenceFeatureTypes: union(run => Object.keys(run.result.transfer.referenceFeaturesByType)),
    transferMethods: union(run => Object.keys(run.result.transfer.transferMethodsByTargetCopy)),
    mutationClasses: union(run => Object.keys(run.result.transfer.mutationClassificationsByTargetCopy)),
    stages: union(run => run.timing?.stages.map(stage => stage.id) ?? []),
  };
}

/** A run's metrics in display order, grouped as on its result page. */
function runMetrics(run: ComparableRun, keys: MetricKeys): MetricEntry[] {
  const {transfer, proteins, validation} = run.result;
  const timing = run.timing;
  return [
    entry('transfer', 'count', 'reference_features', transfer.referenceFeatures),
    ...countEntries('transfer', 'reference_features_by_type', keys.referenceFeatureTypes, transfer.referenceFeaturesByType),
    entry('transfer', 'count', 'mapped', transfer.mappedFeatures),
    entry('transfer', 'count', 'unmapped', transfer.unmappedFeatures),
    entry('transfer', 'fraction', 'mapping_fraction', transfer.mappingFraction),
    entry('transfer', 'count', 'target_copies', transfer.targetFeatureCopies),
    entry('transfer', 'count', 'features_with_additional_copies', transfer.featuresWithExtraCopies),
    entry('transfer', 'count', 'additional_copies', transfer.extraCopies),
    entry('transfer', 'count', 'miniprot_rescues', transfer.miniprotRescues),
    ...countEntries('transfer', 'transfer_method', keys.transferMethods, transfer.transferMethodsByTargetCopy),
    entry('evidence', 'count', 'changed_primary_protein_coding', transfer.changedPrimaryProteinCodingFeatures),
    ...countEntries('evidence', 'mutation_class', keys.mutationClasses, transfer.mutationClassificationsByTargetCopy),
    ...identityEntries('dna_identity', transfer.dnaIdentityByTranscriptModel),
    ...identityEntries('protein_identity', transfer.proteinIdentityByTranscriptModel),
    entry('evidence', 'count', 'unresolved_bases.n', proteins.unresolvedTargetBases.n),
    entry('evidence', 'count', 'unresolved_bases.other', proteins.unresolvedTargetBases.other),
    entry('proteins', 'count', 'rated_genes', proteins.ratedGenes),
    entry('proteins', 'count', 'match.exact_match', proteins.genesByMatch.exactMatch),
    entry('proteins', 'count', 'match.near_match', proteins.genesByMatch.nearMatch),
    entry('proteins', 'count', 'match.needs_review', proteins.genesByMatch.needsReview),
    entry('proteins', 'count', 'match.unverified', proteins.genesByMatch.unverified),
    entry('proteins', 'count', 'listed_for_review', proteins.genesListedForReview),
    ...reviewReasons.map(reason => entry('proteins', 'count', `review_reason.${reason}`, proteins.genesByReviewReason[reason])),
    ...proteinCategories.map(category => entry('proteins', 'count', `protein_category.${category}`, proteins.genesByCategory[category])),
    entry('validation', 'count', 'validation.errors', validation.errors),
    entry('validation', 'count', 'validation.warnings', validation.warnings),
    entry('run', 'duration', 'duration', timing?.durationMs),
    entry('run', 'bytes', 'peak_memory', timing?.peakMemoryBytes),
    entry('run', 'count', 'effective_cpus', run.result.run.effectiveCpus),
    // A stage the run did not record has no duration rather than a zero one.
    ...keys.stages.map(id => entry('run', 'duration', `stage.${id}`, timing?.stages.find(stage => stage.id === id)?.durationMs)),
  ];
}

/** Every run's metrics, in display order and keyed alike, so each metric is one row of the comparison. */
function comparisonMetrics(runs: readonly ComparableRun[]): {
  list: ComparisonMetric[];
  values: MetricValues[];
} {
  const keys = metricKeys(runs);
  const entries = runs.map(run => runMetrics(run, keys));
  return {
    list: entries[0]!.map(({id, group, unit}) => ({
      id,
      group,
      unit,
    })),
    values: entries.map(metrics => Object.fromEntries(metrics.map(metric => [metric.id, metric.value]))),
  };
}

export const metricGroupTitles: Record<MetricGroup, string> = {
  transfer: 'Transfer',
  evidence: 'Model Evidence',
  proteins: 'Proteins',
  validation: 'Validation',
  run: 'Run Details',
};

const fixedMetricLabels: Record<string, string> = {
  'reference_features': 'Reference features selected for transfer',
  'mapped': 'Mapped reference features',
  'unmapped': 'Unmapped reference features',
  'mapping_fraction': 'Mapped share of selected reference features',
  'target_copies': 'Target copies (primary and additional)',
  'features_with_additional_copies': 'Reference features with additional copies',
  'additional_copies': 'Additional target copies',
  'miniprot_rescues': 'Genes added by the miniprot rescue pass',
  'changed_primary_protein_coding': 'Coding reference features with a protein change or loss in the primary copy',
  'unresolved_bases.n': 'Target bases N',
  'unresolved_bases.other': 'Target bases with other codes',
  'rated_genes': 'Reference coding genes assessed',
  'match.exact_match': 'Exact match',
  'match.near_match': 'Near match',
  'match.needs_review': 'Needs review',
  'match.unverified': 'Unverified',
  'listed_for_review': 'Genes listed for review',
  'validation.errors': 'Structural validation errors',
  'validation.warnings': 'Structural validation warnings',
  'duration': 'Duration',
  'peak_memory': 'Peak memory',
  'effective_cpus': 'Effective CPUs',
};

const identityLabels: Record<string, string> = {
  dna_identity: 'DNA identity',
  protein_identity: 'Protein identity',
};

/** A metric's label, as the result page words it; `stages` names the workflow's stages. */
function metricLabel(id: string, stages: readonly StageLabel[]): string {
  const fixed = fixedMetricLabels[id];
  if (fixed) {
    return fixed;
  }
  const separator = id.indexOf('.');
  const group = id.slice(0, separator);
  const key = id.slice(separator + 1);
  switch (group) {
    case 'reference_features_by_type':
      return `Selected reference features: ${key}`;
    case 'transfer_method':
      return `Target copies by transfer method: ${key}`;
    case 'mutation_class':
      return `Target copies by mutation class: ${key}`;
    case 'dna_identity':
    case 'protein_identity':
      return `${identityLabels[group]!}: ${key === 'count' ? 'transcript models' : key}`;
    case 'review_reason':
      return `Review reason: ${reasonLabels[key as keyof typeof reasonLabels]}`;
    case 'protein_category':
      return `Category: ${categoryLabels[key as keyof typeof categoryLabels]}`;
    case 'stage':
      return `Stage: ${stages.find(stage => stage.id === key)?.label ?? 'Remaining steps'}`;
    default:
      return id;
  }
}

type StageLabel = {
  id: string;
  label: string;
};

/** One row of the comparison: a metric, or a run detail that has no difference. */
export type ComparisonRow = {
  /** Stable ID: a metric's, or `started`, `finished`, or `machine`. */
  id: string;
  group: MetricGroup;
  label: string;
  /** A metric's unit; run details are a `timestamp` or `text`. */
  unit: MetricUnit | 'timestamp' | 'text';
  /** Each run's value, in run order; `undefined` when the run did not record it. */
  values: (number | string | undefined)[];
};

/** Every row of a comparison in display order, with the run details in the Run Details group. */
export function comparisonRows(comparison: RunComparison, stages: readonly StageLabel[]): ComparisonRow[] {
  const detail = (id: string, label: string, unit: 'timestamp' | 'text', value: (run: ComparableRun) => string | undefined): ComparisonRow => ({
    id,
    group: 'run',
    label,
    unit,
    values: comparison.runs.map(value),
  });
  const metrics = comparison.metricList.map((metric): ComparisonRow => ({
    id: metric.id,
    group: metric.group,
    label: metricLabel(metric.id, stages),
    unit: metric.unit,
    values: comparison.metrics.map(values => values[metric.id]),
  }));
  const firstRunMetric = metrics.findIndex(row => row.group === 'run');
  return [
    ...metrics.slice(0, firstRunMetric),
    detail('started', 'Started', 'timestamp', run => run.timing?.startedAt),
    detail('finished', 'Finished', 'timestamp', run => run.timing?.finishedAt),
    ...metrics.slice(firstRunMetric),
    detail('machine', 'Machine', 'text', run => machineSummary(run.configuration.resources.machine)),
  ];
}

export type RunComparison = {
  /** The baseline first, then the others in list order. */
  runs: ComparableRun[];
  marks: InputMarks[];
  metricList: ComparisonMetric[];
  /** Each run's values of `metricList`, in run order. */
  metrics: MetricValues[];
};

/** Joins the persisted values of runs that may be compared; refused with the differing fields otherwise. */
export function compareRuns(runs: readonly ComparableRun[]): {
  kind: 'compared';
  comparison: RunComparison;
} | {
  kind: 'refused';
  mismatches: ComparisonMismatch[];
} {
  if (runs.length < 2) {
    throw new Error('A comparison needs at least two runs.');
  }
  const mismatches = comparisonMismatches(runs);
  if (mismatches.length > 0) {
    return {
      kind: 'refused',
      mismatches,
    };
  }
  const metrics = comparisonMetrics(runs);
  return {
    kind: 'compared',
    comparison: {
      runs: [...runs],
      marks: inputMarks(runs),
      metricList: metrics.list,
      metrics: metrics.values,
    },
  };
}

function comparisonId(now: Date): string {
  return `${now.toISOString().replaceAll(':', '-').replace(/\.\d+Z$/, 'Z')}-${randomBytes(3).toString('hex')}`;
}

/** Rows an export also writes as table files beside `comparison.json`, one per format. */
export type ComparisonTables = {
  /** The files' name before the extension: `comparison` for every row, `selected-rows` for highlighted ones. */
  stem: 'comparison' | 'selected-rows';
  rows: readonly ComparisonRow[];
  formats: readonly TableFormat[];
};

export type ComparisonExport = {
  directory: string;
  /** The names of the files written, `comparison.json` first. */
  files: string[];
};

/**
 * Writes a new comparison directory under `outputRoot` with `comparison.json` and, when given,
 * the rows as table files. It never overwrites and never writes into a compared run; a failed
 * export leaves no file behind.
 */
export async function exportRunComparison({comparison, outputRoot, genopilot, tables, now = new Date()}: {
  comparison: RunComparison;
  outputRoot: string;
  genopilot: GenoPilotDetails;
  tables?: ComparisonTables;
  now?: Date;
}): Promise<ComparisonExport> {
  // Prepared before the directory exists, so a failure leaves nothing behind.
  const table = tables ? comparisonTable(comparison.runs, tables.rows, metricGroupTitles) : undefined;
  const tableFiles = tables && table
    ? tables.formats.map(format => ({
      name: `${tables.stem}.${format}`,
      content: tableContent(table, format),
    }))
    : [];
  const directory = resolve(outputRoot, RUN_COMPARISONS_DIRECTORY, comparisonId(now));
  const baseline = comparison.runs[0]!;
  const content = {
    schema_version: 1,
    kind: 'annotation-transfer-run-comparison',
    origin: 'derived',
    note: 'Derived by GenoPilot from saved runs; not a workflow result. It joins persisted values and computes nothing anew.',
    created_at: now.toISOString(),
    genopilot,
    comparison_version: RUN_COMPARISON_VERSION,
    checked: {
      configuration: checkedConfiguration(baseline.configuration),
      excluded_configuration: [...configurationExclusions],
      workflow_version: baseline.workflowVersion,
      observed_tool_versions: baseline.toolVersions,
      assessment_implementation_checksums: baseline.assessmentChecksums,
    },
    tables: tables ? {
      files: tableFiles.map(file => file.name),
      rows: tables.rows.map(row => row.id),
    } : null,
    runs: comparison.runs.map((run, index) => {
      const metrics = comparison.metrics[index]!;
      const marks = comparison.marks[index]!;
      return {
        baseline: index === 0,
        id: run.id,
        name: run.name ?? null,
        directory: run.directory,
        status: run.result.status,
        species: {
          organism: run.species.organism ?? null,
          tax_id: run.species.taxId ?? null,
        },
        reference: {
          source: run.reference.source,
          fasta_sha256: run.reference.fastaSha256,
          gff3_sha256: run.reference.gff3Sha256,
          differs_from_baseline: marks.referenceDiffers,
        },
        target: {
          source: run.target.source,
          fasta_sha256: run.target.fastaSha256,
          differs_from_baseline: marks.targetDiffers,
        },
        duplicate_of: marks.duplicates.map(other => comparison.runs[other]!.id),
        timing: run.timing ? {
          started_at: run.timing.startedAt,
          finished_at: run.timing.finishedAt,
        } : null,
        machine: run.configuration.resources.machine,
        files_read: run.filesRead,
        metrics: Object.fromEntries(comparison.metricList.map(({id}) => [id, metrics[id] ?? null])),
        difference_from_baseline: Object.fromEntries(comparison.metricList.map(({id}) => {
          const value = metrics[id];
          const baselineValue = comparison.metrics[0]![id];
          return [id, value === undefined || baselineValue === undefined ? null : value - baselineValue];
        })),
      };
    }),
  };

  await mkdir(resolve(outputRoot, RUN_COMPARISONS_DIRECTORY), {recursive: true});
  await mkdir(directory);
  try {
    await writeNewFile(join(directory, 'comparison.json'), `${JSON.stringify(content, null, 2)}\n`);
    for (const file of tableFiles) {
      await writeNewFile(join(directory, file.name), file.content);
    }
  } catch (error) {
    await rm(directory, {recursive: true, force: true});
    throw error;
  }
  return {
    directory,
    files: ['comparison.json', ...tableFiles.map(file => file.name)],
  };
}
