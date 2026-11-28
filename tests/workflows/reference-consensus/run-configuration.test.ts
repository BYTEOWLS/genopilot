import assert from 'node:assert/strict';
import {ncbiSelection, downloadedNcbiGenome} from '../../genomes.js';
import {link, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import type {AccessionEntry} from '../../../src/accessions/catalog.js';
import {genomeSelection} from '../../../src/accessions/selection.js';
import {testReadSet, testSnapshotReadSet} from '../../read-sets.js';
import type {ReadPair, IsolateCatalog} from '../../../src/isolates/catalog.js';
import {
  parseReferenceConsensusConfiguration,
  ReferenceConsensusConfigurationError,
} from '../../../src/workflows/reference-consensus/configuration.js';
import {
  applyBackboneCacheMode,
  buildReferenceConsensusRun,
  discoverReferenceConsensusRuns,
  hasBackboneCacheEntry,
  inspectPreparedRun,
  reviewWarnings,
  savePreparedRun,
  type ReferenceConsensusDraft,
} from '../../../src/workflows/reference-consensus/run-configuration.js';
import {diskEstimateInputs} from '../../../src/workflows/reference-consensus/disk-estimate.js';
import {parseIsolateSnapshot} from '../../../src/workflows/reference-consensus/snapshot.js';
import {createRunWorkspace, genomeCacheDirectory} from '../../../src/workflows/run-preparation.js';
import {machineDetails} from '../../../src/workflows/configuration-validation.js';

const now = new Date('2026-09-25T10:00:00.000Z');
const genopilot = {version: '1.2.3', igv: '3.8.9'};
const fastq = '@read1\nACGT\n+\nIIII\n';

async function createTempDir(context: TestContext): Promise<string> {
  const tempDir = await mkdtemp(join(tmpdir(), 'genopilot-consensus-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  return tempDir;
}

async function readPair(tempDir: string, name: string, trimmed = false): Promise<ReadPair> {
  await mkdir(join(tempDir, 'reads'), {recursive: true});
  const pair = {r1: join(tempDir, 'reads', `${name}_R1.fastq`), r2: join(tempDir, 'reads', `${name}_R2.fastq`), trimmed};
  await writeFile(pair.r1, fastq);
  await writeFile(pair.r2, fastq);
  return pair;
}

async function fixture(context: TestContext): Promise<{tempDir: string; catalog: IsolateCatalog; draft: ReferenceConsensusDraft}> {
  const tempDir = await createTempDir(context);
  await writeFile(join(tempDir, 'backbone.fa'), '>chr1\nACGT\n');
  const catalog: IsolateCatalog = {
    schema_version: 1,
    isolates: [
      {
        id: 'isolate-a',
        name: 'Isolate A',
        wildtype: true,
        derived_from: null,
        read_sets: [testReadSet([await readPair(tempDir, 'a-lane1'), await readPair(tempDir, 'a-lane2')])],
      },
      {
        id: 'isolate-b',
        name: 'Isolate B',
        description: 'Derived line',
        wildtype: false,
        derived_from: 'isolate-a',
        read_sets: [testReadSet([await readPair(tempDir, 'b')])],
      },
    ],
  };
  const draft: ReferenceConsensusDraft = {
    backboneSource: 'local',
    backboneFasta: 'backbone.fa',
    backboneAccession: '',
    readSetIds: ['isolate-b/reads', 'isolate-a/reads'],
    votingMethod: 'strict-majority',
    includeBackboneVote: true,
    minCallableIsolates: '1',
    unresolvedSingleBase: 'iupac',
    tieSource: 'none',
    tieScope: 'tied-alleles',
    tieIsolate: '',
    minDepth: '10',
    minMappingQuality: '20',
    minBaseQuality: '20',
    minAlleleFraction: '0.8',
    cpuMode: 'manual',
    manualCpuLimit: '2',
    outputRoot: 'runs',
    runName: 'Cohort one',
    runDescription: '',
  };
  return {tempDir, catalog, draft};
}

function issuesOf(error: unknown): {path: string; message: string}[] {
  assert.ok(error instanceof ReferenceConsensusConfigurationError);
  return [...error.issues];
}

const noAccessions = async (): Promise<readonly AccessionEntry[]> => [];

test('snapshots every selected isolate with all read pairs in selection order', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const prepared = buildReferenceConsensusRun(draft, catalog, tempDir, genopilot, 8, now);

  const {configuration, snapshot} = prepared;
  assert.deepEqual(configuration.inputs.selected_isolates, ['isolate-b', 'isolate-a']);
  assert.deepEqual(configuration.inputs.backbone, {source: 'local', fasta: join(tempDir, 'backbone.fa')});
  assert.deepEqual(configuration.calling, {
    ploidy: 1, min_depth: 10, min_mapping_quality: 20, min_base_quality: 20, min_allele_fraction: 0.8,
  });
  assert.deepEqual(configuration.consensus, {
    include_backbone_vote: true, voting_method: 'strict-majority', min_callable_isolates: 1, unresolved_single_base: 'iupac',
    tie_source: 'none',
  });
  // The builder records the machine it runs on.
  assert.deepEqual(configuration.resources, {cpu_mode: 'manual', manual_limit: 2, effective_cpus: 2, machine: machineDetails()});
  assert.deepEqual(configuration.genopilot, genopilot);
  assert.equal(configuration.run.id, '2026-09-25_100000000_Cohort-one');
  assert.equal(prepared.outputDirectory, join(tempDir, 'runs', 'reference-consensus', configuration.run.id));
  assert.deepEqual(snapshot.isolates.map(isolate => isolate.id), ['isolate-b', 'isolate-a']);
  assert.deepEqual(snapshot.isolates[1], {...catalog.isolates[0], read_sets: [testSnapshotReadSet(catalog.isolates[0]!.read_sets[0]!.read_pairs)]});
  assert.equal(snapshot.captured_at, now.toISOString());
  // The snapshot is a copy: changing the catalog afterwards leaves the run's record alone.
  catalog.isolates[0]!.read_sets[0]!.read_pairs[0]!.trimmed = true;
  assert.equal(snapshot.isolates[1]?.read_sets[0]?.read_pairs[0]?.trimmed, false);
});

test('refuses a selected isolate that is no longer cataloged and an empty or invalid threshold', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  assert.throws(
    () => buildReferenceConsensusRun({...draft, readSetIds: ['isolate-a/reads', 'gone/reads']}, catalog, tempDir, genopilot, 8, now),
    error => issuesOf(error).some(issue => issue.path === '$.inputs.selected_read_sets[1]'),
  );
  assert.throws(
    () => buildReferenceConsensusRun({...draft, readSetIds: []}, catalog, tempDir, genopilot, 8, now),
    error => issuesOf(error).some(issue => issue.path === '$.inputs.selected_isolates'),
  );
  assert.throws(
    () => buildReferenceConsensusRun({...draft, minMappingQuality: ''}, catalog, tempDir, genopilot, 8, now),
    error => issuesOf(error).some(issue => issue.path === '$.calling.min_mapping_quality'),
  );
  assert.throws(
    () => buildReferenceConsensusRun({...draft, minAlleleFraction: '0.4'}, catalog, tempDir, genopilot, 8, now),
    error => issuesOf(error).some(issue => issue.path === '$.calling.min_allele_fraction'),
  );
  // An empty minimum is not silently read as zero, and it cannot exceed the two selected isolates.
  for (const minCallableIsolates of ['', '3']) {
    assert.throws(
      () => buildReferenceConsensusRun({...draft, minCallableIsolates}, catalog, tempDir, genopilot, 8, now),
      error => issuesOf(error).some(issue => issue.path === '$.consensus.min_callable_isolates'),
    );
  }
});

test('blocks a missing read file and an unreadable backbone before review', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const prepared = buildReferenceConsensusRun(draft, catalog, tempDir, genopilot, 8, now);
  await rm(catalog.isolates[0]!.read_sets[0]!.read_pairs[1]!.r2);
  await rm(join(tempDir, 'backbone.fa'));
  await assert.rejects(inspectPreparedRun(prepared, {readAccessions: noAccessions}), error => {
    const issues = issuesOf(error);
    assert.ok(issues.some(issue => issue.path === '$.inputs.backbone.fasta'));
    assert.ok(issues.some(issue => issue.path.includes("'isolate-a' pair 2 R2") && issue.message.includes('file not found')));
    return true;
  });
});

