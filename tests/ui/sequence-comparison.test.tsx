import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {stripVTControlCharacters} from 'node:util';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {PassThrough, Writable} from 'node:stream';
import test from 'node:test';
import React from 'react';
import {Box, render, Text} from 'ink';
import {SequenceAlignmentWindow, SequenceComparisonScreen} from '../../src/ui/run-results-screen/sequence-comparison.js';
import {ExitCleanupContext, useExitCleanups} from '../../src/ui/exit-cleanup.js';
import {readModelComparison} from '../../src/workflows/annotation-transfer/model-comparisons.js';
import {readExecutionRecords} from '../../src/workflows/run-timing.js';
import {parseSequenceComparison} from '../../src/workflows/annotation-transfer/sequences.js';
import {parseMarkdown} from '../../src/docs/markdown.js';
import {comparisonFixture, inspectionFixture, sequenceFixture} from '../workflows/annotation-transfer/sequence-fixture.js';
import {pressKey, rendered, waitFor, waitForOutput} from '../wait.js';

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
  columns = 80;
  rows = 40;
  readonly isTTY = false;
  text = '';
  override _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: () => void): void {
    this.text += chunk.toString();
    callback();
  }
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(finish => {
    resolve = finish;
  });
  return {
    promise,
    resolve,
  };
}
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'sequence-ui-'));
  await sequenceFixture(directory);
  return directory;
}
async function pendingComparison(directory: string, mode = 'protein') {
  const genePath = join(directory, 'results/sequences/genes/marker.json');
  const gene = JSON.parse(await readFile(genePath, 'utf8'));
  const ready = gene.options[0].comparisons[mode];
  gene.options[0].comparisons[mode] = {
    status: 'pending',
    reason: 'pending-reason-marker',
    reference: ready.reference,
    target: ready.target,
  };
  await writeFile(genePath, JSON.stringify(gene));
  return ready;
}
const help = async () => [
  {
    id: 'help-marker',
    title: 'Help marker',
    blocks: parseMarkdown('# Help marker\n\nHELP_PAYLOAD_MARKER\n'),
  },
];
function screen(directory: string, onBack: () => void, wrap: (element: React.ReactNode) => React.ReactNode = element => element, support: Pick<React.ComponentProps<typeof SequenceComparisonScreen>, 'readComparison' | 'executeSupportRun'> = {}) {
  const input = new Input();
  const output = new Output();
  const instance = render(wrap(<SequenceComparisonScreen runDirectory={directory} referenceId="gene-marker" inputActive onBack={onBack} loadHelp={help} {...support} />), {
    stdin: input as unknown as NodeJS.ReadStream,
    stdout: output as unknown as NodeJS.WriteStream,
    interactive: true,
    patchConsole: false,
    exitOnCtrlC: false,
  });
  return {
    input,
    output,
    instance,
    frame: (): string => stripVTControlCharacters(output.text.split('\x1b[G').at(-1) ?? '').trimEnd(),
  };
}

test('selects transcript evidence, switches sequence types, pages synchronously and preserves state across help/resizing', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  let backs = 0;
  const {input, output, instance} = screen(directory, () => {
    backs += 1;
  });
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  output.text = '';
  await pressKey(input, '\r');
  await rendered(instance);
  assert.ok(output.text.includes('MAV*') && output.text.includes('MAA*'));
  assert.ok(output.text.includes('||.|'));
  output.text = '';
  await pressKey(input, '\t');
  await rendered(instance);
  assert.ok(output.text.includes('5000–4933') && output.text.includes('100–167'));
  output.text = '';
  await pressKey(input, '\x1b[B');
  await pressKey(input, '\r');
  await rendered(instance);
  assert.ok(output.text.includes('4932–4865') && output.text.includes('168–235'));
  output.text = '';
  await pressKey(input, '?');
  await waitForOutput(() => output.text, text => text.includes('HELP_PAYLOAD_MARKER'));
  output.text = '';
  await pressKey(input, '\x1b');
  await rendered(instance);
  assert.ok(output.text.includes('4932–4865'));
  output.text = '';
  output.columns = 40;
  output.emit('resize');
  await rendered(instance);
  assert.ok(output.text.includes('4944–4917'));
  output.text = '';
  output.rows = 18;
  output.emit('resize');
  await rendered(instance);
  assert.ok(output.text.includes('gene-marker'));
  await pressKey(input, '\x1b');
  assert.equal(backs, 1);
});

