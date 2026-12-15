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
import {ThemeProvider} from '@inkjs/ui';
import {inkTheme} from '../../src/ui/ink-theme.js';
import {comparisonWarnings, SequenceAlignmentWindow, GeneDetailsScreen, type GeneChrome} from '../../src/ui/run-results-screen/gene-details.js';
import type {ReviewGene} from '../../src/workflows/annotation-transfer/proteins.js';
import {ExitCleanupContext, useExitCleanups} from '../../src/ui/exit-cleanup.js';
import {readModelComparison} from '../../src/workflows/annotation-transfer/model-comparisons.js';
import {readDocument} from '../../src/docs/documents.js';
import {assessmentFacts, assessmentLabel, functionalOptions, molecularOptions, optionExplanation, variationOptions} from '../../src/workflows/annotation-transfer/review-assessments.js';
import {emptyAssessments} from '../../src/workflows/annotation-transfer/review-assessments.js';
import type {saveGeneVerdict} from '../../src/workflows/annotation-transfer/review-decisions.js';
import {readExecutionRecords} from '../../src/workflows/run-timing.js';
import {geneEvidenceReader, parseSequenceComparison, type SequenceComparison} from '../../src/workflows/annotation-transfer/sequences.js';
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
async function fixture(pairs: 1 | 2 = 2) {
  const directory = await mkdtemp(join(tmpdir(), 'sequence-ui-'));
  await sequenceFixture(directory);
  if (pairs === 2) {
    const path = join(directory, 'results/sequences/genes/marker.json');
    const gene = JSON.parse(await readFile(path, 'utf8'));
    gene.options.push({
      ...gene.options[0],
      reference_transcript: 'second-reference-marker',
      target_transcript: 'second-target-marker',
      target_id: 'second-gene-marker',
      copy_number: 1,
    });
    await writeFile(path, JSON.stringify(gene));
  }
  return directory;
}
function spinnerLine(frame: string): number {
  return frame.split('\n').findIndex(line => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/u.test(line));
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
const reviewGene: ReviewGene = {
  referenceId: 'gene-marker',
  featureType: 'gene',
  reference: {
    seqid: 'GENE_REF',
    start: 4821,
    end: 5000,
    strand: '-',
  },
  target: {
    id: 'target-gene-marker',
    seqid: 'GENE_TGT',
    start: 100,
    end: 279,
    strand: '+',
  },
  transferMethod: 'TAIL42',
  proteinIdentity: 0.75,
  mutations: ['frameshift'],
  category: 'disrupted',
  liftonStatus: ['status-marker'],
  unresolvedBases: 0,
  reasons: ['disrupted'],
  sequenceEquality: 'different',
  sequenceEqualityReason: 'Synthetic unequal protein exports.',
  matchGroup: 'needs_review',
};
const help = async () => [
  {
    id: 'help-marker',
    title: 'Help marker',
    blocks: parseMarkdown('# Help marker\n\nHELP_PAYLOAD_MARKER\n'),
  },
];
function screen(directory: string, onBack: () => void, wrap: (element: React.ReactNode) => React.ReactNode = element => element, support: Partial<React.ComponentProps<typeof GeneDetailsScreen>> = {}) {
  const input = new Input();
  const output = new Output();
  const instance = render(<ThemeProvider theme={inkTheme}>{wrap(<GeneDetailsScreen runDirectory={directory} gene={reviewGene} inputActive onBack={onBack} loadHelp={help} {...support} />)}</ThemeProvider>, {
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

async function comparisonScreen(...args: Parameters<typeof screen>) {
  const shown = screen(...args);
  await waitFor(() => shown.frame().includes(reviewGene.transferMethod), 'the gene facts are shown');
  await pressKey(shown.input, '\x1b[D');
  return shown;
}

test('a page read before stepping opens complete in its first frame and is not read again', async context => {
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const evidence = await geneEvidenceReader(directory).read(reviewGene.referenceId);
  const option = evidence.gene.options[0]!;
  const aligned = option.comparisons.genomic;
  // As saved by extraction: pending until the support workflow aligned it.
  option.comparisons.genomic = {
    ...aligned,
    status: 'pending',
    reason: 'pending-marker',
    alignedReference: '',
    alignedTarget: '',
    markers: '',
  };
  // The previous gene measured the page's frame.
  let chrome: GeneChrome | undefined;
  const previous = screen(directory, () => undefined, undefined, {
    initialTab: 'genomic',
    onChrome: measured => {
      chrome = measured;
    },
  });
  await waitFor(() => chrome !== undefined && previous.frame().includes('||.|::'), 'the previous gene is measured');
  previous.instance.unmount();
  let reads = 0;
  const {output, instance} = screen(directory, () => undefined, undefined, {
    initialTab: 'genomic',
    initialChrome: chrome,
    review: {
      ratingSha256: 'rating',
      latest: {
        number: 1,
        genes: new Map([[reviewGene.referenceId, {
          verdict: 'confirmed',
          reviewer: 'reviewer-marker',
          markedAt: '2026-12-15T10:00:00Z',
          ratingSha256: 'rating',
          note: 'note-marker',
          assessments: {
            genomic: ['SNV'],
            molecular: ['missense'],
            functional: 'uncertain',
          },
        }]]),
      },
    },
    initial: {
      evidence,
      request: {
        state: 'ready',
        comparison: aligned,
        cacheKey: 'cache-marker',
        id: 'request-marker',
        referenceId: reviewGene.referenceId,
        optionIndex: 0,
        mode: 'genomic',
      },
    },
    readComparison: async () => {
      reads += 1;
      return undefined;
    },
  });
  try {
    await rendered(instance);
    const first = stripVTControlCharacters(output.text);
    assert.ok(first.includes('ACGTRN') && first.includes('||.|::'), first);
    assert.ok(!first.includes('Reading'), first);
    // The full layout from the start: the review panel's rows, not its one-line compact form.
    assert.match(first, /reviewer-marker.*\n.*SNV.*\n.*missense.*\n.*uncertain.*\n.*note-marker/);
    assert.equal(reads, 0);
  } finally {
    instance.unmount();
  }
});

test('the Gene tab works without sequence evidence and its sequence tabs return directly to the protein list', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'gene-details-missing-'));
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  let backs = 0;
  let executions = 0;
  const {input, instance, frame} = screen(directory, () => {
    backs += 1;
  }, undefined, {
    executeSupportRun: async run => {
      executions += 1;
      return {
        ...run,
        exitCode: 0,
      };
    },
  });
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes(reviewGene.transferMethod), 'gene facts open first without sequence files');
  assert.ok(frame().includes(reviewGene.reference.seqid), frame());
  assert.equal(spinnerLine(frame()), -1);
  await pressKey(input, '\r');
  await pressKey(input, 'c');
  assert.equal(executions, 0);
  assert.equal(existsSync(join(directory, 'decisions')), false);
  await pressKey(input, '\t');
  await waitFor(() => frame().includes('index.json'), 'the selected sequence tab reports missing evidence');
  await pressKey(input, '\x1b[Z');
  await rendered(instance);
  assert.ok(frame().includes(reviewGene.transferMethod), frame());
  await pressKey(input, '\x1b[D');
  await rendered(instance);
  await pressKey(input, '\x1b');
  assert.equal(backs, 1);
  assert.equal(executions, 0);
});

