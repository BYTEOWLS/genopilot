import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {appendFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough, Writable} from 'node:stream';
import test, {type TestContext} from 'node:test';
import React from 'react';
import {render} from 'ink';
import {
  WorkflowExecutionScreen,
  type WorkflowRun,
  type RunFollowUp,
  type WorkflowRunResult,
  type WorkflowResultHandoff,
} from '../../src/ui/new-run-screen/workflow-execution.js';
import {RUN_EVENT_SCHEMA_VERSION} from '../../src/workflows/run-events.js';
import {readExecutionRecords} from '../../src/workflows/run-timing.js';
import type {LoadedWorkflowResult} from '../../src/workflows/results.js';
import {HomeSuspensionContext, type HomeSuspension} from '../../src/ui/home-navigation.js';
import {pressKey, waitFor, waitForOutput as waitForTerminal, rendered, WAIT_TIMEOUT_MS} from '../wait.js';

const ENTER = '\r';
const ESCAPE = '\x1b';
const ARROW_UP = '\x1b[A';
const ARROW_DOWN = '\x1b[B';
const PAGE_UP = '\x1b[5~';

class TestInput extends PassThrough {
  readonly isTTY = true;
  setRawMode(_mode: boolean): this {
    return this;
  }
  ref(): this {
    return this;
  }
  unref(): this {
    return this;
  }
}

class TestOutput extends Writable {
  columns = 200;
  rows = 40;
  readonly isTTY = false;
  private output = '';

  override _write(
    chunk: string | Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.output += chunk.toString();
    callback();
  }

  readOutput(): string {
    return this.output;
  }

  clearOutput(): void {
    this.output = '';
  }
}

async function waitForOutput(
  output: TestOutput,
  predicate: (value: string) => boolean,
): Promise<string> {
  return waitForTerminal(() => output.readOutput(), predicate);
}


// Selects the execution in the start options by its exact command, which unlike the dry run's
// has no --dry-run flag, and starts it.
async function startExecution(input: TestInput, output: TestOutput): Promise<void> {
  await waitForOutput(output, value => value.includes('/managed/snakemake --dry-run'));
  output.clearOutput();
  await pressKey(input, ARROW_DOWN);
  await waitForOutput(output, value => value.includes('/managed/snakemake') && !value.includes('--dry-run'));
  await pressKey(input, ENTER);
}

const stages = [
  {
    id: 'resolve-inputs',
    label: 'Resolve inputs',
    description: 'origin-details-marker: source checksums remain available alongside the local copies for later reproducibility checks.',
    rules: ['resolve_reference', 'resolve_target'],
  },
  {
    id: 'validate-inputs',
    label: 'Validate inputs',
    description: 'relationship-details-marker: sequence coordinates must agree.',
    rules: ['validate_inputs'],
  },
  {
    id: 'summarize-results',
    label: 'Summarize results',
  },
];

function eventLine(event: Record<string, unknown>): string {
  return `${JSON.stringify({schema_version: RUN_EVENT_SCHEMA_VERSION, ...event})}\n`;
}

function renderExecution(
  eventsPath: string,
  executeRun: (
    run: WorkflowRun,
    onOutput: (output: {stream: 'stdout' | 'stderr'; text: string}) => void,
  ) => Promise<WorkflowRunResult>,
  rows?: number,
  resultHandoff?: WorkflowResultHandoff,
  onHomeSuspension?: (suspension: HomeSuspension | undefined) => void,
  onSucceeded?: () => RunFollowUp | undefined,
): {input: TestInput; output: TestOutput; instance: ReturnType<typeof render>} {
  const input = new TestInput();
  const output = new TestOutput();
  if (rows !== undefined) {
    output.rows = rows;
  }
  const preparedRun = (mode: 'dry-run' | 'execute') => ({
    mode,
    command: `/managed/snakemake${mode === 'dry-run' ? ' --dry-run' : ''}`,
    stdoutLogPath: `/run/logs/snakemake-${mode}.stdout.log`,
    stderrLogPath: `/run/logs/snakemake-${mode}.stderr.log`,
    ...(mode === 'execute' ? {eventsPath} : {}),
  });
  const instance = render(
    <HomeSuspensionContext.Provider value={(_id, suspension) => onHomeSuspension?.(suspension)}>
    <WorkflowExecutionScreen
      configurationPath="/run/config.yaml"
      prepareRun={preparedRun}
      executeRun={executeRun}
      onBack={() => {}}
      inputActive
      stages={stages}
      resultHandoff={resultHandoff}
      onSucceeded={onSucceeded}
    />
    </HomeSuspensionContext.Provider>,
    {
      exitOnCtrlC: false,
      interactive: true,
      patchConsole: false,
      stdin: input as unknown as NodeJS.ReadStream,
      stdout: output as unknown as NodeJS.WriteStream,
    },
  );
  return {input, output, instance};
}