test('manual contig selection requires an explicit save and only prepares a Snakemake command', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const {input, output, instance} = screen(directory, () => undefined);
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  await pressKey(input, '\r');
  await rendered(instance);
  for (let index = 0; index < 3; index += 1) {
    await pressKey(input, '\x1b[B');
  }
  await pressKey(input, '\r');
  await rendered(instance);
  await pressKey(input, '\x1b[B');
  await pressKey(input, '\r');
  await rendered(instance);
  const decisions = join(directory, 'decisions/sequence-inspections');
  assert.equal(existsSync(decisions), false);
  await pressKey(input, '\r');
  const savedNames = (): string[] => existsSync(decisions) ? readdirSync(decisions).filter(name => /^[a-f0-9]{32}\.yaml$/.test(name)) : [];
  await waitFor(() => savedNames().length === 1, 'the inspection decision is saved');
  const name = savedNames()[0]!;
  const decision = JSON.parse(await readFile(join(decisions, name), 'utf8'));
  assert.equal(decision.target_contig, 'alternate-marker');
  assert.equal(decision.origin, 'user-selected');
  await waitForOutput(() => output.text, text => text.includes(name));
  assert.equal(existsSync(join(directory, 'results/sequence-inspections')), false);
  await pressKey(input, '\x1b');
  await rendered(instance);
});

test('automatically prepares only the opened comparison and refreshes its saved alignment without manual execution controls', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const ready = await pendingComparison(directory);
  let reads = 0;
  let executions = 0;
  const finish = deferred();
  context.after(() => finish.resolve());
  const {input, output, instance, frame} = screen(directory, () => undefined, undefined, {
    readComparison: async (selection, signal) => {
      const result = await readModelComparison(selection, signal);
      reads += 1;
      return result;
    },
    executeSupportRun: async run => {
      if (run.mode === 'dry-run') {
        await mkdir(dirname(run.dryRunEventsPath!), {
          recursive: true,
        });
        await writeFile(run.dryRunEventsPath!, JSON.stringify({
          schema_version: 1,
          type: 'run-info',
          jobs: {
            compare_sequences: 1,
          },
          total: 1,
        }) + '\n');
      } else {
        executions += 1;
        await finish.promise;
        const path = run.arguments[run.arguments.indexOf('--configfile') + 1]!;
        const decision = JSON.parse(await readFile(path, 'utf8'));
        assert.equal(decision.mode, 'protein');
        assert.equal(decision.option_index, 0);
        const relative = `results/sequence-comparisons/${decision.cache_key}/${decision.request_id}/comparison.json`;
        const content = JSON.stringify({
          schema_version: 1,
          evidence: 'transferred-model',
          decision,
          comparison: ready,
        });
        await mkdir(dirname(join(directory, relative)), {
          recursive: true,
        });
        await writeFile(join(directory, relative), content);
        await writeFile(join(dirname(join(directory, relative)), 'provenance.json'), JSON.stringify({
          schema_version: 1,
          origin: 'generated',
          decision: `decisions/sequence-comparisons/${decision.cache_key}/${decision.request_id}.yaml`,
          artifact: {
            path: relative,
            sha256: createHash('sha256').update(content).digest('hex'),
          },
        }));
      }
      return {
        ...run,
        exitCode: 0,
      };
    },
  });
  context.after(() => instance.unmount());
  await waitFor(() => reads === 1, 'saved comparison lookup finished');
  await rendered(instance);
  assert.equal(executions, 0);
  await pressKey(input, '\r');
  await waitFor(() => executions === 1, 'opening the comparison started support execution');
  await rendered(instance);
  assert.ok(frame().includes('MAV*') && frame().includes('MAA*'), frame());
  assert.ok(!frame().includes('||.|'), frame());
  assert.ok(!frame().includes('/support/sequence-comparison/Snakefile'), frame());
  await pressKey(input, '\t');
  await rendered(instance);
  assert.ok(frame().includes('ref-marker'), frame());
  await pressKey(input, '\x1b[D');
  await rendered(instance);
  assert.equal(executions, 1);
  finish.resolve();
  await waitFor(() => reads >= 2 && frame().includes('||.|'), 'saved alignment was reloaded automatically');
  assert.ok(frame().includes('MAV*') && frame().includes('MAA*'), frame());
  assert.equal(executions, 1);
  const saved = await readModelComparison({
    runDirectory: directory,
    referenceId: 'gene-marker',
    optionIndex: 0,
    mode: 'protein',
  });
  assert.ok(saved);
  const timing = await readExecutionRecords(join(directory, 'logs/sequence-comparisons', saved.cacheKey, saved.id));
  assert.equal(timing.length, 1);
  assert.equal(timing[0]!.exit_code, 0);
  assert.ok(timing[0]!.command.includes('/support/sequence-comparison/Snakefile'));
  assert.equal(existsSync(join(directory, 'timing.yaml')), false);
  instance.unmount();
  const reopened = screen(directory, () => undefined, undefined, {
    executeSupportRun: async () => {
      executions += 1;
      throw new Error('A saved comparison must not start a process.');
    },
  });
  context.after(() => reopened.instance.unmount());
  await waitForOutput(() => reopened.output.text, text => text.includes('transcript-marker'));
  await pressKey(reopened.input, '\r');
  await waitFor(() => reopened.frame().includes('||.|'), 'a fresh visit reuses the saved alignment');
  assert.equal(executions, 1);
});