test('gene facts scroll within a resized viewport and remain available across help', async context => {
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const {input, output, instance, frame} = screen(directory, () => undefined);
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes(reviewGene.transferMethod), 'the gene facts are shown');
  output.columns = 40;
  output.rows = 18;
  output.emit('resize');
  await waitFor(() => frame().split('\n').length <= output.rows && frame().includes(reviewGene.reference.seqid), 'wrapped facts fit the resized viewport');
  assert.ok(!frame().includes(reviewGene.transferMethod), frame());
  for (let page = 0; page < 8 && !frame().includes(reviewGene.transferMethod); page += 1) {
    await pressKey(input, '\x1b[6~');
    await rendered(instance);
  }
  assert.ok(frame().includes(reviewGene.transferMethod), frame());
  assert.ok(frame().split('\n').length <= output.rows, frame());
  await pressKey(input, '?');
  await waitFor(() => frame().includes('HELP_PAYLOAD_MARKER'), 'help opens from the Gene tab');
  await pressKey(input, '\x1b');
  await rendered(instance);
  assert.ok(frame().includes(reviewGene.transferMethod), frame());
  for (let page = 0; page < 8; page += 1) {
    await pressKey(input, '\x1b[5~');
  }
  await rendered(instance);
  assert.ok(frame().includes(reviewGene.reference.seqid), frame());
});