test('reports stage progress from structured events, never from console text', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const eventsPath = join(tempDir, 'events.jsonl');
  let releaseRun = (): void => {};
  const finished = new Promise<void>(resolve => {
    releaseRun = resolve;
  });

  const {input, output, instance} = renderExecution(eventsPath, async run => {
    assert.equal(run.eventsPath, eventsPath);
    await finished;
    return {...run, exitCode: 0};
  });
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  await pressKey(input, ARROW_DOWN);
  await waitForOutput(output, value => value.includes('(●) Run workflow'));
  output.clearOutput();
  await pressKey(input, ENTER);

  const startedFrame = await waitForOutput(output, value =>
    value.includes('Waiting for Snakemake to schedule jobs'),
  );
  assert.match(startedFrame, /· Resolve inputs\s+0\/0/);
  assert.match(startedFrame, /— Summarize results\s+not implemented/);

  await appendFile(
    eventsPath,
    eventLine({type: 'run-info', jobs: {resolve_reference: 1, resolve_target: 1}, total: 2}) +
      eventLine({type: 'job-started', job_id: 1, rule: 'resolve_reference'}),
  );
  const runningFrame = await waitForOutput(output, value => value.includes('● Resolve inputs'));
  assert.match(runningFrame, /● Resolve inputs\s+0\/2/);
  // validate-inputs was not scheduled, so its outputs are already present in the run directory.
  assert.match(runningFrame, /✔ Validate inputs\s+up to date/);

  await appendFile(
    eventsPath,
    eventLine({type: 'job-finished', job_id: 1}) +
      eventLine({type: 'progress', done: 1, total: 2}) +
      eventLine({type: 'job-started', job_id: 2, rule: 'resolve_target'}) +
      eventLine({type: 'job-finished', job_id: 2}) +
      eventLine({type: 'progress', done: 2, total: 2}),
  );
  releaseRun();

  const finalFrame = await waitForOutput(output, value => value.includes('Workflow run succeeded'));
  assert.match(finalFrame, /✔ Resolve inputs\s+2\/2/);
  assert.match(finalFrame, /2\/2 jobs/);
});

test('shows complementary descriptions only while their stage runs or fails, including wrapped layouts', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-stage-descriptions-'));
  context.after(() => rm(tempDir, {
    recursive: true,
    force: true,
  }));
  const eventsPath = join(tempDir, 'events.jsonl');
  let releaseRun = (): void => {};
  const finished = new Promise<void>(resolve => {
    releaseRun = resolve;
  });
  let started = false;
  const {input, output, instance} = renderExecution(eventsPath, async run => {
    started = true;
    await finished;
    return {
      ...run,
      exitCode: 0,
    };
  });
  context.after(() => {
    releaseRun();
    instance.unmount();
  });
  const frame = (): string => output.readOutput().split('\x1b[G').at(-1)!;
  await rendered(instance);
  await pressKey(input, ARROW_DOWN);
  await pressKey(input, ENTER);
  await waitFor(() => started, 'the injected executor started');
  await appendFile(eventsPath,
    eventLine({
      type: 'run-info',
      jobs: {
        resolve_reference: 1,
        validate_inputs: 1,
      },
      total: 2,
    }) + eventLine({
      type: 'job-started',
      job_id: 1,
      rule: 'resolve_reference',
    }),
  );
  await waitForOutput(output, () => frame().includes('origin-details-marker'));
  assert.ok(!frame().includes('relationship-details-marker'));
  output.columns = 40;
  output.emit('resize');
  await rendered(instance);
  await waitFor(() => frame().includes('origin-details-marker') && frame().split('\n').length <= output.rows, 'wrapped descriptions fit alongside the log');
  output.columns = 200;
  output.emit('resize');
  await rendered(instance);
  await appendFile(eventsPath,
    eventLine({
      type: 'job-finished',
      job_id: 1,
    }) + eventLine({
      type: 'job-started',
      job_id: 2,
      rule: 'validate_inputs',
    }),
  );
  await waitForOutput(output, () => frame().includes('relationship-details-marker') && !frame().includes('origin-details-marker'));
  await appendFile(eventsPath, eventLine({
    type: 'job-failed',
    job_id: 2,
    rule: 'validate_inputs',
  }));
  await waitForOutput(output, () => frame().includes('✖') && frame().includes('relationship-details-marker'));
});