test('automatic preparation reports failures without continuously retrying them', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await pendingComparison(directory);
  let calls = 0;
  const {input, output, instance, frame} = screen(directory, () => undefined, undefined, {
    executeSupportRun: async () => {
      calls += 1;
      throw new Error('preparation-failure-marker');
    },
  });
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  await pressKey(input, '\r');
  await waitFor(() => frame().includes('preparation-failure-marker'), 'failure is visible on the comparison');
  assert.ok(frame().includes('MAV*') && frame().includes('MAA*'), frame());
  await pressKey(input, '\t');
  await rendered(instance);
  await pressKey(input, '\x1b[D');
  await waitFor(() => frame().includes('preparation-failure-marker'), 'returning to the failed selection keeps its diagnostic');
  assert.equal(calls, 1);
});

test('back and confirmed exit cancel automatic preparation and wait for process cleanup', async context => {
  for (const exit of ['back', 'confirmed-exit']) {
    await context.test(exit, async context => {
      const directory = await fixture();
      context.after(() => rm(directory, {
        recursive: true,
        force: true,
      }));
      await pendingComparison(directory);
      let calls = 0;
      let backs = 0;
      let cleanup: (() => Promise<void>) | undefined;
      function WithCleanup({children}: {
        children: React.ReactNode;
      }) {
        const {register, finish} = useExitCleanups();
        cleanup = finish;
        return <ExitCleanupContext.Provider value={register}>{children}</ExitCleanupContext.Provider>;
      }
      const aborted = deferred();
      const release = deferred();
      context.after(() => release.resolve());
      const {input, output, instance} = screen(directory, () => {
        backs += 1;
      }, element => <WithCleanup>{element}</WithCleanup>, {
        executeSupportRun: async (run, _output, signal) => {
          calls += 1;
          assert.ok(signal);
          signal.addEventListener('abort', () => aborted.resolve(), {
            once: true,
          });
          await release.promise;
          return {
            ...run,
            exitCode: 0,
          };
        },
      });
      context.after(() => instance.unmount());
      await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
      await pressKey(input, '\r');
      await waitFor(() => calls === 1, 'automatic preview started');
      let finishedExit: Promise<void> | undefined;
      if (exit === 'back') {
        await pressKey(input, '\x1b');
      } else {
        assert.ok(cleanup);
        finishedExit = cleanup().then(() => {
          backs += 1;
        });
      }
      await aborted.promise;
      assert.equal(backs, 0);
      release.resolve();
      await waitFor(() => backs === 1, 'exit waits for process cleanup');
      await finishedExit;
      assert.equal(calls, 1);
    });
  }
});