test('a sole transcript/copy opens directly and omits the pair chooser action', async context => {
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  let backs = 0;
  const {input, instance, frame} = await comparisonScreen(directory, () => {
    backs += 1;
  });
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes('||.|'), 'the sole comparison opens without an activation key');
  await pressKey(input, '\t');
  await pressKey(input, '\t');
  await rendered(instance);
  assert.ok(frame().includes('ref-marker'), frame());
  await pressKey(input, '\x1b[B');
  await pressKey(input, '\x1b[B');
  await pressKey(input, '\r');
  await waitFor(() => frame().includes('alternate-marker'), 'the third action opens contigs rather than a redundant chooser');
  await pressKey(input, '\x1b');
  await rendered(instance);
  assert.ok(frame().includes('ref-marker'), frame());
  await pressKey(input, '\x1b');
  assert.equal(backs, 1);
});

test('multiple transcript/copy pairs keep the chooser and open the selected evidence', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const {input, instance, frame} = await comparisonScreen(directory, () => undefined);
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes('second-gene-marker'), 'the available pairs are shown');
  assert.ok(!frame().includes('MAV*'), frame());
  await pressKey(input, '\x1b[B');
  await pressKey(input, '\r');
  await waitFor(() => frame().includes('||.|'), 'the selected comparison opens');
  assert.ok(frame().includes('second-reference-marker') && frame().includes('second-target-marker'), frame());
});