test('requires catalog selection and downloaded genomic FASTA before inspecting a remote backbone', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const id = 'GCF_000149205.2';
  assert.throws(() => buildReferenceConsensusRun({...draft, backboneSource: 'remote', backboneAccession: id}, catalog, tempDir, genopilot, 8, now), ReferenceConsensusConfigurationError);
  for (const entries of [[], [{...downloadedNcbiGenome(id), cached_copies: []}], [{...downloadedNcbiGenome(id), cached_copies: [{path: `/catalog/${id}`, verified_at: now.toISOString(), proteins_sha256: 'a'.repeat(64)}]}]]) {
    const prepared = buildReferenceConsensusRun({...draft, backboneSource: 'remote', backboneAccession: ncbiSelection(id)}, catalog, tempDir, genopilot, 8, now);
    await assert.rejects(inspectPreparedRun(prepared, {readAccessions: async () => entries}), error => issuesOf(error).some(issue => issue.path === '$.inputs.backbone.reference'));
  }
});

test('refuses a backbone accession whose cataloged copies conflict', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const prepared = buildReferenceConsensusRun(
    {...draft, backboneSource: 'remote', backboneAccession: ncbiSelection('GCF_000149205.2')},
    catalog,
    tempDir,
    genopilot,
    8,
    now,
  );
  assert.deepEqual(prepared.configuration.inputs.backbone, {
    source: 'remote', reference: {source: 'ncbi', id: 'GCF_000149205.2', parameters: {}}, cache_mode: 'reuse',
  });
  const copy = (path: string, sha: string) => ({path, verified_at: now.toISOString(), fasta_sha256: sha});
  const conflicting: AccessionEntry = {
    source: 'ncbi', id: 'GCF_000149205.2', parameters: {},
    metadata: null,
    cached_copies: [copy('/one', 'a'.repeat(64)), copy('/two', 'b'.repeat(64))],
  };
  await assert.rejects(
    inspectPreparedRun(prepared, {readAccessions: async () => [conflicting]}),
    error => issuesOf(error).some(issue => issue.path === '$.inputs.backbone.reference'),
  );
  const inspection = await inspectPreparedRun(prepared, {
    readAccessions: async () => [{...conflicting, cached_copies: [copy('/one', 'a'.repeat(64))]}],
  });
  assert.equal(inspection.backboneEntry?.id, 'GCF_000149205.2');
});

