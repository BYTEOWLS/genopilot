import assert from 'node:assert/strict';
import test from 'node:test';
import {liftOnExecutionHealth, parsePersistedExecutionHealth, readLiftOnExecutionHealth} from '../../../src/workflows/annotation-transfer/execution-health.js';

function manifest(status = 'success', count: unknown = 0, failures: unknown = []): unknown {
  return {
    schema_version: 2,
    run: {
      status,
    },
    counts: {
      pipeline_failures: count,
    },
    failures,
  };
}

test('projects healthy and degraded execution independently of annotation structure', () => {
  assert.equal(liftOnExecutionHealth(manifest()).status, 'healthy');
  const partial = liftOnExecutionHealth(manifest('partial_success', 2, [{}, {}]));
  assert.equal(partial.status, 'degraded');
  assert.equal(partial.pipelineFailures, 2);
  assert.equal(liftOnExecutionHealth(manifest('failed')).status, 'degraded');
});

test('unsupported, contradictory, malformed, and missing evidence never establishes success', async () => {
  for (const value of [null, {}, manifest('future'), manifest('success', -1), manifest('success', true),
    manifest('success', 1, [{}]), manifest('partial_success'), manifest('success', 0, ['invalid'])]) {
    assert.notEqual(liftOnExecutionHealth(value).status, 'healthy');
  }
  assert.equal((await readLiftOnExecutionHealth()).status, 'unknown');
});

test('persisted execution health has a strict status and count contract', () => {
  const healthy = {
    status: 'healthy',
    pipeline_failures: 0,
    explanation: 'Synthetic health evidence.',
  };
  assert.equal(parsePersistedExecutionHealth(healthy).status, 'healthy');
  for (const change of [
    {
      status: 'unsupported',
    },
    {
      pipeline_failures: 1,
    },
    {
      explanation: '',
    },
    {
      extra: true,
    },
  ]) {
    assert.throws(() => parsePersistedExecutionHealth({
      ...healthy,
      ...change,
    }));
  }
});
