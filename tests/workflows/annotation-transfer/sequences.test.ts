import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  checkInspectionDryRun,
  geneEvidenceReader,
  parseSequenceComparison,
  prepareInspectionRun,
  readGeneSequences,
  readSequenceInspections,
  readSequenceInventory,
  saveSequenceInspection,
  windowRange,
} from '../../../src/workflows/annotation-transfer/sequences.js';
import {comparisonFixture, inspectionFixture, sequenceFixture} from './sequence-fixture.js';

test('loads indexed genes, transcript/copy evidence, diagnostics and genomic coordinates', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'sequence-reader-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await sequenceFixture(directory);
  const inventory = await readSequenceInventory(directory);
  assert.equal(inventory.genes.size, 1);
  assert.equal(inventory.targetContigs.length, 2);
  const gene = await readGeneSequences(inventory.genes.get('gene-marker')!);
  assert.equal(gene.referenceId, 'gene-marker');
  assert.equal(gene.options[0]?.diagnostics.reference?.start, 'present');
  assert.equal(gene.options[0]?.transcriptLengths.reference, 180);
  const comparison = gene.options[0]!.comparisons.genomic;
  assert.equal(comparison.reference.status, 'ready');
  assert.deepEqual(windowRange(comparison.alignedReference, comparison.reference, 0, 6), {
    first: 5000,
    last: 4995,
  });
});

test('projects alignment windows through gaps, reverse strands and stop markers', () => {
  const reverse = {
    status: 'ready' as const,
    sequence: 'ACGT',
    start: 20,
    step: -1,
  };
  // In reading order a reverse window starts at its highest position.
  assert.deepEqual(windowRange('A--CGT', reverse, 3, 3), {
    first: 19,
    last: 17,
  });
  assert.equal(windowRange('A--CGT', reverse, 1, 2), undefined);
  assert.deepEqual(windowRange('M*A-*', {
    ...reverse,
    start: 1,
    step: 1,
  }, 2, 3, true), {
    first: 2,
    last: 2,
  });
});

test('the evidence reader reads a gene with its inspections and reports a gene without evidence', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'sequence-reader-cache-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await sequenceFixture(directory);
  const reader = geneEvidenceReader(directory);
  assert.equal((await reader.read('gene-marker')).gene.referenceId, 'gene-marker');
  await assert.rejects(reader.read('gene-unknown'));
  assert.equal((await reader.read('gene-marker')).gene.referenceId, 'gene-marker');
});

test('keeps soft-masked lowercase bases as saved', () => {
  const fixture = comparisonFixture();
  const masked = fixture.reference.sequence.toLowerCase();
  const comparison = parseSequenceComparison({
    ...fixture,
    reference: {
      ...fixture.reference,
      sequence: masked,
    },
    aligned_reference: masked,
  });
  assert.equal(comparison.alignedReference, masked);
});

test('rejects malformed, inconsistent, and unsupported sequence evidence', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'sequence-invalid-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await sequenceFixture(directory);
  const index = join(directory, 'results/sequences/index.json');
  const data = JSON.parse(await readFile(index, 'utf8'));
  data.genes[0].path = '../../outside.json';
  await writeFile(index, JSON.stringify(data));
  await assert.rejects(readSequenceInventory(directory));
  for (const change of [
    {
      aligned_reference: 'A',
    },
    {
      markers: 'bad',
    },
    {
      identity: 2,
    },
    {
      status: 'unknown',
    },
  ]) {
    assert.throws(() => parseSequenceComparison({
      ...comparisonFixture(),
      ...change,
    }));
  }
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readSequenceInventory(directory, controller.signal));
});

test('saves immutable contig choices as YAML without starting analysis and discovers pending inspections', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'sequence-choice-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await sequenceFixture(directory);
  const choice = await saveSequenceInspection({
    runDirectory: directory,
    referenceId: 'gene-marker',
    targetContig: 'alternate-marker',
  });
  const decision = JSON.parse(await readFile(join(directory, 'decisions/sequence-inspections', `${choice.id}.yaml`), 'utf8'));
  assert.equal(decision.target_contig, 'alternate-marker');
  assert.equal(decision.origin, 'user-selected');
  const saved = await readSequenceInspections(directory, 'gene-marker');
  assert.equal(saved[0]?.comparison, undefined);
  assert.equal(saved[0]?.state, 'pending');
  assert.equal(saved[0]?.id, choice.id);
  assert.deepEqual(await readSequenceInspections(directory, 'another-gene'), []);
  await assert.rejects(saveSequenceInspection({
    runDirectory: directory,
    referenceId: 'gene-marker',
    targetContig: 'not-in-genome',
  }));
  const run = prepareInspectionRun(directory, choice, 'dry-run');
  assert.ok(run.arguments.includes(`results/sequence-inspections/${choice.id}/comparison.json`));
  assert.ok(run.arguments.includes(`results/sequence-inspections/${choice.id}/provenance.json`));
  assert.ok(run.command.includes('/support/sequence-comparison/Snakefile'));
  assert.ok(run.command.includes(`/decisions/sequence-inspections/${choice.id}.yaml`));
  assert.ok(run.arguments.includes('--rerun-incomplete'));
  assert.ok(run.dryRunEventsPath);
  const event = (jobs: Record<string, number>) => JSON.stringify({
    schema_version: 1,
    timestamp: '2026-01-01T12:00:00.000Z',
    type: 'run-info',
    jobs,
    total: Object.values(jobs).reduce((a, b) => a + b, 0),
  });
  const eventPath = join(directory, 'events-test.jsonl');
  await writeFile(eventPath, event({
    inspect_sequence: 1,
  }));
  assert.equal((await checkInspectionDryRun({
    ...run,
    dryRunEventsPath: eventPath,
  })).allowed, true);
  await writeFile(eventPath, event({
    inspect_sequence: 1,
    transfer_annotation: 1,
  }));
  assert.equal((await checkInspectionDryRun({
    ...run,
    dryRunEventsPath: eventPath,
  })).allowed, false);
});