test('selects transcript evidence, switches sequence types, pages synchronously and preserves state across help/resizing', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  let backs = 0;
  const {input, output, instance} = await comparisonScreen(directory, () => {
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
  await pressKey(input, '\t');
  await rendered(instance);
  assert.ok(output.text.includes('5,000 → 4,929') && output.text.includes('100 → 171'));
  output.text = '';
  await pressKey(input, '\x1b[B');
  await pressKey(input, '\r');
  await rendered(instance);
  assert.ok(output.text.includes('4,928 → 4,857') && output.text.includes('172 → 243'));
  output.text = '';
  await pressKey(input, '?');
  await waitForOutput(() => output.text, text => text.includes('HELP_PAYLOAD_MARKER'));
  output.text = '';
  await pressKey(input, '\x1b');
  await rendered(instance);
  assert.ok(output.text.includes('4,928 → 4,857'));
  output.text = '';
  output.columns = 40;
  output.emit('resize');
  await rendered(instance);
  assert.ok(output.text.includes('4,936 → 4,905'));
  output.text = '';
  output.rows = 18;
  output.emit('resize');
  await rendered(instance);
  assert.ok(output.text.includes('gene-marker'));
  await pressKey(input, '\x1b');
  assert.equal(backs, 1);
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
  const {input, output, instance, frame} = await comparisonScreen(directory, () => undefined, undefined, {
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
  await waitFor(() => frame().includes('second-gene-marker'), 'the transcript/copy chooser is ready');
  await rendered(instance);
  assert.equal(reads, 0);
  assert.equal(executions, 0);
  await pressKey(input, '\r');
  await waitFor(() => executions === 1, 'opening the comparison started support execution');
  await rendered(instance);
  assert.ok(frame().includes('MAV*') && frame().includes('MAA*'), frame());
  assert.ok(!frame().includes('||.|'), frame());
  assert.ok(!frame().includes('/support/sequence-comparison/Snakefile'), frame());
  const busyFrame = frame().split('\n');
  const feedbackRow = spinnerLine(frame());
  const referenceRow = busyFrame.findIndex(line => line.includes('MAV*'));
  const targetRow = busyFrame.findIndex(line => line.includes('MAA*'));
  assert.equal(feedbackRow, referenceRow + 1);
  assert.equal(targetRow, feedbackRow + 1);
  assert.ok(!frame().includes('75.00%'), frame());
  assert.equal(busyFrame.filter(line => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/u.test(line)).length, 1);
  await pressKey(input, '\t');
  await rendered(instance);
  assert.ok(frame().includes(reviewGene.transferMethod), frame());
  assert.equal(executions, 1);
  assert.ok(spinnerLine(frame()) >= 0, frame());
  await pressKey(input, '\t');
  await rendered(instance);
  assert.ok(frame().includes('ref-marker'), frame());
  assert.ok(spinnerLine(frame()) > frame().split('\n').findIndex(line => line.includes('› ')), frame());
  await pressKey(input, '\x1b[D');
  await pressKey(input, '\x1b[D');
  await rendered(instance);
  output.columns = 40;
  output.rows = 24;
  output.emit('resize');
  await rendered(instance);
  assert.ok(frame().includes('MAV*') && frame().includes('MAA*'), frame());
  assert.equal(spinnerLine(frame()), frame().split('\n').findIndex(line => line.includes('MAV*')) + 1);
  assert.equal(frame().split('\n').findIndex(line => line.includes('MAA*')), spinnerLine(frame()) + 1);
  assert.ok(frame().split('\n').length <= output.rows, frame());
  output.columns = 80;
  output.rows = 40;
  output.emit('resize');
  await rendered(instance);
  assert.equal(spinnerLine(frame()), feedbackRow);
  assert.equal(executions, 1);
  finish.resolve();
  await waitFor(() => reads >= 2 && frame().includes('||.|') && spinnerLine(frame()) === -1, 'saved alignment was reloaded and loading feedback cleared');
  assert.equal(frame().split('\n').length, busyFrame.length);
  assert.equal(frame().split('\n')[feedbackRow]!.trim(), '||.|');
  assert.equal(frame().split('\n').findIndex(line => line.includes('MAV*')), referenceRow);
  assert.equal(frame().split('\n').findIndex(line => line.includes('MAA*')), targetRow);
  assert.equal(frame().split('\n').findIndex(line => line.includes('› ')), busyFrame.findIndex(line => line.includes('› ')));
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
  const reopened = await comparisonScreen(directory, () => undefined, undefined, {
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

test('a sole pending comparison prepares immediately and reports failures without retry loops', async context => {
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await pendingComparison(directory);
  let calls = 0;
  const {input, output, instance, frame} = await comparisonScreen(directory, () => undefined, undefined, {
    executeSupportRun: async () => {
      calls += 1;
      throw new Error('preparation-failure-marker');
    },
  });
  context.after(() => instance.unmount());
  await waitForOutput(() => output.text, text => text.includes('transcript-marker'));
  await waitFor(() => frame().includes('preparation-failure-marker'), 'automatic preparation failure is visible without an activation key');
  assert.ok(frame().includes('MAV*') && frame().includes('MAA*'), frame());
  await pressKey(input, '\t');
  await pressKey(input, '\t');
  await rendered(instance);
  await pressKey(input, '\x1b[D');
  await pressKey(input, '\x1b[D');
  await waitFor(() => frame().includes('preparation-failure-marker'), 'returning to the failed selection keeps its diagnostic');
  assert.equal(calls, 1);
});

test('saved comparison lookup does not block tab navigation or returning to the protein list', async context => {
  const directory = await fixture();
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  await pendingComparison(directory);
  const lookup = deferred();
  context.after(() => lookup.resolve());
  let reading = false;
  let backs = 0;
  const {input, instance, frame} = await comparisonScreen(directory, () => {
    backs += 1;
  }, undefined, {
    readComparison: async () => {
      reading = true;
      await lookup.promise;
      return undefined;
    },
    executeSupportRun: async (run, _output, signal) => {
      assert.ok(signal);
      await new Promise<void>(resolve => {
        if (signal.aborted) {
          resolve();
        } else {
          signal.addEventListener('abort', () => resolve(), {
            once: true,
          });
        }
      });
      return {
        ...run,
        exitCode: null,
      };
    },
  });
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes('second-gene-marker'), 'the chooser is ready');
  await pressKey(input, '\r');
  await waitFor(() => reading, 'saved comparison lookup is in progress');
  await pressKey(input, '\t');
  await rendered(instance);
  assert.ok(frame().includes(reviewGene.transferMethod), frame());
  await pressKey(input, '\x1b[D');
  await rendered(instance);
  assert.ok(frame().includes('MAV*'), frame());
  await pressKey(input, '\x1b');
  await waitFor(() => backs === 1, 'back finishes without waiting for the saved-result lookup');
  lookup.resolve();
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
      const {input, output, instance, frame} = await comparisonScreen(directory, () => {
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
      await pressKey(input, '\t');
      await rendered(instance);
      assert.ok(frame().includes(reviewGene.transferMethod), frame());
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

test('pending comparison uses the marker row without moving sequences or tables on completion', async context => {
  for (const compact of [false, true]) {
    await context.test(compact ? 'compact' : 'full', async context => {
      const output = new Output();
      output.columns = compact ? 40 : 80;
      const pair = comparisonFixture(true);
      const element = (comparison: SequenceComparison) => <ThemeProvider theme={inkTheme}>
        <SequenceAlignmentWindow comparison={comparison} mode="protein" offset={0} width={30} compact={compact} />
      </ThemeProvider>;
      const instance = render(element(parseSequenceComparison({
        status: 'pending',
        reason: 'pending-comparison-marker',
        reference: pair.reference,
        target: pair.target,
      })), {
        stdout: output as unknown as NodeJS.WriteStream,
        interactive: true,
        patchConsole: false,
      });
      context.after(() => instance.unmount());
      const frame = (): string => stripVTControlCharacters(output.text.split('\x1b[G').at(-1) ?? '').trimEnd();
      await rendered(instance);
      const before = frame().split('\n');
      const reference = before.findIndex(line => line.includes('MAV*'));
      const target = before.findIndex(line => line.includes('MAA*'));
      assert.equal(spinnerLine(frame()), reference + 1);
      assert.equal(target, reference + 2);
      assert.ok(!frame().includes('75.00%'), frame());
      instance.rerender(element(parseSequenceComparison(pair)));
      await rendered(instance);
      const after = frame().split('\n');
      assert.equal(spinnerLine(frame()), -1);
      assert.equal(after.findIndex(line => line.includes('MAV*')), reference);
      assert.equal(after.findIndex(line => line.includes('MAA*')), target);
      assert.equal(after[reference + 1]!.trim(), pair.markers);
      assert.equal(after.length, before.length);
    });
  }
});

test('unavailable comparisons keep rows adjacent and coordinates above both sequences', async () => {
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
  // The reason is shown once, above the review panel, not inside the window.
  assert.ok(!lines.some(line => line.includes('resource-limit-marker')));
  assert.deepEqual(comparisonWarnings(parseSequenceComparison({
    status: 'unavailable',
    reason: 'resource-limit-marker',
    reference: pair.reference,
    target: pair.target,
  })), ['resource-limit-marker']);
});

test('comparison warnings name each missing side once and fall back to the comparison reason', () => {
  const pair = comparisonFixture();
  const missing = {
    status: 'unavailable',
    reason: 'side-missing-marker',
  };
  assert.deepEqual(comparisonWarnings(parseSequenceComparison({
    status: 'unavailable',
    reason: 'general-marker',
    reference: pair.reference,
    target: missing,
  })), ['side-missing-marker']);
  const both = comparisonWarnings(parseSequenceComparison({
    status: 'unavailable',
    reason: 'general-marker',
    reference: missing,
    target: missing,
  }));
  assert.equal(both.length, 2);
  assert.ok(both.every(warning => warning.includes('side-missing-marker')));
  assert.deepEqual(comparisonWarnings(parseSequenceComparison(pair)), []);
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
  for (const value of ['75.00%', '100.00%', '1–4/4']) {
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
    assert.ok(output.text.includes('1-3'));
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
  const {input, output, instance} = await comparisonScreen(directory, () => {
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
  const {input, output, instance, frame} = await comparisonScreen(directory, () => undefined);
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
  const {input, output, instance, frame} = await comparisonScreen(directory, () => undefined, element => <Box flexDirection="column" paddingX={1}>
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
  const {input, output, instance, frame} = await comparisonScreen(directory, () => undefined);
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
  const {input, output, instance, frame} = await comparisonScreen(directory, () => undefined);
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

test('each assessment option has inline help that follows the cursor independently of selections', async context => {
  const documents = [await readDocument(new URL('../../workflows/annotation-transfer/results.md', import.meta.url))];
  const facts = assessmentFacts(emptyAssessments);
  for (const [index, options] of [variationOptions, molecularOptions, functionalOptions].entries()) {
    for (const option of options) {
      assert.ok(optionExplanation(documents, facts[index]!.label, assessmentLabel(option)), option);
    }
  }
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const {input, output, instance, frame} = screen(directory, () => undefined, undefined, {
    review: {
      ratingSha256: 'rating-marker',
    },
    loadHelp: async () => documents,
  });
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes(reviewGene.transferMethod), 'gene facts');
  for (const key of ['m', ' ', '\t']) {
    await pressKey(input, key);
  }
  const hint = (option: string) => optionExplanation(documents, facts[0]!.label, option)!;
  await waitFor(() => frame().includes(hint('SNV')), 'first hint');
  assert.ok(!frame().includes('· —'));
  await pressKey(input, ' ');
  await pressKey(input, '\x1b[C');
  await waitFor(() => frame().includes(hint('MNV')), 'next hint');
  assert.ok(!frame().includes(hint('SNV')));
  assert.match(frame(), /MNV.*SNV/);
  for (const option of variationOptions.slice(1)) {
    await pressKey(input, ' ');
    await pressKey(input, '\x1b[C');
  }
  for (const columns of [55, 80]) {
    output.columns = columns;
    output.rows = 30;
    output.emit('resize');
    await rendered(instance);
    const text = frame().replace(/\s+/g, '');
    assert.ok(text.includes(variationOptions.join(',')), frame());
    assert.ok(text.includes(hint('SNV').replace(/\s+/g, '')), frame());
    assert.ok(frame().split('\n').length <= output.rows, frame());
  }
});

test('the review panel marks the gene on every tab; Esc saves nothing and tab keys stay with the form', async context => {
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const saves: Parameters<typeof saveGeneVerdict>[0][] = [];
  const tabs: string[] = [];
  let saved = 0;
  let fail = true;
  let backs = 0;
  const {input, instance, frame} = screen(directory, () => {
    backs += 1;
  }, undefined, {
    review: {
      ratingSha256: 'rating-marker',
    },
    onTabChange: tab => tabs.push(tab),
    onReviewSaved: () => {
      saved += 1;
    },
    saveVerdict: async request => {
      saves.push(request);
      if (fail) {
        fail = false;
        throw new Error('save-failed-marker');
      }
    },
  });
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes(reviewGene.transferMethod), 'the gene facts are shown');
  // Esc while marking cancels the mark and stays on the page.
  await pressKey(input, 'm');
  await pressKey(input, ' ');
  await pressKey(input, '\x1b');
  await rendered(instance);
  assert.equal(backs, 0);
  assert.equal(saves.length, 0);
  // ←/→ change the verdict while marking, never the tab.
  await pressKey(input, 'm');
  await pressKey(input, '\x1b[C');
  await pressKey(input, '\x1b[C');
  assert.deepEqual(tabs, []);
  // Multi-select two variations and one consequence, then choose a functional assessment.
  for (const key of ['\t', ' ', '\x1b[C', ' ', '\t', ' ', '\t', ' ']) {
    await pressKey(input, key);
  }
  // Rejected needs a note: pressing save without one saves nothing.
  await pressKey(input, '\t');
  await pressKey(input, '\t');
  await pressKey(input, '\r');
  await rendered(instance);
  assert.equal(saves.length, 0);
  await pressKey(input, '\x1b[A');
  await pressKey(input, 'note-marker');
  await pressKey(input, '\t');
  await pressKey(input, '\r');
  await waitFor(() => frame().includes('save-failed-marker'), 'the failed save is reported');
  assert.equal(saved, 0);
  // The draft survives the failed save and is saved again.
  await pressKey(input, '\r');
  await waitFor(() => saved === 1, 'the mark is saved');
  assert.deepEqual(saves.map(save => [save.referenceId, save.verdict, save.note, save.listed]), [
    [reviewGene.referenceId, 'rejected', 'note-marker', true],
    [reviewGene.referenceId, 'rejected', 'note-marker', true],
  ]);
  for (const request of saves) {
    assert.deepEqual(request.assessments, {
      genomic: ['SNV', 'MNV'],
      molecular: ['synonymous'],
      functional: 'likely_preserved',
    });
  }
  // The form is closed again: the arrow keys switch tabs.
  await pressKey(input, '\x1b[D');
  await rendered(instance);
  assert.deepEqual(tabs, ['protein']);
});

test('the saved verdict shows on every tab and the page steps through the list', async context => {
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const steps: string[] = [];
  let views = 0;
  const {input, instance, frame} = screen(directory, () => undefined, undefined, {
    initialTab: 'protein',
    position: {
      index: 1,
      count: 2,
      filter: 'filter-marker',
    },
    review: {
      ratingSha256: 'current-rating',
      latest: {
        number: 1,
        genes: new Map([[reviewGene.referenceId, {
          verdict: 'needs_correction',
          assessments: emptyAssessments,
          note: 'saved-note-marker',
          reviewer: 'reviewer-marker',
          markedAt: '2026-12-15T10:00:00Z',
          ratingSha256: 'earlier-rating',
        }]]),
      },
    },
    onPrevious: () => {
      steps.push('previous');
      return true;
    },
    onNext: () => {
      steps.push('next');
      return true;
    },
    onView: () => {
      views += 1;
    },
  });
  context.after(() => instance.unmount());
  await waitFor(() => frame().includes('MAV*') && frame().includes('saved-note-marker'), 'the initial tab and the saved verdict are shown');
  // The heading names the filter the position counts in.
  assert.ok(frame().includes('filter-marker'), frame());
  await pressKey(input, '\x1b[C');
  await waitFor(() => frame().includes(reviewGene.transferMethod), 'the Gene tab is shown');
  assert.ok(frame().includes('saved-note-marker'), frame());
  await pressKey(input, 'v');
  assert.equal(views, 1);
  // The first listed gene has no previous one.
  await pressKey(input, 'p');
  assert.deepEqual(steps, []);
  await pressKey(input, 'n');
  await waitFor(() => steps.length === 1, 'the next gene is requested');
  assert.deepEqual(steps, ['next']);
});

test('opening the mark form keeps the sequences in place in a full and a short terminal', async context => {
  const directory = await fixture(1);
  context.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const {input, output, instance, frame} = screen(directory, () => undefined, undefined, {
    initialTab: 'protein',
    review: {
      ratingSha256: 'rating-marker',
    },
  });
  context.after(() => instance.unmount());
  for (const [columns, rows] of [[80, 50], [80, 30]]) {
    output.columns = columns!;
    output.rows = rows!;
    output.emit('resize');
    await rendered(instance);
    await waitFor(() => frame().includes('MAV*'), 'the sequences are shown');
    const lines = frame().split('\n');
    const before = lines.findIndex(line => line.includes('MAV*'));
    await pressKey(input, 'm');
    await rendered(instance);
    await pressKey(input, ' ');
    await rendered(instance);
    const editing = frame().split('\n');
    assert.equal(editing.findIndex(line => line.includes('MAV*')), before, frame());
    assert.ok(editing.length <= rows!, frame());
    await pressKey(input, '\x1b');
    await rendered(instance);
  }
});
