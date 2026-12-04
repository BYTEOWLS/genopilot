import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {readModelComparison, saveModelComparison, prepareModelComparisonRun, checkModelComparisonDryRun} from '../../../src/workflows/annotation-transfer/model-comparisons.js';
import {comparisonFixture, sequenceFixture} from './sequence-fixture.js';

test('single-pair requests reuse results, isolate logs, invalidate changed sources, and retain failed attempts', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'model-comparison-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await sequenceFixture(directory);
  const selection = {
    runDirectory: directory,
    referenceId: 'gene-marker',
    optionIndex: 0,
    mode: 'protein' as const,
  };
  assert.equal(await readModelComparison(selection), undefined);
  const first = await saveModelComparison(selection);
  assert.equal((await saveModelComparison(selection)).id, first.id);
  const originalPath = join(directory, 'decisions/sequence-comparisons', first.cacheKey, `${first.id}.yaml`);
  const original = await readFile(originalPath);
  const failedLogs = join(directory, 'logs/sequence-comparisons', first.cacheKey, first.id);
  await mkdir(failedLogs, {
    recursive: true,
  });
  await writeFile(join(failedLogs, 'comparison.log'), 'failure-before-output-marker');
  assert.equal((await readModelComparison(selection))?.state, 'incomplete');
  const partialDirectory = join(directory, 'results/sequence-comparisons', first.cacheKey, first.id);
  await mkdir(partialDirectory, {
    recursive: true,
  });
  const partialPath = join(partialDirectory, 'comparison.json');
  await writeFile(partialPath, '{');
  assert.equal((await readModelComparison(selection))?.state, 'incomplete');
  const retry = await saveModelComparison(selection);
  assert.notEqual(retry.id, first.id);
  assert.equal(retry.cacheKey, first.cacheKey);
  const decisionRelative = `decisions/sequence-comparisons/${retry.cacheKey}/${retry.id}.yaml`;
  const decision = JSON.parse(await readFile(join(directory, decisionRelative), 'utf8'));
  assert.equal(decision.retry_of, first.id);
  const artifactRelative = `results/sequence-comparisons/${retry.cacheKey}/${retry.id}/comparison.json`;
  const content = JSON.stringify({
    schema_version: 1,
    evidence: 'transferred-model',
    decision,
    comparison: comparisonFixture(true),
  });
  const resultDirectory = join(directory, 'results/sequence-comparisons', retry.cacheKey, retry.id);
  await mkdir(resultDirectory, {
    recursive: true,
  });
  await writeFile(join(directory, artifactRelative), content);
  await writeFile(join(resultDirectory, 'provenance.json'), JSON.stringify({
    schema_version: 1,
    origin: 'generated',
    decision: decisionRelative,
    artifact: {
      path: artifactRelative,
      sha256: createHash('sha256').update(content).digest('hex'),
    },
  }));
  const ready = await readModelComparison(selection);
  assert.equal(ready?.id, retry.id);
  assert.equal(ready?.state, 'ready');
  assert.equal(ready?.comparison?.alignedReference, 'MAV*');
  assert.equal((await saveModelComparison(selection)).id, retry.id);
  assert.deepEqual(await readFile(originalPath), original);
  assert.equal(await readFile(partialPath, 'utf8'), '{');
  assert.equal(await readFile(join(failedLogs, 'comparison.log'), 'utf8'), 'failure-before-output-marker');
  const run = prepareModelComparisonRun(directory, retry, 'execute');
  assert.ok(run.command.includes('/support/sequence-comparison/Snakefile'));
  assert.ok(run.command.includes(decisionRelative));
  assert.ok(run.arguments.includes(artifactRelative));
  assert.ok(run.arguments.includes('--keep-incomplete'));
  assert.notEqual(run.eventsPath, join(directory, 'events.jsonl'));
  assert.ok(run.eventsPath?.startsWith(join(directory, 'logs/sequence-comparisons')));
  const preview = prepareModelComparisonRun(directory, retry, 'dry-run');
  const eventsPath = join(directory, 'plan.jsonl');
  for (const [jobs, allowed] of [
    [{
      compare_sequences: 1,
    }, true],
    [{
      compare_sequences: 1,
      transfer_annotation: 1,
    }, false],
    [{}, false],
  ] as const) {
    await writeFile(eventsPath, JSON.stringify({
      schema_version: 1,
      type: 'run-info',
      jobs,
      total: Object.values(jobs).reduce((sum, count) => sum + count, 0),
    }) + '\n');
    assert.equal((await checkModelComparisonDryRun({
      ...preview,
      dryRunEventsPath: eventsPath,
    })).allowed, allowed);
  }
  assert.equal((await checkModelComparisonDryRun({
    ...preview,
    dryRunEventsPath: undefined,
  })).allowed, false);
  assert.equal(await readModelComparison({
    ...selection,
    mode: 'cds',
  }), undefined);
  const genePath = join(directory, 'results/sequences/genes/marker.json');
  await writeFile(genePath, (await readFile(genePath, 'utf8')) + '\n');
  assert.equal(await readModelComparison(selection), undefined);
  assert.notEqual((await saveModelComparison(selection)).cacheKey, first.cacheKey);
  assert.deepEqual(await readFile(originalPath), original);
  assert.equal((await readdir(join(directory, 'decisions/sequence-comparisons', first.cacheKey))).length, 2);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readModelComparison(selection, controller.signal));
  await assert.rejects(saveModelComparison({
    ...selection,
    optionIndex: -1,
  }));
});