test('warns about linked read files, a possible backbone sample, and mixed trimming', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const clean = buildReferenceConsensusRun(draft, catalog, tempDir, genopilot, 8, now);
  assert.deepEqual(reviewWarnings(clean, await inspectPreparedRun(clean, {readAccessions: noAccessions})), []);

  // Isolate B's R2 becomes a hard link to isolate A's first R1, and one of A's pairs is trimmed.
  const b = catalog.isolates[1]!.read_sets[0]!.read_pairs[0]!;
  await rm(b.r2);
  await link(catalog.isolates[0]!.read_sets[0]!.read_pairs[0]!.r1, b.r2);
  catalog.isolates[0]!.read_sets[0]!.read_pairs[1]!.trimmed = true;
  const strain: AccessionEntry = {
    source: 'ncbi', id: 'GCF_000149205.2', parameters: {},
    metadata: {organism: 'Example organism', strain: 'ISOLATE-B', retrieved_at: now.toISOString(), source: 'datasets-v2-rest'},
    cached_copies: downloadedNcbiGenome('GCF_000149205.2').cached_copies,
  };
  const prepared = buildReferenceConsensusRun(
    {...draft, backboneSource: 'remote', backboneAccession: ncbiSelection('GCF_000149205.2')},
    catalog,
    tempDir,
    genopilot,
    8,
    now,
  );
  const warnings = reviewWarnings(prepared, await inspectPreparedRun(prepared, {readAccessions: async () => [strain]}));
  assert.equal(warnings.length, 3);
  assert.ok(warnings.some(warning => warning.includes(b.r2)));
  assert.ok(warnings.some(warning => warning.includes('(isolate-b)')));
  assert.ok(warnings.some(warning => warning.includes('Isolate A') && !warning.includes('(isolate-b)')));
});

