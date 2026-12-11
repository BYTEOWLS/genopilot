import assert from 'node:assert/strict';
import {mkdtemp, readdir, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import test from 'node:test';
import {
  compareRuns,
  comparisonRows,
  exportRunComparison,
  loadComparableRun,
  RUN_COMPARISONS_DIRECTORY,
  type ComparableRun,
  type RunComparison,
} from '../../../src/workflows/annotation-transfer/run-comparison.js';
import {execution, hex, savedRun, type RunOptions} from './comparison-fixture.js';

const genopilot = {
  version: '1.2.3',
  igv: '3.8.9',
};

async function comparable(options: RunOptions = {}): Promise<ComparableRun> {
  const load = await loadComparableRun(await savedRun(options));
  assert.equal(load.kind, 'comparable', load.kind === 'not-comparable' ? load.reason : '');
  return (load as {run: ComparableRun}).run;
}

async function compared(runs: ComparableRun[]): Promise<RunComparison> {
  const result = compareRuns(runs);
  assert.equal(result.kind, 'compared');
  return (result as {comparison: RunComparison}).comparison;
}

/** Every file below a directory with its content, to prove that nothing was written. */
async function tree(directory: string): Promise<Record<string, string>> {
  const entries = await readdir(directory, {recursive: true, withFileTypes: true});
  const files = entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
  return Object.fromEntries(await Promise.all(files.sort().map(async file =>
    [relative(directory, file), await readFile(file, 'utf8')] as const)));
}

test('loads a comparable run with the checksum of every file it read, without writing', async () => {
  const directory = await savedRun();
  const before = await tree(directory);
  const run = await comparable();
  const load = await loadComparableRun(directory);
  assert.deepEqual(await tree(directory), before);
  assert.equal(load.kind, 'comparable');
  assert.deepEqual(Object.keys(run.filesRead).sort(), [
    'artifacts.yaml',
    'config.yaml',
    'provenance/reference.fasta.json',
    'provenance/run.json',
    'results/summary.json',
  ]);
  if (load.kind === 'comparable') {
    assert.equal(load.run.filesRead['config.yaml'], hex(before['config.yaml']!));
  }
  assert.equal(run.reference.fastaSha256, hex('reference'));
  assert.deepEqual(run.species, {organism: 'Example species', taxId: 42});
  assert.deepEqual(run.reference.source, {kind: 'local', paths: ['/data/reference.fasta', '/data/reference.gff3']});
});

test('shows metrics and their differences from the baseline, and marks differing inputs and duplicates', async () => {
  const baseline = await comparable({id: 'baseline'});
  const otherTarget = await comparable({id: 'other-target', target: 'corrected', edit: ({summary}) => {
    const proteins = (summary.metrics as {payload: {proteins: {unresolved_target_bases: {n: number}}}}).payload.proteins;
    proteins.unresolved_target_bases.n = 1;
  }});
  const otherReference = await comparable({id: 'other-reference', annotation: 'annotation-v2'});
  const duplicate = await comparable({id: 'duplicate'});
  const comparison = await compared([baseline, otherTarget, otherReference, duplicate]);

  assert.equal(comparison.metrics[1]!['unresolved_bases.n'], 1);
  assert.equal(comparison.metrics[0]!['unresolved_bases.n'], 5);
  assert.equal(comparison.metrics[0]!['review_reason.below_threshold'], 1);
  assert.equal(comparison.metrics[0]!['match.needs_review'], 2);
  assert.deepEqual(comparison.marks.map(mark => [mark.referenceDiffers, mark.targetDiffers]), [
    [false, false],
    [false, true],
    [true, false],
    [false, false],
  ]);
  assert.deepEqual(comparison.marks[0]!.duplicates, [3]);
  assert.deepEqual(comparison.marks[3]!.duplicates, [0]);
  assert.deepEqual(comparison.marks[1]!.duplicates, []);
});

test('groups the result metrics, joins varying keys over the runs, and keeps missing values missing', async () => {
  const baseline = await comparable({id: 'baseline', executions: [
    execution(60, {peakMemoryBytes: 1000}),
    // A later assessment refresh is not part of the run's own timing.
    execution(40, {command: 'snakemake --snakefile assessment.smk provenance/assessment-refresh.json'}),
  ]});
  const other = await comparable({id: 'other', edit: ({summary}) => {
    const {transfer, validation} = (summary.metrics as {payload: {
      transfer: {transfer_methods_by_target_copy: Record<string, number>};
      validation: {warnings: number};
    }}).payload;
    transfer.transfer_methods_by_target_copy = {Liftoff: 1, synthetic_method: 2};
    validation.warnings = 4;
  }});
  const comparison = await compared([baseline, other]);
  const groups = [...new Set(comparison.metricList.map(metric => metric.group))];
  assert.deepEqual(groups, ['transfer', 'evidence', 'proteins', 'validation', 'run']);
  assert.equal(comparison.metricList.filter(metric => metric.id === 'transfer_method.synthetic_method').length, 1);
  // A method the baseline did not use counts as none there.
  assert.equal(comparison.metrics[0]!['transfer_method.synthetic_method'], 0);
  assert.equal(comparison.metrics[1]!['transfer_method.synthetic_method'], 2);
  assert.equal(comparison.metrics[0]!['validation.warnings'], 1);
  assert.equal(comparison.metrics[1]!['validation.warnings'], 4);
  // Unavailable identities and unrecorded timing stay missing.
  assert.equal(comparison.metrics[0]!['protein_identity.mean'], undefined);
  assert.equal(comparison.metrics[0]!['dna_identity.mean'], 0.95);
  assert.equal(comparison.metrics[0]!.duration, 60_000);
  assert.equal(baseline.timing?.finishedAt, '2026-09-05T20:01:00.000Z');
  assert.equal(comparison.metrics[0]!.peak_memory, 1000);
  assert.equal(comparison.metrics[0]!['stage.transfer'], 60_000);
  assert.equal(comparison.metrics[1]!.duration, undefined);
  assert.equal(comparison.metrics[1]!['stage.transfer'], undefined);
  assert.ok(baseline.filesRead['timing.yaml']);
  assert.equal(other.filesRead['timing.yaml'], undefined);

  const outputRoot = await mkdtemp(join(tmpdir(), 'genopilot-comparison-export-'));
  const exported = JSON.parse(await readFile(join(
    (await exportRunComparison({comparison, outputRoot, genopilot})).directory,
    'comparison.json',
  ), 'utf8')) as {runs: {
    timing: {started_at: string} | null;
    metrics: Record<string, number | null>;
    difference_from_baseline: Record<string, number | null>;
  }[]};
  assert.equal(exported.runs[0]!.timing?.started_at, '2026-09-05T20:00:00.000Z');
  assert.equal(exported.runs[1]!.timing, null);
  assert.equal(exported.runs[1]!.metrics.duration, null);
  assert.equal(exported.runs[1]!.difference_from_baseline.duration, null);
  assert.equal(exported.runs[1]!.difference_from_baseline['validation.warnings'], 3);
});

test('allows differing inputs, run details, and resources', async () => {
  const baseline = await comparable();
  const other = await comparable({id: 'other', edit: ({configuration}) => {
    (configuration.inputs as {target: {fasta: string}}).target.fasta = '/data/other.fasta';
    (configuration.resources as {effective_cpus: number}).effective_cpus = 2;
    (configuration.run as {name: string}).name = 'Another name';
    (configuration.genopilot as {version: string}).version = '1.2.4';
  }});
  assert.equal(compareRuns([baseline, other]).kind, 'compared');
});

test('refuses each required mismatch with the field named', async () => {
  const cases: [string, RunOptions['edit']][] = [
    ['review.minimum_protein_identity', ({configuration}) => {
      (configuration.review as {minimum_protein_identity: number}).minimum_protein_identity = 95;
    }],
    ['workflow.version', ({provenance}) => {
      (provenance.workflow as {version: number}).version = 2;
    }],
    ['tool_versions.observed.lifton.version', ({provenance}) => {
      (provenance.tool_versions as {observed: {lifton: {version: string}}}).observed.lifton.version = '1.0.1';
    }],
    ['tool_versions.observed.gffread', ({provenance}) => {
      (provenance.tool_versions as {observed: Record<string, unknown>}).observed.gffread = {version: '0.12'};
    }],
    ['assessment.implementation_checksums.protein_assessment.py', ({provenance}) => {
      (provenance.assessment as {implementation_checksums: Record<string, string>}).implementation_checksums['protein_assessment.py'] = hex('changed');
    }],
  ];
  const baseline = await comparable();
  for (const [field, edit] of cases) {
    const other = await comparable({id: 'other', edit});
    const result = compareRuns([baseline, other]);
    assert.equal(result.kind, 'refused', field);
    if (result.kind === 'refused') {
      assert.deepEqual(result.mismatches.map(mismatch => mismatch.field), [field]);
    }
  }
});

test('says why degraded, invalid, incomplete, older, and unreadable runs are not comparable', async () => {
  const cases: [string, RunOptions['edit'], boolean][] = [
    ['degraded', ({summary}) => {
      summary.status = 'transfer-degraded';
      summary.execution_health = {status: 'degraded', pipeline_failures: 2, explanation: 'Synthetic failures.'};
    }, false],
    ['validation failed', ({summary}) => {
      summary.status = 'validation-failed';
      const validation = (summary.metrics as {payload: {validation: {status: string; errors: number}}}).payload.validation;
      validation.status = 'failed';
      validation.errors = 1;
    }, false],
    ['older assessment', ({summary}) => {
      delete (summary.metrics as {payload: {proteins: Record<string, unknown>}}).payload.proteins.genes_by_match;
    }, true],
    ['no implementation checksums', ({provenance}) => {
      delete provenance.assessment;
    }, true],
    ['no provenance', ({provenance}) => {
      delete provenance.tool_versions;
    }, false],
  ];
  for (const [name, edit, refreshable] of cases) {
    const load = await loadComparableRun(await savedRun({edit}));
    assert.equal(load.kind, 'not-comparable', name);
    if (load.kind === 'not-comparable') {
      assert.ok(load.reason.length > 0);
      assert.equal(load.refreshable, refreshable, name);
    }
  }

  const pending = await savedRun();
  await writeFile(join(pending, 'results/.assessment-refresh.pending'), '{}');
  assert.deepEqual(await loadComparableRun(pending).then(load => load.kind === 'not-comparable' && load.refreshable), true);
});

test('reports a missing or malformed summary instead of treating it as zero', async () => {
  const missing = await savedRun();
  await writeFile(join(missing, 'results/summary.json'), '{');
  const malformed = await loadComparableRun(missing);
  assert.equal(malformed.kind, 'not-comparable');

  const absent = await savedRun();
  const {rm} = await import('node:fs/promises');
  await rm(join(absent, 'results/summary.json'));
  const load = await loadComparableRun(absent);
  assert.equal(load.kind, 'not-comparable');
  if (load.kind === 'not-comparable' && malformed.kind === 'not-comparable') {
    assert.notEqual(load.reason, malformed.reason);
  }
});

test('compares runs whose organism facts differ or are missing, and records the facts of each run', async () => {
  const runs = [await comparable(), await comparable({id: 'b', species: {organism: 'Example species', tax_id: 43}}), await comparable({id: 'c', species: null})];
  const comparison = await compared(runs);
  const outputRoot = await mkdtemp(join(tmpdir(), 'genopilot-comparison-export-'));
  const exported = JSON.parse(await readFile(join((await exportRunComparison({comparison, outputRoot, genopilot})).directory, 'comparison.json'), 'utf8')) as {
    runs: {species: {organism: string | null; tax_id: number | null}}[];
  };
  assert.deepEqual(exported.runs.map(run => run.species), [
    {organism: 'Example species', tax_id: 42},
    {organism: 'Example species', tax_id: 43},
    {organism: null, tax_id: null},
  ]);
});

test('exports a new comparison with its checksums, never overwriting', async () => {
  const runs = [await comparable(), await comparable({id: 'b', species: null, target: 'other'})];
  const before = await Promise.all(runs.map(run => tree(run.directory)));
  const comparison = await compared(runs);
  const outputRoot = await mkdtemp(join(tmpdir(), 'genopilot-comparison-export-'));
  const now = new Date('2026-12-10T10:00:00.000Z');

  const first = (await exportRunComparison({comparison, outputRoot, genopilot, now})).directory;
  const second = (await exportRunComparison({comparison, outputRoot, genopilot, now})).directory;
  assert.notEqual(first, second);
  assert.equal(relative(outputRoot, first).split('/')[0], RUN_COMPARISONS_DIRECTORY);

  const exported = JSON.parse(await readFile(join(first, 'comparison.json'), 'utf8')) as {
    origin: string;
    runs: {baseline: boolean; files_read: Record<string, string>; target: {differs_from_baseline: boolean}; difference_from_baseline: Record<string, number>}[];
  };
  assert.equal(exported.origin, 'derived');
  assert.deepEqual(exported.runs.map(run => run.baseline), [true, false]);
  assert.deepEqual(exported.runs[0]!.files_read, runs[0]!.filesRead);
  assert.equal(exported.runs[1]!.target.differs_from_baseline, true);
  assert.equal(exported.runs[1]!.difference_from_baseline.mapped, 0);
  assert.deepEqual(await Promise.all(runs.map(run => tree(run.directory))), before);
});

test('a failed export leaves no comparison behind', async () => {
  const comparison = await compared([await comparable(), await comparable({id: 'b'})]);
  const outputRoot = await mkdtemp(join(tmpdir(), 'genopilot-comparison-export-'));
  const circular: Record<string, unknown> = {
    version: '1.2.3',
  };
  circular.self = circular;
  await assert.rejects(exportRunComparison({
    comparison,
    outputRoot,
    genopilot: circular as unknown as typeof genopilot,
  }));
  assert.deepEqual(await readdir(join(outputRoot, RUN_COMPARISONS_DIRECTORY)), []);
});

test('exports rows as table files in each format beside the comparison they come from', async () => {
  const comparison = await compared([await comparable(), await comparable({id: 'b'})]);
  const rows = comparisonRows(comparison, []).filter(row => row.id === 'mapped' || row.id === 'validation.warnings');
  const outputRoot = await mkdtemp(join(tmpdir(), 'genopilot-comparison-export-'));
  const {directory, files} = await exportRunComparison({comparison, outputRoot, genopilot, tables: {stem: 'comparison', rows, formats: ['tsv', 'csv']}});

  assert.deepEqual(files, ['comparison.json', 'comparison.tsv', 'comparison.csv']);
  assert.deepEqual((await readdir(directory)).sort(), ['comparison.csv', 'comparison.json', 'comparison.tsv']);
  const exported = JSON.parse(await readFile(join(directory, 'comparison.json'), 'utf8')) as {tables: {files: string[]; rows: string[]}};
  assert.deepEqual(exported.tables, {files: ['comparison.tsv', 'comparison.csv'], rows: ['mapped', 'validation.warnings']});
  const tsv = (await readFile(join(directory, 'comparison.tsv'), 'utf8')).trimEnd().split('\n');
  assert.deepEqual(tsv.slice(1).map(line => line.split('\t')[1]), ['mapped', 'validation.warnings']);
  const csv = (await readFile(join(directory, 'comparison.csv'), 'utf8')).trimEnd().split('\n');
  assert.deepEqual(csv.slice(1).map(line => line.split(',')[1]), ['mapped', 'validation.warnings']);
});
