import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {mkdtemp, readdir, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough, Writable} from 'node:stream';
import test, {type TestContext} from 'node:test';
import React from 'react';
import {render} from 'ink';
import {RunComparisonScreen} from '../../src/ui/run-comparison-screen/screen.js';
import {loadComparableRun, RUN_COMPARISONS_DIRECTORY, type RunLoad} from '../../src/workflows/annotation-transfer/run-comparison.js';
import type {WorkflowManifest} from '../../src/workflows/manifest.js';
import type {DiscoveredRun} from '../../src/workflows/run-discovery.js';
import {execution, savedRun, type RunOptions} from '../workflows/annotation-transfer/comparison-fixture.js';
import {pressKey, rendered, waitFor, waitForOutput} from '../wait.js';

class TestInput extends PassThrough {
  readonly isTTY = true;
  setRawMode(_mode: boolean): this { return this; }
  ref(): this { return this; }
  unref(): this { return this; }
}

class TestOutput extends Writable {
  columns = 140;
  rows = 50;
  readonly isTTY = false;
  private output = '';
  override _write(chunk: string | Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.output += chunk.toString();
    callback();
  }
  readonly read = (): string => this.output;
  readonly clear = (): void => {
    this.output = '';
  };
}

const manifest: WorkflowManifest = {
  schema_version: 1,
  workflow_version: 1,
  id: 'annotation-transfer',
  label: 'Transfer annotation',
  description: 'Synthetic.',
  entry_snakefile: 'Snakefile',
  'parameter-definitions': 'manifest.parameters.yaml',
  stages: [],
  artifacts: [],
};

const DOWN = '\x1b[B';
const TAB = '\t';
const ESCAPE = '\x1b';
const PAGE_DOWN = '\x1b[6~';

function discovered(directory: string, id: string): DiscoveredRun {
  return {
    directory,
    metadata: {
      id,
      name: `Run ${id}`,
      workflowId: 'annotation-transfer',
      workflowVersion: 1,
    },
    status: 'completed',
    missingLinkedPaths: 0,
    loaded: {
      kind: 'incompatible',
      error: {
        kind: 'missing-summary',
        message: 'unused',
        path: directory,
      },
    },
  };
}

async function renderScreen(t: TestContext, runs: RunOptions[], options: {rows?: number; columns?: number; loadRun?: (directory: string) => Promise<RunLoad>} = {}) {
  const directories = await Promise.all(runs.map(run => savedRun(run)));
  const discoveredRuns = directories.map((directory, index) => discovered(directory, runs[index]!.id ?? 'run'));
  const outputRoot = await mkdtemp(join(tmpdir(), 'genopilot-comparison-screen-'));
  const input = new TestInput();
  const output = new TestOutput();
  output.rows = options.rows ?? output.rows;
  output.columns = options.columns ?? output.columns;
  let backs = 0;
  let settled = 0;
  const loadRun = options.loadRun ?? loadComparableRun;
  const instance = render(
    <RunComparisonScreen
      runs={discoveredRuns}
      manifest={manifest}
      outputRoot={outputRoot}
      genopilot={{version: '1.2.3', igv: '3.8.9'}}
      inputActive
      onBack={() => {
        backs += 1;
      }}
      loadRun={async directory => {
        try {
          return await loadRun(directory);
        } finally {
          settled += 1;
        }
      }}
      refreshOperations={{
        readCpus: async () => {
          throw new Error('Synthetic refresh configuration failure.');
        },
      }}
    />,
    {
      exitOnCtrlC: false,
      interactive: true,
      patchConsole: false,
      stdin: input as unknown as NodeJS.ReadStream,
      stdout: output as unknown as NodeJS.WriteStream,
    },
  );
  t.after(() => instance.unmount());
  const press = async (key: string): Promise<void> => {
    await pressKey(input, key);
    await rendered(instance);
  };
  // Every run is read once before a test selects any.
  await waitFor(() => settled >= runs.length, 'every run is read');
  await rendered(instance);
  return {instance, output, outputRoot, directories, press, backs: () => backs};
}

/** Export directories that hold their comparison and table files, each written in full. */
function finishedExports(comparisons: string, fileCount = 2): string[] {
  let directories: string[];
  try {
    directories = readdirSync(comparisons);
  } catch {
    return [];
  }
  return directories.map(name => join(comparisons, name)).filter(directory => {
    const files = readdirSync(directory);
    return files.length === fileCount && files.every(file => !file.endsWith('.tmp'));
  });
}

/** Pages down until a frame shows what is expected. */
async function scrollUntil(screen: {press: (key: string) => Promise<void>; output: TestOutput}, expected: (frame: string) => boolean): Promise<void> {
  for (let page = 0; page < 20 && !expected(screen.output.read()); page += 1) {
    screen.output.clear();
    await screen.press(PAGE_DOWN);
  }
  assert.ok(expected(screen.output.read()), 'the expected content is scrolled into view');
}