test('unaligned rows are adjacent and their coordinates stay above both sequences', async () => {
  const output = new Output();
  const pair = comparisonFixture();
  const instance = render(<SequenceAlignmentWindow comparison={parseSequenceComparison({
    status: 'unavailable',
    reason: 'resource-limit-marker',
    reference: pair.reference,
    target: pair.target,
  })} mode="genomic" offset={0} width={30} />, {
    stdout: output as unknown as NodeJS.WriteStream,
    interactive: false,
    patchConsole: false,
  });
  await rendered(instance);
  instance.unmount();
  const lines = stripVTControlCharacters(output.text).split('\n');
  const reference = lines.findIndex(line => line.includes(pair.reference.sequence.slice(0, 30)));
  const target = lines.findIndex(line => line.includes(pair.target.sequence.slice(0, 30)));
  assert.ok(reference > 0);
  assert.equal(target, reference + 1);
  assert.ok(lines.findIndex(line => line.includes('ref-marker')) < reference);
  assert.ok(lines.findIndex(line => line.includes('target-marker')) < reference);
  assert.ok(lines.some(line => line.includes('resource-limit-marker')));
});

test('shared comparison tables keep reference/target boundaries and exceptional coding diagnostics in separate cells', async () => {
  const output = new Output();
  const reference = {
    hasCds: true,
    startingPhase: '0',
    annotatedCdsLength: 180,
    exportedCdsLength: 180,
    start: 'present',
    stop: 'present',
    internalStops: 0,
    unsupportedTranslation: false,
  };
  const target = {
    ...reference,
    startingPhase: '1',
    annotatedCdsLength: 183,
    start: 'missing-or-partial',
    internalStops: 2,
  };
  let height = 0;
  const instance = render(<SequenceAlignmentWindow comparison={parseSequenceComparison(comparisonFixture(true))} mode="protein" offset={0} width={30} referenceDiagnostic={reference} targetDiagnostic={target} onFullHeight={value => {
    height = value;
  }} />, {
    stdout: output as unknown as NodeJS.WriteStream,
    interactive: false,
    patchConsole: false,
  });
  await rendered(instance);
  instance.unmount();
  const text = stripVTControlCharacters(output.text);
  const lines = text.split('\n');
  assert.ok(lines.some(line => line.includes(reference.start) && line.includes(target.start)), text);
  assert.ok(lines.some(line => /180\s+183/.test(line)), text);
  assert.ok(lines.some(line => /0\s+2/.test(line)), text);
  for (const value of ['75.0%', '100.0%', '1–4/4']) {
    const row = lines.find(line => line.includes(value));
    assert.ok(row, text);
    assert.ok(!row.includes('·'), row);
  }
  assert.ok(height > 0);
});

test('markers and residue/coordinate data remain visible without color', async () => {
  const output = new Output();
  const instance = render(<SequenceAlignmentWindow comparison={parseSequenceComparison(comparisonFixture(true))} mode="protein" offset={0} width={30} />, {
    stdout: output as unknown as NodeJS.WriteStream,
    interactive: true,
    patchConsole: false,
  });
  try {
    await rendered(instance);
    assert.ok(output.text.includes('MAV*') && output.text.includes('MAA*'), output.text);
    assert.ok(output.text.includes('||.|'));
    assert.ok(output.text.includes('1–3'));
    assert.ok(!/\x1b\[\d+m/.test(output.text));
  } finally {
    instance.unmount();
  }
});

test('missing sequence artifacts remain a failure view that can be left', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'sequence-ui-missing-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  let backed = false;
  const {input, output, instance} = screen(directory, () => {
    backed = true;
  });
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('index.json'));
  await pressKey(input, '\x1b');
  assert.equal(backed, true);
});

test('wrapped chrome and exceptional diagnostic tables stay within the viewport after resizing', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const genePath = join(directory, 'results/sequences/genes/marker.json');
  const gene = JSON.parse(await readFile(genePath, 'utf8'));
  Object.assign(gene.options[0].diagnostics.target, {
    starting_phase: '1',
    internal_stops: 2,
    annotated_cds_length: 183,
    start: 'missing-or-partial',
  });
  await writeFile(genePath, JSON.stringify(gene));
  const {input, output, instance, frame} = screen(directory, () => undefined);
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  await pressKey(input, '\r');
  await rendered(instance);
  for (const [columns, rows] of [[80, 50], [40, 24], [40, 18], [80, 24], [32, 18], [40, 12], [24, 18], [80, 40], [80, 50]]) {
    output.text = '';
    output.columns = columns!;
    output.rows = rows!;
    output.emit('resize');
    await rendered(instance);
    const visible = frame();
    assert.ok(visible.length > 0);
    assert.ok(visible.split('\n').length <= rows!, `${columns} × ${rows}:\n${visible}`);
    if (columns! >= 32 && rows! >= 18) {
      assert.ok(visible.includes('› '), visible);
    }
    if (columns === 40 && rows === 24) {
      assert.ok(visible.includes('MAV*') && visible.includes('MAA*'), visible);
    }
  }
});

