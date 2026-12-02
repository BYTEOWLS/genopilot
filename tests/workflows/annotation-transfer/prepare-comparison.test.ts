import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {prepareComparison} from '../../../src/workflows/annotation-transfer/prepare-comparison.js';
import {sequenceFixture} from './sequence-fixture.js';

test('automatic preparation refuses failed/untrusted previews and requires verified completion after success', async context => {
  for (const scenario of ['failed-preview', 'upstream-plan', 'cancelled-preview', 'missing-completion']) {
    await context.test(scenario, async context => {
      const directory = await mkdtemp(join(tmpdir(), 'automatic-comparison-'));
      context.after(() => rm(directory, {
        recursive: true,
        force: true,
      }));
      await sequenceFixture(directory);
      const controller = new AbortController();
      const modes: string[] = [];
      await assert.rejects(prepareComparison({
        runDirectory: directory,
        referenceId: 'gene-marker',
        optionIndex: 0,
        mode: 'protein',
      }, controller.signal, async run => {
        modes.push(run.mode);
        if (run.mode === 'dry-run') {
          await mkdir(dirname(run.dryRunEventsPath!), {
            recursive: true,
          });
          await writeFile(run.dryRunEventsPath!, JSON.stringify({
            schema_version: 1,
            type: 'run-info',
            jobs: {
              compare_sequences: 1,
              ...(scenario === 'upstream-plan' ? {
                transfer_annotation: 1,
              } : {}),
            },
          }) + '\n');
          if (scenario === 'cancelled-preview') {
            controller.abort();
          }
        }
        return {
          ...run,
          exitCode: scenario === 'failed-preview' ? 1 : 0,
        };
      }));
      assert.deepEqual(modes, scenario === 'missing-completion' ? ['dry-run', 'execute'] : ['dry-run']);
    });
  }
});

test('already cancelled preparation never starts a process', async () => {
  const controller = new AbortController();
  controller.abort();
  let executions = 0;
  await assert.rejects(prepareComparison({
    runDirectory: '/unused',
    referenceId: 'unused',
    optionIndex: 0,
    mode: 'protein',
  }, controller.signal, async run => {
    executions += 1;
    return {
      ...run,
      exitCode: 0,
    };
  }));
  assert.equal(executions, 0);
});