test('marks the failing stage and keeps the reported reason', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const eventsPath = join(tempDir, 'events.jsonl');

  const {input, output, instance} = renderExecution(eventsPath, async run => {
    // Snakemake writes its last events before exiting, so they can arrive after the final
    // poll; the screen drains the file once more before settling on a result.
    await appendFile(
      eventsPath,
      eventLine({type: 'run-info', jobs: {validate_inputs: 1}, total: 1}) +
        eventLine({type: 'job-started', job_id: 0, rule: 'validate_inputs'}) +
        eventLine({
          type: 'job-failed',
          job_id: 0,
          rule: 'validate_inputs',
          logs: ['logs/validate-inputs.log'],
        }),
    );
    return {...run, exitCode: 1};
  });
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  await pressKey(input, ARROW_DOWN);
  await waitForOutput(output, value => value.includes('(●) Run workflow'));
  await pressKey(input, ENTER);

  const frame = await waitForOutput(output, value => value.includes('Workflow run failed'));
  assert.match(frame, /✖ Validate inputs\s+0\/1/);
  assert.match(frame, /Rule validate_inputs failed\./);
  assert.match(frame, /Snakemake exited with code 1\./);
});

test('shows no stage progress for a dry run, which schedules nothing', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));

  const {input, output, instance} = renderExecution(join(tempDir, 'events.jsonl'), async run => {
    assert.equal(run.eventsPath, undefined);
    return {...run, exitCode: 0};
  });
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  await pressKey(input, ENTER);

  const frame = await waitForOutput(output, value => value.includes('Snakemake dry run succeeded'));
  assert.doesNotMatch(frame, /Stages/);
  assert.doesNotMatch(frame, /Summarize results/);
});

test('saves the time the process took and its stage times in the run', async context => {
  context.mock.timers.enable({apis: ['Date'], now: 1_000_000});
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let finish: (() => void) | undefined;
  const eventsPath = join(tempDir, 'events.jsonl');
  const {input, output, instance} = renderExecution(eventsPath, async run => {
    // The events are written before the run can finish, so the saved timing always sees them.
    await appendFile(eventsPath, [
      eventLine({type: 'job-started', job_id: 1, rule: 'validate_inputs', timestamp: new Date(1_000_000).toISOString()}),
      eventLine({type: 'job-finished', job_id: 1, timestamp: new Date(1_042_000).toISOString()}),
    ].join(''));
    return new Promise(resolve => {
      finish = () => resolve({...run, exitCode: 0, peakMemoryBytes: 3_000_000_000});
    });
  });
  context.after(() => instance.unmount());

  await startExecution(input, output);
  await waitFor(() => finish !== undefined, 'the execution started');
  context.mock.timers.tick(65_000);
  finish!();

  // The shown elapsed time follows a real one-second ticker, so only the saved times are checked;
  // the elapsed-time tests cover the display with mocked timers.
  let [saved] = await readExecutionRecords(tempDir);
  for (const timeoutAt = performance.now() + WAIT_TIMEOUT_MS; !saved && performance.now() < timeoutAt;) {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    [saved] = await readExecutionRecords(tempDir);
  }
  assert.deepEqual(saved, {
    started_at: new Date(1_000_000).toISOString(),
    finished_at: new Date(1_065_000).toISOString(),
    duration_seconds: 65,
    exit_code: 0,
    command: '/managed/snakemake',
    stages: {'validate-inputs': 42},
    peak_memory_bytes: 3_000_000_000,
  });
});

test('saves the timing of a stopped or failed execution with the peak memory it reached', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const {input, output, instance} = renderExecution(join(tempDir, 'events.jsonl'), async () => {
    throw Object.assign(new Error('Snakemake run cancelled.'), {peakMemoryBytes: 7_000_000_000});
  });
  context.after(() => instance.unmount());

  await startExecution(input, output);
  await waitFor(() => existsSync(join(tempDir, 'timing.yaml')), 'the timing is saved');
  const [saved] = await readExecutionRecords(tempDir);
  assert.equal(saved?.peak_memory_bytes, 7_000_000_000);
  assert.equal(saved?.exit_code, undefined);
});