/** Checks the first two runs and moves to the compare button. */
async function selectFirstTwo(screen: Awaited<ReturnType<typeof renderScreen>>, buttonDistance: number): Promise<void> {
  await screen.press(' ');
  await screen.press(DOWN);
  await screen.press(' ');
  for (let step = 0; step < buttonDistance; step += 1) {
    await screen.press(TAB);
  }
}

test('compares two selected runs with metrics and differences from the baseline, and returns with the selection kept', async t => {
  const screen = await renderScreen(t, [
    {id: 'first'},
    {id: 'second', target: 'corrected', edit: ({summary}) => {
      (summary.metrics as {payload: {proteins: {unresolved_target_bases: {n: number}}}}).payload.proteins.unresolved_target_bases.n = 2;
    }},
  ]);
  // The second run becomes the baseline.
  await screen.press(' ');
  await screen.press(DOWN);
  await screen.press('b');
  await screen.press(TAB);
  screen.output.clear();
  await screen.press('\r');
  const frame = await waitForOutput(screen.output.read, value => value.includes('(baseline)'));
  assert.match(frame, /Run second \(baseline\)/);
  // The first run has three more unresolved bases than the baseline, further down the page.
  await scrollUntil(screen, value => /5 \(\+3\)/.test(value));

  await screen.press(ESCAPE);
  screen.output.clear();
  await screen.press('\r');
  await waitForOutput(screen.output.read, value => value.includes('Run second (baseline)'));
});

test('needs two comparable runs and refuses a mismatch with the field named', async t => {
  const screen = await renderScreen(t, [
    {id: 'first'},
    {id: 'second', edit: ({configuration}) => {
      (configuration.review as {minimum_protein_identity: number}).minimum_protein_identity = 90;
    }},
    {id: 'degraded', edit: ({summary}) => {
      summary.status = 'transfer-degraded';
      summary.execution_health = {status: 'degraded', pipeline_failures: 1, explanation: 'Synthetic.'};
    }},
  ]);
  await screen.press(' ');
  // The degraded run cannot be checked.
  await screen.press(DOWN);
  await screen.press(DOWN);
  await screen.press(' ');
  await screen.press(TAB);
  screen.output.clear();
  await screen.press('\r');
  await waitForOutput(screen.output.read, frame => frame.includes('two'));

  await screen.press(TAB);
  await screen.press(TAB);
  await screen.press(' ');
  await screen.press(TAB);
  await screen.press(TAB);
  screen.output.clear();
  await screen.press('\r');
  const frame = await waitForOutput(screen.output.read, value => value.includes('review.minimum_protein_identity'));
  assert.match(frame, /99.*90/s);
});

test('compares runs whose organism facts differ or are missing without asking', async t => {
  const screen = await renderScreen(t, [
    {id: 'first'},
    {id: 'second', species: null},
  ]);
  await selectFirstTwo(screen, 1);
  screen.output.clear();
  await screen.press('\r');
  const frame = await waitForOutput(screen.output.read, value => value.includes('(baseline)'));
  // Each run's inputs show its recorded organism and taxon.
  assert.match(frame, /Example species \(taxon 42\)/);
});

test('exports the comparison on request and shows where', async t => {
  const screen = await renderScreen(t, [{id: 'first'}, {id: 'second'}]);
  await selectFirstTwo(screen, 1);
  await screen.press('\r');
  await waitForOutput(screen.output.read, frame => frame.includes('(baseline)'));
  assert.deepEqual(await readdir(screen.outputRoot), []);
  await screen.press('e');
  const comparisons = join(screen.outputRoot, RUN_COMPARISONS_DIRECTORY);
  await waitFor(() => finishedExports(comparisons, 3).length === 1 && screen.output.read().includes('comparison.csv'), 'the export is shown');
  const [id] = await readdir(comparisons);
  const exported = JSON.parse(await readFile(join(comparisons, id!, 'comparison.json'), 'utf8')) as {runs: {id: string}[]; tables: {rows: string[]}};
  assert.deepEqual(exported.runs.map(run => run.id), ['first', 'second']);
  // Every row is also written as TSV and CSV, and the success alert names each file.
  assert.deepEqual((await readdir(join(comparisons, id!))).sort(), ['comparison.csv', 'comparison.json', 'comparison.tsv']);
  assert.ok(exported.tables.rows.includes('mapped') && exported.tables.rows.includes('machine'));
  const shown = screen.output.read().replaceAll(/\s+/g, ' ');
  for (const file of ['comparison.json', 'comparison.tsv', 'comparison.csv']) {
    assert.ok(shown.includes(file), file);
  }
});

