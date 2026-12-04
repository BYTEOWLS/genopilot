import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {assessmentRefreshRules, checkAssessmentRefreshDryRun, prepareAssessmentRefresh} from '../../../src/workflows/annotation-transfer/assessment-refresh.js';

const jobs = Object.fromEntries(assessmentRefreshRules.map(rule => [rule, 1]));

test('prepares an explicit restricted refresh with retry, preserved partial files, and separate logs', () => {
  const run = prepareAssessmentRefresh({
    runDirectory: '/synthetic/run',
    cores: 2,
    mode: 'dry-run',
  });
  assert.ok(run.arguments[run.arguments.indexOf('--snakefile') + 1]?.endsWith('/annotation-transfer/assessment.smk'));
  assert.equal(run.arguments.at(-1), 'provenance/assessment-refresh.json');
  assert.ok(run.arguments.includes('--keep-incomplete'));
  assert.ok(run.arguments.includes('--rerun-incomplete'));
  assert.deepEqual(run.arguments.slice(run.arguments.indexOf('--forcerun') + 1, run.arguments.indexOf('--forcerun') + 3), [
    'begin_assessment_refresh', 'summarize_annotation_transfer',
  ]);
  assert.ok(run.dryRunEventsPath?.includes('/logs/assessment-refresh/'));
});

test('requires a complete structured refresh plan and rejects any upstream work', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'assessment-preview-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const path = join(directory, 'preview.jsonl');
  const check = () => checkAssessmentRefreshDryRun({
    dryRunEventsPath: path,
  });
  const write = (schema: number, planned: Record<string, number>) => writeFile(path, JSON.stringify({
    schema_version: schema,
    timestamp: '2026-01-01T00:00:00.000Z',
    type: 'run-info',
    jobs: planned,
    total: Object.values(planned).reduce((a, b) => a + b, 0),
  }));
  assert.equal((await check()).allowed, false);
  await write(1, jobs);
  assert.equal((await check()).allowed, true);
  for (const upstream of ['resolve_reference', 'transfer_annotation', 'prepare_sequence_evidence']) {
    await write(1, {
      ...jobs,
      [upstream]: 1,
    });
    assert.equal((await check()).allowed, false);
  }
  await write(2, jobs);
  assert.equal((await check()).allowed, false);
  await write(1, {});
  assert.equal((await check()).allowed, false);
});