test('scrolls back through retained output while the run keeps producing more', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let emit: ((text: string) => void) | undefined;
  let release = (): void => {};
  const finished = new Promise<void>(resolve => {
    release = resolve;
  });

  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async (run, onOutput) => {
      emit = text => onOutput({stream: 'stdout', text});
      await finished;
      return {...run, exitCode: 0};
    },
  );
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  await pressKey(input, ENTER);
  await waitForOutput(output, value => value.includes('Running snakemake dry run'));
  assert.ok(emit);

  // More output than the window holds, so there is something to scroll back to.
  emit(`${Array.from({length: 40}, (_, index) => `log line ${String(index + 1)}`).join('\n')}\n`);
  const tailFrame = await waitForOutput(output, value => value.includes('log line 40'));
  assert.match(tailFrame, /earlier lines/);
  assert.doesNotMatch(tailFrame, /log line 1$/m);

  output.clearOutput();
  await pressKey(input, PAGE_UP);
  const scrolledFrame = await waitForOutput(output, value => value.includes('Snakemake log — line'));
  assert.match(scrolledFrame, /newer lines/);
  assert.match(scrolledFrame, /↑\/↓ — Scroll/);
  const scrolledRange = /line (\d+)–(\d+) of (\d+)/.exec(scrolledFrame);
  assert.ok(scrolledRange);

  // Output arriving while scrolled back must not drag the view forward.
  output.clearOutput();
  emit('log line 41\n');
  const heldFrame = await waitForOutput(output, value => value.includes('of 41'));
  const heldRange = /line (\d+)–(\d+) of 41/.exec(heldFrame);
  assert.equal(heldRange?.[1], scrolledRange[1]);
  assert.equal(heldRange?.[2], scrolledRange[2]);

  // One line down, then back to following the newest output.
  output.clearOutput();
  await pressKey(input, ARROW_DOWN);
  const steppedFrame = await waitForOutput(output, value =>
    value.includes(`line ${String(Number(scrolledRange[1]) + 1)}–`),
  );
  assert.match(steppedFrame, /of 41/);

  output.clearOutput();
  await pressKey(input, 'G');
  const followingFrame = await waitForOutput(output, value => value.includes('log line 41'));
  assert.doesNotMatch(followingFrame, /Snakemake log — line/);

  output.clearOutput();
  await pressKey(input, ARROW_UP);
  await waitForOutput(output, value => value.includes('Snakemake log — line'));

  release();
  await waitForOutput(output, value => value.includes('Snakemake dry run succeeded'));
});

test('reloads persisted results after execution instead of keeping transient metrics', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let loads = 0;
  const resultHandoff: WorkflowResultHandoff = {
    runDirectory: tempDir,
    manifest: {
      schema_version: 1,
      workflow_version: 1,
      id: 'annotation-transfer',
      label: 'Transfer genome annotation',
      description: 'Transfer an annotation.',
      entry_snakefile: 'Snakefile',
      'parameter-definitions': 'manifest.parameters.yaml',
      stages: [],
      artifacts: [],
    },
    loadResult: async runDirectory => {
      loads += 1;
      assert.equal(runDirectory, tempDir);
      return {
        kind: 'incompatible',
        error: {
          kind: 'missing-summary',
          message: 'Unable to read completion summary: file not found',
          path: join(tempDir, 'results/summary.json'),
        },
      };
    },
  };
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async (run, onOutput) => {
      onOutput({stream: 'stdout', text: 'Finished all jobs.\n'});
      return {...run, exitCode: 0};
    },
    undefined,
    resultHandoff,
  );
  context.after(() => instance.unmount());

  await startExecution(input, output);
  await waitFor(() => loads === 1, 'persisted results are loaded');

  // A finished execution stays on the run screen with its log until results are requested.
  await waitForOutput(output, value => value.includes('Finished all jobs.'));
  await rendered(instance);
  assert.doesNotMatch(output.readOutput(), /Unable to read completion summary/);

  output.clearOutput();
  await pressKey(input, ENTER);
  // The results page draws its parts as they load, so wait for the log path as well.
  await waitForOutput(output, value =>
    value.includes('Unable to read completion summary') && /snakemake-execute\.stdout\.log/.test(value));
  assert.equal(loads, 1);

  // Leaving the results returns to the finished run rather than the workflow.
  output.clearOutput();
  await pressKey(input, ESCAPE);
  await waitForOutput(output, value => value.includes('Finished all jobs.'));
});

test('shows process failure together with persisted-result availability', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let loads = 0;
  const resultHandoff: WorkflowResultHandoff = {
    runDirectory: tempDir,
    manifest: {
      schema_version: 1,
      workflow_version: 1,
      id: 'annotation-transfer',
      label: 'Transfer genome annotation',
      description: 'Transfer an annotation.',
      entry_snakefile: 'Snakefile',
      'parameter-definitions': 'manifest.parameters.yaml',
      stages: [],
      artifacts: [],
    },
    loadResult: async () => {
      loads += 1;
      return {
        kind: 'incompatible',
        error: {kind: 'invalid-summary', message: 'Completion summary is corrupt.'},
      };
    },
  };
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async run => ({...run, exitCode: 2}),
    undefined,
    resultHandoff,
  );
  context.after(() => instance.unmount());

  await startExecution(input, output);
  await waitFor(() => loads === 1, 'persisted results are loaded');
  await rendered(instance);
  assert.doesNotMatch(output.readOutput(), /Completion summary is corrupt/);

  // Results of a failed execution can still be opened from the run screen.
  output.clearOutput();
  await pressKey(input, ENTER);
  await waitForOutput(output, value => value.includes('Completion summary is corrupt') && value.includes(tempDir));
});