test('offers a refresh for a run without recorded checksums and reloads it afterwards', async t => {
  const loaded: string[] = [];
  const screen = await renderScreen(t, [
    {id: 'first'},
    {id: 'older', edit: ({provenance}) => {
      delete provenance.assessment;
    }},
  ], {
    loadRun: async directory => {
      loaded.push(directory);
      return loadComparableRun(directory);
    },
  });
  await screen.press(DOWN);
  screen.output.clear();
  await screen.press('r');
  await waitForOutput(screen.output.read, frame => frame.includes('Synthetic refresh configuration failure.'));
  await screen.press(ESCAPE);
  await waitFor(() => loaded.filter(directory => directory === screen.directories[1]).length === 2, 'the refreshed run is read again');
  assert.equal(screen.backs(), 0);
});

test('keeps the selection usable in a short terminal and after resizing', async t => {
  const screen = await renderScreen(t, Array.from({length: 8}, (_, index) => ({id: `run-${String(index)}`})), {rows: 16});
  await waitForOutput(screen.output.read, frame => frame.includes('of 8'));
  for (let step = 0; step < 7; step += 1) {
    await screen.press(DOWN);
  }
  screen.output.clear();
  screen.output.rows = 40;
  screen.output.emit('resize');
  await waitForOutput(screen.output.read, frame => frame.includes('Run run-7') && frame.includes('Run run-0'));
  await screen.press(ESCAPE);
  assert.equal(screen.backs(), 1);
});

test('shows a long input name in full in a narrow window', async t => {
  const longName = 'a-very-long-target-assembly-file-name-from-a-sequencing-centre.fasta';
  const screen = await renderScreen(t, [
    {id: 'first'},
    {id: 'second', edit: ({configuration}) => {
      (configuration.inputs as {target: {fasta: string}}).target.fasta = `/data/${longName}`;
    }},
  ], {columns: 60});
  await selectFirstTwo(screen, 1);
  screen.output.clear();
  await screen.press('\r');
  const frame = await waitForOutput(screen.output.read, value => value.includes('(baseline)'));
  // The name wraps within its value column, so its parts all show without an ellipsis.
  const shown = frame.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[\s│]+/g, '');
  assert.ok(shown.includes(longName), 'the whole name is shown');
});

test('shows run details with differences from the baseline, rounded as they are shown', async t => {
  const screen = await renderScreen(t, [
    {id: 'first', executions: [execution(90, {peakMemoryBytes: 2 * 2 ** 30})]},
    {id: 'second', executions: [execution(90.4, {peakMemoryBytes: 3 * 2 ** 30})]},
  ], {rows: 300});
  await selectFirstTwo(screen, 1);
  screen.output.clear();
  await screen.press('\r');
  // The window fits the whole comparison, so every value is shown without scrolling.
  const frame = await waitForOutput(screen.output.read, value => value.includes('(+1.0 GB)'));
  // Less than a second apart reads as equal, as both durations are shown in whole seconds.
  assert.match(frame, /1 min 30 s \(=\)/);
  assert.doesNotMatch(frame, /\(\+0 s\)/);
});

test('highlights rows with Space and Enter and exports them in each format', async t => {
  const screen = await renderScreen(t, [{id: 'first'}, {id: 'second'}]);
  await selectFirstTwo(screen, 1);
  screen.output.clear();
  await screen.press('\r');
  await waitForOutput(screen.output.read, value => value.includes('(baseline)'));
  // The first two rows: Space highlights one, Enter the next, and Enter again clears it.
  await screen.press(' ');
  await screen.press(DOWN);
  await screen.press('\r');
  await screen.press(DOWN);
  await screen.press('\r');
  await screen.press('\r');
  await screen.press('s');

  const comparisons = join(screen.outputRoot, RUN_COMPARISONS_DIRECTORY);
  const seen = new Set<string>();
  /** The table file of the export a key writes, in a directory of its own. */
  const exported = async (key: string): Promise<string> => {
    await screen.press(key);
    await waitFor(() => finishedExports(comparisons).some(directory => !seen.has(directory)), 'the export is written');
    const directory = finishedExports(comparisons).find(candidate => !seen.has(candidate))!;
    seen.add(directory);
    const files = (await readdir(directory)).filter(file => file !== 'comparison.json');
    assert.equal(files.length, 1);
    return join(directory, files[0]!);
  };
  const tsv = await readFile(await exported('t'), 'utf8');
  assert.deepEqual(tsv.trimEnd().split('\n').slice(1).map(line => line.split('\t')[1]), ['reference_features', 'reference_features_by_type.gene']);
  assert.match(await exported('c'), /\.csv$/);
  assert.match(await exported('x'), /\.xlsx$/);

  // The highlights stay after returning to the selection and comparing the same runs again.
  await screen.press(ESCAPE);
  await screen.press(ESCAPE);
  screen.output.clear();
  await screen.press('\r');
  await waitForOutput(screen.output.read, value => value.includes('(baseline)'));
  await screen.press('s');
  const again = await readFile(await exported('t'), 'utf8');
  assert.equal(again.split('\n').length, tsv.split('\n').length);
});