test('uses shared provider metadata for backbone sample warnings', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const parameters = {site: 'FungiDB', release: 71, organism_abbreviation: 'ExampleA'};
  const entry: AccessionEntry = {
    source: 'veupathdb', id: 'FungiDB-71_ExampleA', parameters,
    metadata: {...parameters, strain: 'ISOLATE-B'},
    cached_copies: [{path: join(tempDir, 'verified-genome'), verified_at: now.toISOString(), fasta_sha256: 'a'.repeat(64)}],
  };
  const prepared = buildReferenceConsensusRun(
    {...draft, backboneSource: 'remote', backboneAccession: genomeSelection(entry)},
    catalog, tempDir, genopilot, 8, now,
  );
  const inspection = await inspectPreparedRun(prepared, {readAccessions: async () => [entry]});
  assert.equal(reviewWarnings(prepared, inspection).length, 1);
  assert.equal(reviewWarnings(prepared, {...inspection, backboneEntry: {...entry, metadata: parameters}}).length, 0);
});

test('saves the snapshot and configuration together and never overwrites a run', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const prepared = buildReferenceConsensusRun(draft, catalog, tempDir, genopilot, 8, now);
  const configurationPath = await savePreparedRun(prepared, {readAccessions: noAccessions});

  assert.equal(configurationPath, join(prepared.outputDirectory, 'config.yaml'));
  const configuration = parseReferenceConsensusConfiguration(await readFile(configurationPath, 'utf8'));
  assert.deepEqual(configuration, prepared.configuration);
  const snapshot = parseIsolateSnapshot(
    await readFile(join(prepared.outputDirectory, 'isolates.yaml'), 'utf8'),
    configuration.inputs.selected_isolates,
  );
  assert.deepEqual(snapshot, prepared.snapshot);

  await assert.rejects(
    savePreparedRun(prepared, {readAccessions: noAccessions}),
    error => issuesOf(error).some(issue => issue.path === '$.run.id'),
  );
  const saved = await discoverReferenceConsensusRuns(join(tempDir, 'runs'));
  assert.deepEqual(saved.map(record => record.configuration.run.id), [configuration.run.id]);
});

test('removes a partly written run workspace when a later file fails', async context => {
  const tempDir = await createTempDir(context);
  const directory = join(tempDir, 'runs', 'reference-consensus', 'broken');
  await assert.rejects(createRunWorkspace(
    directory,
    [{name: 'isolates.yaml', content: 'a'}, {name: 'missing/config.yaml', content: 'b'}],
    () => new Error('exists'),
  ));
  assert.deepEqual(await readdir(join(tempDir, 'runs', 'reference-consensus')), []);
});