test('a successful process shows the saved result status when it needs attention', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const explanation = 'Synthetic degraded execution explanation.';
  // Only the shell matters to the finished run; the results page is not opened here.
  const loaded = {
    kind: 'compatible',
    shell: {
      runStatus: 'transfer-degraded',
      status: {
        variant: 'error',
        explanation,
      },
      effectiveCpus: 1,
      linkedPaths: [],
    },
  } as unknown as LoadedWorkflowResult;
  let loads = 0;
  const resultHandoff: WorkflowResultHandoff = {
    runDirectory: tempDir,
    manifest: {
      schema_version: 1,
      workflow_version: 1,
      id: 'annotation-transfer',
      label: 'Transfer genome annotation',
      description: 'Transfer an annotation.',
      entry_snakefile: 'Snakefile',
      'parameter-definitions': 'manifest.parameters.yaml',
      stages: [],
      artifacts: [],
    },
    loadResult: async () => {
      loads += 1;
      return loaded;
    },
  };
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async run => ({...run, exitCode: 0}),
    undefined,
    resultHandoff,
  );
  context.after(() => instance.unmount());

  await startExecution(input, output);
  await waitFor(() => loads === 1, 'persisted results are loaded');
  await waitForOutput(output, value => value.includes(explanation));
});

test('sizes the log window to the terminal instead of a fixed height', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let emit: ((text: string) => void) | undefined;
  let release = (): void => {};
  const finished = new Promise<void>(resolve => {
    release = resolve;
  });

  // A short terminal falls back to the minimum window rather than overflowing the screen.
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async (run, onOutput) => {
      emit = text => onOutput({stream: 'stdout', text});
      await finished;
      return {...run, exitCode: 0};
    },
    15,
  );
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  await pressKey(input, ENTER);
  await waitForOutput(output, value => value.includes('Running snakemake dry run'));
  assert.ok(emit);

  emit(`${Array.from({length: 40}, (_, index) => `log line ${String(index + 1)}`).join('\n')}\n`);
  const frame = await waitForOutput(output, value => value.includes('log line 40'));

  const shown = [...frame.matchAll(/log line (\d+)/g)].map(match => Number(match[1]));
  assert.equal(Math.min(...shown), 36);
  assert.match(frame, /↑ 35 earlier lines/);

  release();
  await waitForOutput(output, value => value.includes('Snakemake dry run succeeded'));
});

test('suspends the home shortcut while the workflow runs', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let releaseRun = (): void => {};
  const finished = new Promise<void>(resolve => {
    releaseRun = resolve;
  });
  const suspensions: (HomeSuspension | undefined)[] = [];
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async run => {
      await finished;
      return {...run, exitCode: 0};
    },
    undefined,
    undefined,
    suspension => suspensions.push(suspension),
  );
  context.after(() => instance.unmount());

  await startExecution(input, output);
  await waitFor(() => suspensions.length === 1, 'the running workflow suspends the shortcut');
  assert.deepEqual(suspensions, ['busy']);

  releaseRun();
  await waitFor(() => suspensions.length === 2, 'the finished workflow releases the shortcut');
  assert.deepEqual(suspensions, ['busy', undefined]);
});

// The follow-up tests observe the injected runner and follow-up callbacks and the notes they
// supply, never the screen's own wording.

/** Selects a start mode by its injected command and starts it. */
async function startMode(input: TestInput, output: TestOutput, mode: 'dry-run' | 'execute'): Promise<void> {
  await waitForOutput(output, value => value.includes('/managed/snakemake --dry-run'));
  if (mode === 'execute') {
    output.clearOutput();
    await pressKey(input, ARROW_DOWN);
    await waitForOutput(output, value => value.includes('/managed/snakemake') && !value.includes('--dry-run'));
  }
  await pressKey(input, ENTER);
}

test('runs the success follow-up only after a successful execution', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const modes: string[] = [];
  let followUps = 0;
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async run => {
      modes.push(run.mode);
      return {...run, exitCode: 0};
    },
    undefined,
    undefined,
    undefined,
    () => {
      followUps += 1;
      return {label: 'Test follow-up running', outcome: Promise.resolve('Test follow-up note')};
    },
  );
  context.after(() => instance.unmount());

  await startMode(input, output, 'dry-run');
  await waitFor(() => modes.length === 1, 'the dry run finishes');
  await rendered(instance);
  assert.equal(followUps, 0);

  // Leaving a finished dry run preselects the execution in the start options.
  output.clearOutput();
  await pressKey(input, ESCAPE);
  await waitForOutput(output, value => value.includes('/managed/snakemake'));
  await pressKey(input, ENTER);
  await waitForOutput(output, value => value.includes('Test follow-up note'));
  assert.deepEqual(modes, ['dry-run', 'execute']);
  assert.equal(followUps, 1);
});