test('surrounding application banners and footers are included in the resize budget', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const {input, output, instance, frame} = screen(directory, () => undefined, element => <Box flexDirection="column" paddingX={1}>
    <Box borderStyle="round" flexDirection="column" paddingX={1}>
      <Text>{'metadata-marker '.repeat(5)}</Text>
      <Text>{'description-marker '.repeat(4)}</Text>
    </Box>
    <Text>{'cwd-marker/'.repeat(7)}</Text>
    <Box marginTop={1} flexDirection="column">{element}</Box>
    <Box marginTop={1}><Text wrap="truncate">outer-footer-marker</Text></Box>
  </Box>);
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  await pressKey(input, '\r');
  await rendered(instance);
  for (const [columns, rows] of [[40, 24], [80, 24], [40, 40], [80, 40]]) {
    output.text = '';
    output.columns = columns!;
    output.rows = rows!;
    output.emit('resize');
    await rendered(instance);
    const visible = frame();
    assert.ok(visible.includes('outer-footer-marker'), visible);
    assert.ok(visible.split('\n').length <= rows!, `${columns} × ${rows}:\n${visible}`);
  }
  assert.ok(frame().includes('MAV*') && frame().includes('MAA*'), frame());
});

test('returning to model evidence activates the action that is visibly selected after the list shrinks', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await inspectionFixture(directory);
  const {input, output, instance, frame} = screen(directory, () => undefined);
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  await pressKey(input, '\r');
  await rendered(instance);
  for (let index = 0; index < 4; index += 1) {
    await pressKey(input, '\x1b[B');
  }
  output.text = '';
  await pressKey(input, '\r');
  await rendered(instance);
  assert.ok(frame().includes('inspection-origin-marker'), frame());
  await pressKey(input, '\r');
  await rendered(instance);
  await pressKey(input, '\x1b[B');
  await pressKey(input, '\r');
  await rendered(instance);
  output.text = '';
  await pressKey(input, '\r');
  await rendered(instance);
  assert.ok(frame().includes('inspection-origin-marker'), frame());
});

test('an incomplete inspection does not hide model evidence and an explicit retry retains all original files', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const original = await inspectionFixture(directory);
  await writeFile(original.artifactPath, '{\n');
  const originals = [original.decisionPath, original.artifactPath, original.provenancePath];
  const before = await Promise.all(originals.map(path => readFile(path)));
  const {input, output, instance, frame} = screen(directory, () => undefined);
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  await pressKey(input, '\r');
  await rendered(instance);
  assert.ok(frame().includes('MAV*'));
  for (let index = 0; index < 4; index += 1) {
    await pressKey(input, '\x1b[B');
  }
  await pressKey(input, '\r');
  await rendered(instance);
  output.text = '';
  await pressKey(input, '\r');
  await rendered(instance);
  assert.ok(frame().includes(original.choice.id), frame());
  for (const [columns, rows] of [[40, 18], [40, 12], [80, 40]]) {
    output.text = '';
    output.columns = columns!;
    output.rows = rows!;
    output.emit('resize');
    await rendered(instance);
    assert.ok(frame().split('\n').length <= rows!, frame());
    assert.ok(frame().includes('› '), frame());
  }
  assert.deepEqual(await Promise.all(originals.map(path => readFile(path))), before);
  await pressKey(input, '\r');
  const decisions = join(directory, 'decisions/sequence-inspections');
  const savedNames = (): string[] => readdirSync(decisions).filter(name => /^[a-f0-9]{32}\.yaml$/.test(name));
  await waitFor(() => savedNames().length === 2, 'the linked retry decision is saved');
  const retryName = savedNames().find(name => name !== `${original.choice.id}.yaml`)!;
  const retry = JSON.parse(await readFile(join(decisions, retryName), 'utf8'));
  assert.equal(retry.retry_of, original.choice.id);
  assert.equal(retry.target_contig, original.choice.targetContig);
  assert.deepEqual(await Promise.all(originals.map(path => readFile(path))), before);
  assert.equal(existsSync(join(directory, 'results/sequence-inspections', retryName.slice(0, -5))), false);
  await waitForOutput(() => output.text.replace(/\s/g, ''), text => text.includes(retryName));
});