test('asks about an existing backbone cache entry and saves the decision', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const prepared = buildReferenceConsensusRun(
    {...draft, backboneSource: 'remote', backboneAccession: ncbiSelection('GCF_000149205.2')},
    catalog,
    tempDir,
    genopilot,
    8,
    now,
  );
  assert.equal(await hasBackboneCacheEntry(prepared), false);
  await mkdir(join(tempDir, 'runs', 'ncbi-accessions-cache', 'GCF_000149205.2'), {recursive: true});
  assert.equal(await hasBackboneCacheEntry(prepared), true);
  const refreshed = applyBackboneCacheMode(prepared, 'refresh');
  assert.deepEqual(refreshed.configuration.inputs.backbone, {
    source: 'remote', reference: {source: 'ncbi', id: 'GCF_000149205.2', parameters: {}}, cache_mode: 'refresh',
  });
});

test('does not take an isolate named after the backbone strain for the backbone sample', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  catalog.isolates[0]!.name = 'FGSC A4 mutant';
  catalog.isolates[1]!.name = 'fgsc-a4';
  const strain: AccessionEntry = {
    source: 'ncbi', id: 'GCF_000149205.2', parameters: {},
    metadata: {organism: 'Example organism', strain: 'FGSC A4', retrieved_at: now.toISOString(), source: 'datasets-v2-rest'},
    cached_copies: downloadedNcbiGenome('GCF_000149205.2').cached_copies,
  };
  const prepared = buildReferenceConsensusRun(
    {...draft, backboneSource: 'remote', backboneAccession: ncbiSelection('GCF_000149205.2')},
    catalog,
    tempDir,
    genopilot,
    8,
    now,
  );
  const warnings = reviewWarnings(prepared, await inspectPreparedRun(prepared, {readAccessions: async () => [strain]}));
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.includes('(isolate-b)'));
});

test('refuses input paths Snakemake cannot declare', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const braced = join(tempDir, 'reads', 'x{y}');
  await mkdir(braced);
  const pair = catalog.isolates[1]!.read_sets[0]!.read_pairs[0]!;
  pair.r1 = join(braced, 'b_R1.fastq');
  await writeFile(pair.r1, fastq);
  const prepared = buildReferenceConsensusRun(draft, catalog, tempDir, genopilot, 8, now);
  await assert.rejects(
    inspectPreparedRun(prepared, {readAccessions: noAccessions}),
    error => issuesOf(error).some(issue => issue.path.includes("'isolate-b' pair 1 R1") && issue.message.includes('{')),
  );
});

test('selects individual sets, snapshots effective settings, and preserves shared libraries', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const isolate = catalog.isolates[0]!;
  isolate.read_sets.push(testReadSet([await readPair(tempDir, 'topup')], {
    id: 'topup', illumina: {chemistry: 'unknown', poly_g: 'off'},
  }));
  const one = buildReferenceConsensusRun({...draft, readSetIds: ['isolate-a/topup']}, catalog, tempDir, genopilot, 8, now);
  assert.deepEqual(one.configuration.inputs.selected_read_sets, ['isolate-a/topup']);
  assert.equal(one.snapshot.isolates[0]!.read_sets.length, 1);
  assert.equal(one.snapshot.isolates[0]!.read_sets[0]!.effective_preprocessing.poly_g, false);
  const both = buildReferenceConsensusRun({...draft, readSetIds: ['isolate-a/reads', 'isolate-a/topup']}, catalog, tempDir, genopilot, 8, now);
  assert.deepEqual(both.snapshot.isolates[0]!.read_sets.map(set => set.library_id), ['library-a', 'library-a']);
  isolate.read_sets[1]!.illumina.poly_g = 'on';
  assert.equal(one.snapshot.isolates[0]!.read_sets[0]!.illumina.poly_g, 'off');
  assert.throws(() => buildReferenceConsensusRun({...draft, readSetIds: ['isolate-a/topup', 'isolate-a/topup']}, catalog, tempDir, genopilot));
  both.snapshot.isolates[0]!.read_sets[0]!.effective_preprocessing.poly_g = false;
  await assert.rejects(savePreparedRun(both), ReferenceConsensusConfigurationError);
});