test('shows the finished run while its follow-up is still running', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let finishFollowUp = (_note: string): void => {};
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async run => ({...run, exitCode: 0}),
    undefined,
    undefined,
    undefined,
    () => ({
      label: 'Test follow-up running',
      outcome: new Promise<string>(resolve => {
        finishFollowUp = resolve;
      }),
    }),
  );
  context.after(() => instance.unmount());

  await startMode(input, output, 'execute');
  // The follow-up's label only appears on the finished screen, so the run is shown as finished.
  await waitForOutput(output, value => value.includes('Test follow-up running'));

  finishFollowUp('Test follow-up note');
  await waitForOutput(output, value => value.includes('Test follow-up note'));
});

test('shows a failed follow-up without changing the run', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async run => ({...run, exitCode: 0}),
    undefined,
    undefined,
    undefined,
    () => ({label: 'Test follow-up running', outcome: Promise.reject(new Error('test follow-up failure'))}),
  );
  context.after(() => instance.unmount());

  await startMode(input, output, 'execute');
  await waitForOutput(output, value => value.includes('test follow-up failure'));
});

test('skips the success follow-up when the execution fails', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  let executed = false;
  let followUps = 0;
  const {input, output, instance} = renderExecution(
    join(tempDir, 'events.jsonl'),
    async run => {
      executed = true;
      return {...run, exitCode: 1};
    },
    undefined,
    undefined,
    undefined,
    () => {
      followUps += 1;
      return undefined;
    },
  );
  context.after(() => instance.unmount());

  await startMode(input, output, 'execute');
  await waitFor(() => executed, 'the execution finishes');
  await rendered(instance);
  assert.equal(followUps, 0);
});

const isolateStages = [
  {
    id: 'process',
    label: 'Process',
    rules: ['index', 'align_pair', 'call'],
    per_isolate: {read_pair_rules: ['align_pair'], isolate_rules: ['call']},
  },
];

function renderIsolateExecution(
  eventsPath: string,
  isolates: readonly {id: string; label: string; readPairs: number}[],
  executeRun: (run: WorkflowRun) => Promise<WorkflowRunResult>,
  rows = 40,
  completedIsolates?: () => Promise<ReadonlySet<string>>,
): {input: TestInput; output: TestOutput; instance: ReturnType<typeof render>} {
  const input = new TestInput();
  const output = new TestOutput();
  output.rows = rows;
  const instance = render(
    <WorkflowExecutionScreen
      configurationPath="/run/config.yaml"
      prepareRun={mode => ({
        mode,
        command: `/managed/snakemake${mode === 'dry-run' ? ' --dry-run' : ''}`,
        stdoutLogPath: '/run/logs/stdout.log',
        stderrLogPath: '/run/logs/stderr.log',
        ...(mode === 'execute' ? {eventsPath} : {}),
      })}
      executeRun={executeRun}
      onBack={() => {}}
      inputActive
      stages={isolateStages}
      isolates={isolates}
      completedIsolates={completedIsolates}
    />,
    {
      exitOnCtrlC: false,
      interactive: true,
      patchConsole: false,
      stdin: input as unknown as NodeJS.ReadStream,
      stdout: output as unknown as NodeJS.WriteStream,
    },
  );
  return {input, output, instance};
}

test('follows every isolate through its own jobs and marks only the failing one', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const eventsPath = join(tempDir, 'events.jsonl');
  let releaseRun = (): void => {};
  const finished = new Promise<void>(resolve => {
    releaseRun = resolve;
  });
  const isolates = [
    {id: 'iso-a', label: 'First isolate', readPairs: 2},
    {id: 'iso-b', label: 'Second isolate', readPairs: 1},
  ];
  const {input, output, instance} = renderIsolateExecution(eventsPath, isolates, async run => {
    await finished;
    return {...run, exitCode: 1};
  });
  context.after(() => instance.unmount());

  await startExecution(input, output);
  // Two read pairs and one isolate rule, and one read pair and one isolate rule.
  const pendingFrame = await waitForOutput(output, value => value.includes('First isolate'));
  assert.match(pendingFrame, /· First isolate[^\n]*0\/3/);
  assert.match(pendingFrame, /· Second isolate[^\n]*0\/2/);

  await appendFile(
    eventsPath,
    eventLine({type: 'run-info', jobs: {index: 1, align_pair: 3, call: 2}, total: 6}) +
      eventLine({type: 'job-started', job_id: 1, rule: 'index', wildcards: {}}) +
      eventLine({type: 'job-started', job_id: 2, rule: 'align_pair', wildcards: {isolate: 'iso-a', pair: '1'}}) +
      eventLine({type: 'job-started', job_id: 3, rule: 'align_pair', wildcards: {isolate: 'iso-b', pair: '1'}}) +
      eventLine({type: 'job-finished', job_id: 3}) +
      eventLine({type: 'job-started', job_id: 4, rule: 'call', wildcards: {isolate: 'iso-b'}}),
  );
  output.clearOutput();
  const runningFrame = await waitForOutput(output, value => /● Second isolate[^\n]*1\/2/.test(value));
  assert.match(runningFrame, /● First isolate[^\n]*0\/3 running align pair/);

  await appendFile(
    eventsPath,
    eventLine({type: 'job-failed', job_id: 4, rule: 'call', logs: []}) +
      eventLine({type: 'job-finished', job_id: 2}),
  );
  releaseRun();
  const finalFrame = await waitForOutput(output, value => value.includes('Workflow run failed'));
  assert.match(finalFrame, /✖ Second isolate[^\n]*1\/2 failed/);
  assert.match(finalFrame, /● First isolate[^\n]*1\/3/);
});

