import assert from 'node:assert/strict';
import {PassThrough, Writable} from 'node:stream';
import test from 'node:test';
import React from 'react';
import {render} from 'ink';
import {AssessmentRefreshScreen, type AssessmentRefresh} from '../../src/ui/run-results-screen/assessment-refresh.js';
import {prepareAssessmentRefresh} from '../../src/workflows/annotation-transfer/assessment-refresh.js';
import {pressKey, rendered, waitFor} from '../wait.js';
import type {WorkflowManifest} from '../../src/workflows/manifest.js';

class Input extends PassThrough {
  readonly isTTY = true;
  setRawMode(): this {
    return this;
  }
  ref(): this {
    return this;
  }
  unref(): this {
    return this;
  }
}

class Output extends Writable {
  columns = 130;
  rows = 30;
  readonly isTTY = false;
  text = '';
  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void): void {
    this.text += chunk.toString();
    callback();
  }
}

const manifest: WorkflowManifest = {
  schema_version: 1,
  workflow_version: 1,
  id: 'annotation-transfer',
  label: 'Synthetic workflow',
  description: 'Synthetic refresh UI.',
  entry_snakefile: 'Snakefile',
  'parameter-definitions': 'manifest.parameters.yaml',
  stages: [],
  artifacts: [],
};

function screen(operations: AssessmentRefresh, onBack: () => void = () => {}) {
  const input = new Input();
  const output = new Output();
  const instance = render(<AssessmentRefreshScreen
    runDirectory="/synthetic/run"
    manifest={manifest}
    operations={operations}
    onBack={onBack}
    inputActive
  />, {
    exitOnCtrlC: false,
    interactive: true,
    patchConsole: false,
    stdin: input as unknown as NodeJS.ReadStream,
    stdout: output as unknown as NodeJS.WriteStream,
  });
  return {
    instance,
    input,
    output,
  };
}

test('configuration loading can be left without spawning or acting on a late result', async () => {
  let finish: (value: number) => void = () => {};
  const configuration = new Promise<number>(resolve => {
    finish = resolve;
  });
  let backs = 0;
  let preparations = 0;
  const view = screen({
    readCpus: () => configuration,
    prepareRun: options => {
      preparations += 1;
      return prepareAssessmentRefresh(options);
    },
  }, () => {
    backs += 1;
  });
  try {
    await rendered(view.instance);
    await pressKey(view.input, '\x1b');
    assert.equal(backs, 1);
    assert.equal(preparations, 0);
    view.instance.unmount();
    finish(2);
    await configuration;
    assert.equal(preparations, 0);
  } finally {
    view.instance.unmount();
  }
});

test('configuration failures stay inspectable and cancellable', async () => {
  let backs = 0;
  const view = screen({
    readCpus: async () => {
      throw new Error('configuration-failure-sentinel');
    },
  }, () => {
    backs += 1;
  });
  try {
    await waitFor(() => view.output.text.includes('configuration-failure-sentinel'), 'configuration failure');
    view.output.columns = 80;
    view.output.rows = 20;
    view.output.emit('resize');
    await rendered(view.instance);
    await pressKey(view.input, '\x1b');
    assert.equal(backs, 1);
  } finally {
    view.instance.unmount();
  }
});

test('explicit confirmation previews first and a refused plan never executes', async () => {
  const modes: string[] = [];
  let prepared = 0;
  let gates = 0;
  const view = screen({
    readCpus: async () => 2,
    prepareRun: options => {
      prepared += 1;
      return prepareAssessmentRefresh(options);
    },
    executeRun: async run => {
      modes.push(run.mode);
      return {
        ...run,
        exitCode: 0,
      };
    },
    checkDryRun: async () => {
      gates += 1;
      return {
        allowed: false,
        reason: 'unsafe-plan-sentinel',
      };
    },
  });
  try {
    await waitFor(() => prepared > 0, 'refresh modes prepared');
    await rendered(view.instance);
    assert.deepEqual(modes, []);
    await pressKey(view.input, '\r');
    await waitFor(() => gates === 1, 'preview gate checked');
    assert.deepEqual(modes, ['dry-run']);
    await waitFor(() => view.output.text.includes('unsafe-plan-sentinel'), 'refused preview');
  } finally {
    view.instance.unmount();
  }
});
