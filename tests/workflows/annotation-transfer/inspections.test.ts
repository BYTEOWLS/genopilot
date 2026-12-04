import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import test from 'node:test';
import {prepareInspectionRun, readSequenceInspections, saveSequenceInspection} from '../../../src/workflows/annotation-transfer/sequences.js';
import {inspectionFixture, sequenceFixture} from './sequence-fixture.js';

test('inspection readiness requires matching completion provenance without rejecting other records', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'inspection-completion-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await sequenceFixture(directory);
  const good = await inspectionFixture(directory);
  const interrupted = await inspectionFixture(directory);
  const complete = await readSequenceInspections(relative(process.cwd(), directory), 'gene-marker');
  assert.ok(complete.every(item => item.state === 'ready' && item.comparison));

  await rm(interrupted.provenancePath);
  const comparisonBytes = await readFile(interrupted.artifactPath);
  let records = await readSequenceInspections(directory, 'gene-marker');
  assert.equal(records.find(item => item.id === good.choice.id)?.state, 'ready');
  assert.equal(records.find(item => item.id === interrupted.choice.id)?.state, 'incomplete');
  assert.equal(records.find(item => item.id === interrupted.choice.id)?.comparison, undefined);
  assert.ok(records.find(item => item.id === interrupted.choice.id)?.issue);
  assert.deepEqual(await readFile(interrupted.artifactPath), comparisonBytes);

  await writeFile(interrupted.artifactPath, '{\n');
  records = await readSequenceInspections(directory, 'gene-marker');
  assert.equal(records.find(item => item.id === good.choice.id)?.state, 'ready');
  assert.equal(records.find(item => item.id === interrupted.choice.id)?.state, 'incomplete');
  assert.equal(await readFile(interrupted.artifactPath, 'utf8'), '{\n');

  await writeFile(good.artifactPath, `${await readFile(good.artifactPath, 'utf8')} `);
  records = await readSequenceInspections(directory, 'gene-marker');
  assert.equal(records.find(item => item.id === good.choice.id)?.state, 'incomplete');
  assert.equal(records.find(item => item.id === good.choice.id)?.comparison, undefined);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readSequenceInspections(directory, 'gene-marker', controller.signal), {
    name: 'AbortError',
  });
});

test('a linked retry targets new outputs and preserves the original decision and partial artifacts byte-for-byte', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'inspection-retention-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await sequenceFixture(directory);
  const original = await inspectionFixture(directory);
  await writeFile(original.artifactPath, '{\n');
  const files = [original.decisionPath, original.artifactPath, original.provenancePath];
  const before = await Promise.all(files.map(path => readFile(path)));
  const retry = await saveSequenceInspection({
    runDirectory: directory,
    referenceId: 'gene-marker',
    targetContig: 'target-marker',
    origin: 'user-requested-retry',
    retryOf: original.choice.id,
  });
  assert.notEqual(retry.id, original.choice.id);
  assert.equal(retry.state, 'pending');
  const decision = JSON.parse(await readFile(join(directory, 'decisions/sequence-inspections', `${retry.id}.yaml`), 'utf8'));
  assert.equal(decision.retry_of, original.choice.id);
  assert.equal(decision.reference_id, 'gene-marker');
  assert.equal(decision.target_contig, 'target-marker');
  assert.deepEqual(await Promise.all(files.map(path => readFile(path))), before);
  const records = await readSequenceInspections(directory, 'gene-marker');
  assert.equal(records.find(item => item.id === retry.id)?.state, 'pending');
  assert.equal(records.find(item => item.id === original.choice.id)?.state, 'incomplete');
  const run = prepareInspectionRun(directory, retry, 'execute');
  assert.ok(run.arguments.includes(`results/sequence-inspections/${retry.id}/comparison.json`));
  assert.ok(run.arguments.includes(`results/sequence-inspections/${retry.id}/provenance.json`));
  assert.ok(!run.arguments.includes('--forcerun'));
  await assert.rejects(saveSequenceInspection({
    runDirectory: directory,
    referenceId: 'gene-marker',
    targetContig: 'alternate-marker',
    retryOf: original.choice.id,
  }));
});