test('keeps failing and running isolates visible when the terminal is short', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const eventsPath = join(tempDir, 'events.jsonl');
  const isolates = Array.from({length: 8}, (_, index) => ({
    id: `iso-${String(index + 1)}`,
    label: `Isolate number ${String(index + 1)}`,
    readPairs: 1,
  }));
  const {input, output, instance} = renderIsolateExecution(eventsPath, isolates, async run => {
    await appendFile(
      eventsPath,
      eventLine({type: 'job-started', job_id: 7, rule: 'align_pair', wildcards: {isolate: 'iso-8', pair: '1'}}) +
        eventLine({type: 'job-failed', job_id: 7, rule: 'align_pair', logs: []}),
    );
    return {...run, exitCode: 1};
  }, 16);
  context.after(() => instance.unmount());

  await startExecution(input, output);
  const allOutput = await waitForOutput(output, value => value.includes('Workflow run failed'));
  // Only the final frame counts; earlier frames rightly listed other isolates.
  const frame = allOutput.slice(allOutput.lastIndexOf('Isolates '));
  // A quarter of 16 rows fits four isolates: the failed one first, then the others in order.
  assert.match(frame, /✖ Isolate number 8/);
  assert.match(frame, /· Isolate number 3/);
  assert.ok(!frame.includes('Isolate number 4'));
  assert.match(frame, /… 4 more isolates/);
});

test('completes every isolate once the run succeeds, including reused steps', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const eventsPath = join(tempDir, 'events.jsonl');
  const {input, output, instance} = renderIsolateExecution(
    eventsPath,
    [{id: 'iso-a', label: 'Resumed isolate', readPairs: 1}],
    async run => ({...run, exitCode: 0}),
  );
  context.after(() => instance.unmount());

  await startExecution(input, output);
  const frame = await waitForOutput(output, value => value.includes('Workflow run succeeded'));
  assert.match(frame, /✔ Resumed isolate[^\n]*0\/2 done, 2 steps reused/);
});

test('after a failed run, isolates finished in an earlier attempt show as done, not pending', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const eventsPath = join(tempDir, 'events.jsonl');
  const {input, output, instance} = renderIsolateExecution(
    eventsPath,
    [
      {id: 'iso-a', label: 'Finished earlier', readPairs: 1},
      {id: 'iso-b', label: 'Failing again', readPairs: 1},
      {id: 'iso-c', label: 'Never reached', readPairs: 1},
    ],
    async run => {
      await appendFile(
        eventsPath,
        eventLine({type: 'job-started', job_id: 1, rule: 'call', wildcards: {isolate: 'iso-b'}}) +
          eventLine({type: 'job-failed', job_id: 1, rule: 'call', logs: []}),
      );
      return {...run, exitCode: 1};
    },
    40,
    async () => new Set(['iso-a']),
  );
  context.after(() => instance.unmount());

  await startExecution(input, output);
  const allOutput = await waitForOutput(output, value => value.includes('Workflow run failed'));
  const frame = allOutput.slice(allOutput.lastIndexOf('Isolates '));
  assert.match(frame, /✔ Finished earlier[^\n]*0\/2 done, 2 steps reused/);
  assert.match(frame, /✖ Failing again[^\n]*failed/);
  assert.match(frame, /· Never reached[^\n]*pending/);
});