test('sums each isolate\'s read files and the local backbone for the disk estimate', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const prepared = buildReferenceConsensusRun(draft, catalog, tempDir, genopilot, 8, now);
  const reads = Buffer.byteLength(fastq);
  // Selection order: isolate-b (one pair), then isolate-a (two pairs).
  assert.deepEqual(await diskEstimateInputs(prepared), {
    inputs: {isolateReadBytes: [2 * reads, 4 * reads], genomeBytes: Buffer.byteLength('>chr1\nACGT\n'), effectiveCpus: 2},
  });

  // A missing read file counts as empty: the inspection reports it.
  await rm(catalog.isolates[1]!.read_sets[0]!.read_pairs[0]!.r1);
  const withMissing = await diskEstimateInputs(prepared);
  assert.deepEqual(withMissing.inputs.isolateReadBytes, [reads, 4 * reads]);

  const ncbi = buildReferenceConsensusRun({...draft, backboneSource: 'remote', backboneAccession: ncbiSelection('GCF_000149205.2')}, catalog, tempDir, genopilot, 8, now);
  const withoutBackbone = await diskEstimateInputs(ncbi);
  assert.equal(withoutBackbone.inputs.genomeBytes, undefined);
  assert.ok(withoutBackbone.note);

  // A backbone in the download cache counts, without a note.
  const cacheDirectory = genomeCacheDirectory(ncbi.configuration.run.output_root, {source: 'ncbi', id: 'GCF_000149205.2', parameters: {}});
  await mkdir(cacheDirectory, {recursive: true});
  await writeFile(join(cacheDirectory, 'genomic.fna'), '>chr1\nACGTACGT\n');
  assert.deepEqual(await diskEstimateInputs(ncbi), {
    inputs: {isolateReadBytes: [reads, 4 * reads], genomeBytes: Buffer.byteLength('>chr1\nACGTACGT\n'), effectiveCpus: 2},
  });
});

test('saves a cross-root catalog backbone with its provider parameters and required files only', async context => {
  const {tempDir, catalog, draft} = await fixture(context);
  const reference = {source: 'veupathdb', id: 'FungiDB-71_ExampleA', parameters: {site: 'FungiDB', release: 71, organism_abbreviation: 'ExampleA'}};
  const prepared = buildReferenceConsensusRun(
    {...draft, backboneSource: 'remote', backboneAccession: genomeSelection(reference)},
    catalog, tempDir, genopilot, 8, now,
  );
  const copy = {path: `/elsewhere/${reference.id}`, verified_at: now.toISOString(), fasta_sha256: 'a'.repeat(64), proteins_sha256: 'b'.repeat(64)};
  const path = await savePreparedRun(prepared, {readAccessions: async () => [{
    ...reference, parameters: {organism_abbreviation: 'ExampleA', release: 71, site: 'FungiDB'}, metadata: {...reference.parameters, organism: 'synthetic-organism'}, cached_copies: [copy],
  }]});
  const saved = parseReferenceConsensusConfiguration(await readFile(path, 'utf8'));
  assert.equal(saved.schema_version, 2);
  assert.equal(saved.inputs.backbone.source, 'remote');
  if (saved.inputs.backbone.source === 'remote') {
    assert.deepEqual(saved.inputs.backbone.copy, {path: copy.path, fasta_sha256: copy.fasta_sha256});
    assert.deepEqual(saved.inputs.backbone.reference, reference);
  }
  assert.equal(await hasBackboneCacheEntry(prepared), true);
  const refresh = applyBackboneCacheMode(prepared, 'refresh');
  assert.equal(refresh.configuration.inputs.backbone.source === 'remote' ? refresh.configuration.inputs.backbone.copy : undefined, undefined);
});