function renderGatedExecution(
  eventsPath: string,
  executeRun: (run: WorkflowRun) => Promise<WorkflowRunResult>,
  dryRunGate: (run: WorkflowRun) => Promise<{allowed: true} | {allowed: false; reason: string}>,
): {input: TestInput; output: TestOutput; instance: ReturnType<typeof render>} {
  const input = new TestInput();
  const output = new TestOutput();
  const instance = render(
    <WorkflowExecutionScreen
      configurationPath="/run/config.yaml"
      prepareRun={mode => ({
        mode,
        command: `/managed/snakemake${mode === 'dry-run' ? ' --dry-run' : ''} target.json`,
        stdoutLogPath: `/run/logs/snakemake-${mode}.stdout.log`,
        stderrLogPath: `/run/logs/snakemake-${mode}.stderr.log`,
        ...(mode === 'execute' ? {eventsPath} : {}),
      })}
      executeRun={executeRun}
      onBack={() => {}}
      inputActive
      stages={stages}
      dryRunGate={dryRunGate}
    />,
    {
      exitOnCtrlC: false,
      interactive: true,
      patchConsole: false,
      stdin: input as unknown as NodeJS.ReadStream,
      stdout: output as unknown as NodeJS.WriteStream,
    },
  );
  return {input, output, instance};
}

test('runs the execution after its dry run passed the gate, in one start', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const modes: string[] = [];
  const gated: WorkflowRun[] = [];
  const {input, output, instance} = renderGatedExecution(
    join(tempDir, 'events.jsonl'),
    async run => {
      modes.push(run.mode);
      return {...run, exitCode: 0};
    },
    async run => {
      gated.push(run);
      return {allowed: true};
    },
  );
  context.after(() => instance.unmount());

  // The execution is preselected; starting it checks the dry run, then executes.
  await waitForOutput(output, value => value.includes('/managed/snakemake target.json'));
  await pressKey(input, ENTER);
  await waitFor(() => modes.length === 2, 'the execution follows the check');
  assert.deepEqual(modes, ['dry-run', 'execute']);
  assert.equal(gated.length, 1);
  assert.equal(gated[0]?.mode, 'dry-run');
});

test('keeps the dry run available on its own, without executing', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const modes: string[] = [];
  const {input, output, instance} = renderGatedExecution(
    join(tempDir, 'events.jsonl'),
    async run => {
      modes.push(run.mode);
      return {...run, exitCode: 0};
    },
    async () => ({allowed: true}),
  );
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('/managed/snakemake target.json'));
  await pressKey(input, ARROW_UP);
  await waitForOutput(output, value => value.includes('/managed/snakemake --dry-run target.json'));
  await pressKey(input, ENTER);
  await waitForOutput(output, value => value.includes('Snakemake dry run succeeded'));
  assert.deepEqual(modes, ['dry-run']);
});

test('does not execute when the gate refuses the dry run, shows why, and keeps the execution unavailable', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const modes: string[] = [];
  const {input, output, instance} = renderGatedExecution(
    join(tempDir, 'events.jsonl'),
    async run => {
      modes.push(run.mode);
      return {...run, exitCode: 0};
    },
    async () => ({allowed: false, reason: 'Snakemake would also run call_all_sites (1).'}),
  );
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  await pressKey(input, ENTER);
  await waitForOutput(output, value => value.includes('call_all_sites (1)'));
  assert.deepEqual(modes, ['dry-run']);
  output.clearOutput();
  await pressKey(input, ESCAPE);
  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  // Only the dry run can be chosen now.
  await pressKey(input, ARROW_DOWN);
  await pressKey(input, ENTER);
  await waitFor(() => modes.length === 2, 'the second attempt starts');
  assert.deepEqual(modes, ['dry-run', 'dry-run']);
});

test('reads only the events an execution appends, not those of earlier attempts', async context => {
  const tempDir = await mkdtemp(join(tmpdir(), 'workflow-execution-screen-'));
  context.after(() => rm(tempDir, {recursive: true, force: true}));
  const eventsPath = join(tempDir, 'events.jsonl');
  // An earlier attempt failed in validation; this one must not show that failure.
  await appendFile(eventsPath, eventLine({type: 'job-started', job_id: 1, rule: 'validate_inputs'}) +
    eventLine({type: 'job-failed', job_id: 1, rule: 'validate_inputs', message: 'earlier attempt failed', logs: []}));
  const {input, output, instance} = renderGatedExecution(
    eventsPath,
    async run => {
      if (run.mode === 'execute') {
        await appendFile(eventsPath, eventLine({type: 'run-info', jobs: {resolve_reference: 1}, total: 1}) +
          eventLine({type: 'job-started', job_id: 1, rule: 'resolve_reference'}) +
          eventLine({type: 'job-finished', job_id: 1}));
      }
      return {...run, exitCode: 0};
    },
    async () => ({allowed: true}),
  );
  context.after(() => instance.unmount());

  await waitForOutput(output, value => value.includes('Choose how to start this run'));
  output.clearOutput();
  await pressKey(input, ENTER);
  const frame = await waitForOutput(output, value => value.includes('Workflow run succeeded'));
  assert.doesNotMatch(frame, /earlier attempt failed/);
});
