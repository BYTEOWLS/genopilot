import assert from 'node:assert/strict';
import {PassThrough, Writable} from 'node:stream';
import {emptyAssessments} from '../../src/workflows/annotation-transfer/review-assessments.js';
import type {readReviewState, saveGeneVerdict} from '../../src/workflows/annotation-transfer/review-decisions.js';
import test from 'node:test';
import {stripVTControlCharacters} from 'node:util';
import React from 'react';
import {render} from 'ink';
import {
  missingResultPaths,
  RunResultsScreen,
  runSupportPaths,
} from '../../src/ui/run-results-screen/screen.js';
import type {WorkflowManifest} from '../../src/workflows/manifest.js';
import type {WorkflowExecutionOutcome} from '../../src/ui/new-run-screen/workflow-execution.js';
import {
  annotationTransferShell,
  type CompatibleAnnotationTransferResult,
  type LoadedWorkflowResult,
} from '../../src/workflows/results.js';
import type {DocumentsLoader} from '../../src/docs/documents.js';
import {parseMarkdown} from '../../src/docs/markdown.js';
import {proteinFilters, type ReviewGene} from '../../src/workflows/annotation-transfer/proteins.js';
import {genoPilotSummary} from '../../src/browser/contract.js';
import {readRunCitation, type Document} from '../../src/docs/documents.js';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {testMachine} from '../workflows/machine.js';
import {pressKey, rendered, waitFor, waitForOutput} from '../wait.js';

class TestInput extends PassThrough {
  readonly isTTY = true;
  setRawMode(_mode: boolean): this { return this; }
  ref(): this { return this; }
  unref(): this { return this; }
}

class TestOutput extends Writable {
  columns = 240;
  rows = 100;
  readonly isTTY = false;
  private output = '';
  override _write(chunk: string | Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.output += chunk.toString();
    callback();
  }
  readOutput(): string { return this.output; }
  clearOutput(): void { this.output = ''; }
}

const ARROW_DOWN = '\x1b[B';
const ARROW_UP = '\x1b[A';
const ARROW_LEFT = '\x1b[D';
const PAGE_DOWN = '\x1b[6~';
const ESCAPE = '\x1b';
const HELP = '?';
const TAB = '\t';
const SHIFT_TAB = '\x1b[Z';

const manifest: WorkflowManifest = {
  schema_version: 1,
  workflow_version: 1,
  id: 'annotation-transfer',
  label: 'Transfer genome annotation',
  description: 'Transfer an annotation.',
  entry_snakefile: 'Snakefile',
  'parameter-definitions': 'manifest.parameters.yaml',
  stages: [],
  artifacts: [],
};

function path(name: string, available = true) {
  return {path: `results/${name}`, absolutePath: `/runs/result-42/results/${name}`, available};
}

function compatibleResult(): CompatibleAnnotationTransferResult {
  const loaded: Omit<CompatibleAnnotationTransferResult, 'shell'> = {
    kind: 'compatible',
    workflow: {id: 'annotation-transfer', version: 1},
    configuration: {
      schema_version: 2,
      workflow_id: 'annotation-transfer',
      workflow_version: 1,
      genopilot: {version: '1.2.3', igv: '3.8.9'},
      inputs: {
        reference: {source: 'local', fasta: '/data/reference.fa', gff3: '/data/reference.gff3'},
        target: {source: 'local', fasta: '/data/target.fa'},
      },
      lifton: {profile: 'same-species'},
      review: {minimum_protein_identity: 99},
      resources: {cpu_mode: 'automatic', effective_cpus: 7, machine: testMachine},
      run: {
        output_root: '/runs',
        id: 'result-42',
        name: 'Synthetic transfer',
        description: 'A deliberately distinctive result.',
        created_at: '2026-09-05T20:00:00.000Z',
      },
    },
    result: {
      generatedAt: '2026-09-05T20:12:00.000Z',
      run: {id: 'result-42', createdAt: '2026-09-05T20:00:00.000Z', effectiveCpus: 7},
      status: 'completed-with-warnings',
      statusExplanation: 'Completed with one validation warning.',
      transfer: {
        referenceFeatures: 137,
        referenceFeaturesByType: {gene: 137},
        mappedFeatures: 131,
        mappedFeaturesByType: {gene: 131},
        unmappedFeatures: 6,
        unmappedFeaturesByType: {gene: 6},
        mappingFraction: 131 / 137,
        targetFeatureCopies: 134,
        targetFeatureCopiesByType: {gene: 134},
        featuresWithExtraCopies: 2,
        featuresWithExtraCopiesByType: {gene: 2},
        extraCopies: 3,
        miniprotRescues: 11,
        transferMethodsByTargetCopy: {Liftoff: 123, miniprot: 11},
        changedPrimaryProteinCodingFeatures: 19,
        mutationClassificationsByTargetCopy: {frameshift: 4, nonsynonymous: 15},
        dnaIdentityByTranscriptModel: {unit: 'transcript_model', count: 20, minimum: 0.91, mean: 0.96, maximum: 1, roundedCount: 0},
        proteinIdentityByTranscriptModel: {unit: 'transcript_model', count: 0, minimum: null, mean: null, maximum: null, unavailableReason: 'No protein values.', roundedCount: 0},
      },
      validation: {status: 'passed', errors: 0, warnings: 1},
      proteins: {
        minimumProteinIdentityPercent: 99,
        ratedGenes: 120,
        genesByCategory: {unmapped: 0, lost: 0, disrupted: 1, inframe_indel: 0, substitutions: 1, unchanged: 118},
        genesByReviewReason: {
          unmapped_or_lost: 0,
          disrupted: 1,
          below_threshold: 2,
          unresolved_bases: 0,
          sequence_disagreement: 0,
        },
        genesListedForReview: 2,
        genesByMatch: {
          exactMatch: 117,
          nearMatch: 1,
          needsReview: 2,
          unverified: 0,
        },
        unresolvedTargetBases: {n: 0, other: 0},
      },
      definitions: {
        metrics: {mapped_features: 'Persisted definition sentinel for mapped features.'},
        detailColumns: {},
      },
      reports: {
        feature_transfer: path('feature-transfer.tsv'),
        aggregated_metrics: path('metrics.json'),
        completion_summary: path('summary.json'),
        validation: path('validation.json', false),
      },
      evidence: {
        raw_gff3: {...path('annotation/lifton.raw.gff3')},
        lifton_diagnostics: {...path('annotation/lifton_output')},
        run_manifest: {...path('annotation/lifton_output/run_manifest.json')},
        completeness_by_feature_type: {...path('annotation/lifton_output/stats/completeness.txt')},
        mapped_features: {...path('annotation/lifton_output/stats/mapped.txt')},
        mapped_transcripts: {...path('annotation/lifton_output/stats/transcripts.txt')},
        unmapped_features: {...path('annotation/lifton_output/stats/unmapped.txt')},
        extra_copy_features: {...path('annotation/lifton_output/stats/copies.txt')},
        selected_feature_types: {...path('annotation/lifton_output/types.txt')},
      },
      metricsPath: path('metrics.json'),
    },
  };
  return {...loaded, shell: annotationTransferShell(loaded.result, loaded.configuration.resources.effective_cpus)};
}

/** Recomputes the shell after a test changed the annotation-transfer result it derives from. */
function refreshed(loaded: LoadedWorkflowResult): LoadedWorkflowResult {
  if (loaded.kind !== 'compatible' || loaded.workflow.id !== 'annotation-transfer') {
    return loaded;
  }
  const annotation = loaded as CompatibleAnnotationTransferResult;
  const {timing} = annotation.shell;
  return {
    ...annotation,
    shell: {...annotationTransferShell(annotation.result, annotation.configuration.resources.effective_cpus), ...(timing ? {timing} : {})},
  };
}

/** Result help as a stand-in document; the packaged pages are tested on their own. */
const helpDocuments: DocumentsLoader = async () => [
  {id: 'results', title: 'Results', blocks: parseMarkdown('# Results\n\n' + 'Filler line.\n\n'.repeat(30) + 'Result help sentinel.')},
  {id: 'run-results', title: 'Run results', blocks: parseMarkdown('# Run results\n\nRun help.')},
];

function renderScreen(
  loaded: LoadedWorkflowResult,
  options: {
    rows?: number;
    inputActive?: boolean;
    onBack?: () => void;
    pathExists?: (path: string) => boolean;
    formatDateTime?: (value: string) => string;
    loadHelp?: DocumentsLoader;
    readReviewGenes?: (options: {path: string; signal?: AbortSignal}) => Promise<ReviewGene[]>;
    readReviewDecisions?: typeof readReviewState;
    saveVerdict?: typeof saveGeneVerdict;
    readCitation?: (runDirectory: string) => Promise<Document | undefined>;
    executionOutcome?: WorkflowExecutionOutcome;
  } = {},
): {input: TestInput; output: TestOutput; frame: () => string; settle: () => Promise<void>; unmount: () => void} {
  const input = new TestInput();
  const output = new TestOutput();
  output.rows = options.rows ?? output.rows;
  const instance = render(
    <RunResultsScreen
      runDirectory="/runs/result-42"
      manifest={manifest}
      loaded={refreshed(loaded)}
      inputActive={options.inputActive ?? false}
      onBack={options.onBack}
      executionOutcome={options.executionOutcome}
      pathExists={options.pathExists ?? (() => true)}
      formatDateTime={options.formatDateTime ?? (value => `formatted:${value}`)}
      loadHelp={options.loadHelp ?? helpDocuments}
      readReviewGenes={options.readReviewGenes}
      readReviewDecisions={options.readReviewDecisions ?? (async () => ({ratingSha256: 'rating-sentinel'}))}
      saveVerdict={options.saveVerdict}
      readCitation={options.readCitation ?? (async () => undefined)}
    />,
    {
      exitOnCtrlC: false,
      interactive: true,
      patchConsole: false,
      stdin: input as unknown as NodeJS.ReadStream,
      stdout: output as unknown as NodeJS.WriteStream,
    },
  );
  return {input, output, frame: () => output.readOutput(), settle: () => rendered(instance), unmount: () => instance.unmount()};
}

/** The screen's frame on each tab, from the first; Tab moves to the next one. */
async function tabFrames(screen: ReturnType<typeof renderScreen>, count = 7): Promise<string[]> {
  await screen.settle();
  const frames = [screen.frame()];
  for (let index = 1; index < count; index += 1) {
    screen.output.clearOutput();
    await pressKey(screen.input, TAB);
    await screen.settle();
    frames.push(screen.frame());
  }
  return frames;
}

test('every result tab starts its content one blank line below navigation', async () => {
  const screen = renderScreen(compatibleResult(), {
    inputActive: true,
    readReviewGenes: async () => [],
    readCitation: async () => citationDocument,
  });
  try {
    const frames = await tabFrames(screen, 8);
    for (const [index, frame] of frames.entries()) {
      const lines = stripVTControlCharacters(frame).split('\n');
      assert.equal(lines.slice(3).findIndex(line => line.trim().length > 0), 1, `tab ${String(index)}`);
    }
  } finally {
    screen.unmount();
  }
});

test('presents compatible run metadata, scientific metrics, and direct result paths in tabs', async () => {
  const screen = renderScreen(compatibleResult(), {inputActive: true});
  try {
    const frames = await tabFrames(screen);
    const [overview, transfer, , , , files, details] = frames;
    // Overview summarizes the science; technical metadata and paths stay on their own tabs.
    assert.ok(!overview!.includes('annotation-transfer@1') && overview!.includes('131'));
    for (const value of ['/data/reference.fa', '/data/reference.gff3', '/data/target.fa', '137', '95.62%', '117', '120', '99%']) {
      assert.ok(overview!.includes(value), `missing ${value}`);
    }
    assert.ok(transfer!.includes('131') && !transfer!.includes('annotation-transfer@1'));
    assert.ok(details!.includes('annotation-transfer@1') && !details!.includes('131'));
    // The GenoPilot and the machine that saved the configuration are run details.
    assert.ok(details!.includes('v1.2.3'));
    assert.ok(details!.includes(testMachine.cpu_model) && details!.includes('16 GB'));
    // The run directory is listed once, in its own section, not again as a run file shown as ".".
    assert.doesNotMatch(files!, /\s\.\s*$/m);
    const frame = frames.join('\n');
    for (const expected of [
      'result-42',
      'Synthetic transfer',
      'annotation-transfer@1',
      'formatted:2026-09-05T20:00:00.000Z',
      'formatted:2026-09-05T20:12:00.000Z',
      '137',
      '131',
      '95.62%',
      '91.00%',
      '96.00%',
      '100.00%',
      'No protein values.',
      '/runs/result-42',
      'results/feature-transfer.tsv',
      'results/annotation/lifton.raw.gff3',
      'provenance/run.json',
    ]) {
      assert.ok(frame.includes(expected), `missing ${expected}`);
    }
  } finally {
    screen.unmount();
  }
});

test('reports unavailable generated reports as missing result paths', () => {
  const loaded = compatibleResult();
  const supportPaths = runSupportPaths('/runs/result-42', () => true);
  assert.ok(supportPaths.every(supportPath => supportPath.available));
  assert.deepEqual(
    missingResultPaths(loaded.shell, supportPaths),
    ['/runs/result-42/results/validation.json'],
  );
});

test('checks support and canonical metrics paths independently from generated reports', () => {
  const loaded = compatibleResult();
  loaded.result.reports.validation!.available = true;
  loaded.result.metricsPath.available = false;
  const supportPaths = runSupportPaths(
    '/runs/result-42',
    candidate => !candidate.endsWith('/provenance/run.json') && !candidate.endsWith('/logs'),
  );
  assert.deepEqual(
    supportPaths.filter(supportPath => !supportPath.available).map(supportPath => supportPath.path),
    ['provenance/run.json', 'logs'],
  );
  assert.deepEqual(
    missingResultPaths(loaded.shell, supportPaths).sort(),
    [
      '/runs/result-42/logs',
      '/runs/result-42/provenance/run.json',
      '/runs/result-42/results/metrics.json',
    ],
  );
});

test('scrolls result content in a short terminal', async () => {
  const screen = renderScreen(compatibleResult(), {
    rows: 20,
    inputActive: true,
  });
  try {
    await screen.settle();
    screen.output.clearOutput();
    screen.output.emit('resize');
    await screen.settle();
    // Reach Files from Overview, passing Citation and Run Details.
    await pressKey(screen.input, SHIFT_TAB);
    await screen.settle();
    await pressKey(screen.input, SHIFT_TAB);
    await screen.settle();
    await pressKey(screen.input, SHIFT_TAB);
    await screen.settle();
    screen.output.clearOutput();
    screen.output.emit('resize');
    await screen.settle();
    assert.doesNotMatch(screen.frame(), /provenance\/run\.json/);

    let reachedSupportPaths = false;
    for (let index = 0; index < 40 && !reachedSupportPaths; index += 1) {
      screen.output.clearOutput();
      await pressKey(screen.input, PAGE_DOWN);
      await screen.settle();
      reachedSupportPaths = /provenance\/run\.json/.test(screen.frame());
    }
    assert.ok(reachedSupportPaths);

    await pressKey(screen.input, ARROW_DOWN);
  } finally {
    screen.unmount();
  }
});

test('returns from the result screen with Escape', async () => {
  let backedOut = false;
  const screen = renderScreen(compatibleResult(), {
    inputActive: true,
    onBack: () => { backedOut = true; },
  });
  try {
    await screen.settle();
    await pressKey(screen.input, ESCAPE);
    await screen.settle();
    assert.equal(backedOut, true);
  } finally {
    screen.unmount();
  }
});

test('shows saved completion status on Run Details', async () => {
  const loaded = compatibleResult();
  loaded.result.status = 'completed';
  loaded.result.statusExplanation = 'completion-status-sentinel';
  loaded.result.validation = {status: 'passed', errors: 0, warnings: 0};
  const screen = renderScreen(loaded, {
    inputActive: true,
  });
  try {
    await screen.settle();
    await tabFrames(screen);
    assert.ok(screen.frame().includes('completion-status-sentinel'));
  } finally {
    screen.unmount();
  }
});

test('renders persisted structural warning and error details', async () => {
  const loaded = compatibleResult();
  loaded.result.validation = {
    status: 'failed',
    errors: 1,
    warnings: 2,
    errorMessages: ['line 12: missing-parent-sentinel'],
    warningMessages: ['line 31: phase-warning-sentinel', 'line 32: phase-warning-sentinel'],
  };
  const screen = renderScreen(loaded, {inputActive: true});
  try {
    await tabFrames(screen, 5);
    assert.ok(screen.frame().includes('line 12: missing-parent-sentinel'));
    assert.ok(screen.frame().includes('line 31: phase-warning-sentinel'));
    assert.ok(screen.frame().includes('line 32: phase-warning-sentinel'));
  } finally {
    screen.unmount();
  }
});

test('pages 40000 unique validation findings without rendering offscreen rows', async () => {
  const loaded = compatibleResult();
  loaded.result.validation.warningMessages = Array.from({length: 40000}, (_, index) => `finding-${String(index)}-sentinel`);
  loaded.result.validation.warnings = 40000;
  const screen = renderScreen(loaded, {inputActive: true, rows: 35});
  try {
    await screen.settle();
    assert.doesNotMatch(screen.frame(), /finding-0-sentinel/);
    screen.output.clearOutput();
    await tabFrames(screen, 5);
    assert.match(screen.frame(), /finding-0-sentinel/);
    assert.doesNotMatch(screen.frame(), /finding-39999-sentinel/);
    screen.output.clearOutput();
    await pressKey(screen.input, '\x1b[A');
    await screen.settle();
    assert.match(screen.frame(), /finding-39999-sentinel/);
    assert.doesNotMatch(screen.frame(), /finding-0-sentinel/);
    screen.output.clearOutput();
    await pressKey(screen.input, PAGE_DOWN);
    await screen.settle();
    assert.match(screen.frame(), /finding-0-sentinel/);
    screen.output.clearOutput();
    screen.output.rows = 25;
    screen.output.emit('resize');
    await screen.settle();
    assert.doesNotMatch(screen.frame(), /finding-39999-sentinel/);
  } finally {
    screen.unmount();
  }
});

test('retains failed validation status and counts on the validation tab', async () => {
  const loaded = compatibleResult();
  loaded.result.status = 'validation-failed';
  loaded.result.statusExplanation = 'Structural validation failed; evidence was retained.';
  loaded.result.validation = {status: 'failed', errors: 3, warnings: 0};
  const screen = renderScreen(loaded, {
    inputActive: true,
  });
  try {
    const frames = await tabFrames(screen, 5);
    assert.match(frames.at(-1)!, /failed[\s\S]*\b3\b/);
  } finally {
    screen.unmount();
  }
});

test('keeps run support paths visible when persisted results are incompatible', () => {
  const screen = renderScreen({
    kind: 'incompatible',
    error: {
      kind: 'invalid-summary',
      message: 'Unsupported summary schema 9.',
      path: '/runs/result-42/results/summary.json',
    },
  });
  try {
    const frame = screen.frame();
    assert.match(frame, /Unsupported summary schema 9/);
    assert.match(frame, /\/runs\/result-42\/results\/summary\.json/);
    assert.match(frame, /artifacts\.yaml/);
    assert.match(frame, /provenance\/run\.json/);
    assert.doesNotMatch(frame, /137/);
  } finally {
    screen.unmount();
  }
});

test('opens the help page and returns to the preserved result scroll position', async () => {
  let backedOut = false;
  const screen = renderScreen(compatibleResult(), {
    rows: 20,
    inputActive: true,
    onBack: () => { backedOut = true; },
  });
  try {
    await screen.settle();
    screen.output.emit('resize');
    await screen.settle();
    await pressKey(screen.input, PAGE_DOWN);
    await screen.settle();
    screen.output.clearOutput();
    await pressKey(screen.input, ARROW_DOWN);
    await screen.settle();
    const scrolledResults = screen.frame();
    assert.doesNotMatch(scrolledResults, /Result help sentinel/);

    screen.output.clearOutput();
    await pressKey(screen.input, HELP);
    await screen.settle();
    let helpFrame = screen.frame();
    for (let index = 0; index < 40 && !/Result help sentinel/.test(helpFrame); index += 1) {
      screen.output.clearOutput();
      await pressKey(screen.input, PAGE_DOWN);
      await screen.settle();
      helpFrame = screen.frame();
    }
    assert.match(helpFrame, /Result help sentinel\./);

    screen.output.clearOutput();
    await pressKey(screen.input, ESCAPE);
    await screen.settle();
    assert.equal(backedOut, false);
    assert.doesNotMatch(screen.frame(), /Result help sentinel/);
    const visibleText = (frame: string) => frame.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
    assert.equal(visibleText(screen.frame()), visibleText(scrolledResults));

    await pressKey(screen.input, ESCAPE);
    await screen.settle();
    assert.equal(backedOut, true);
  } finally {
    screen.unmount();
  }
});

test('opens the result help documents also for incompatible results', async () => {
  const screen = renderScreen({
    kind: 'incompatible',
    error: {kind: 'missing-summary', message: 'No summary.'},
  }, {inputActive: true});
  try {
    await screen.settle();
    screen.output.clearOutput();
    await pressKey(screen.input, HELP);
    await screen.settle();
    assert.match(screen.frame(), /Result help sentinel/);
  } finally {
    screen.unmount();
  }
});

const ENTER = '\r';

const reviewGenes: ReviewGene[] = [
  {
    referenceId: 'gene-low',
    featureType: 'gene',
    reference: {
      seqid: 'refchr',
      start: 1,
      end: 900,
      strand: '+',
    },
    target: {
      id: 'gene-low',
      seqid: 'chr1',
      start: 10,
      end: 90,
      strand: '+',
    },
    transferMethod: 'Liftoff',
    proteinIdentity: 0.97,
    mutations: ['nonsynonymous'],
    category: 'substitutions',
    liftonStatus: ['Liftoff'],
    unresolvedBases: 0,
    reasons: ['below_threshold'],
    sequenceEquality: 'different',
    sequenceEqualityReason: 'Synthetic unequal protein exports.',
    matchGroup: 'needs_review',
  },
  {
    referenceId: 'gene-frame',
    featureType: 'gene',
    reference: {
      seqid: 'refchr',
      start: 1,
      end: 900,
      strand: '+',
    },
    target: {
      id: 'gene-frame-target',
      seqid: 'chr2',
      start: 100,
      end: 900,
      strand: '-',
    },
    transferMethod: 'Liftoff',
    proteinIdentity: 0.6,
    mutations: ['frameshift'],
    category: 'disrupted',
    liftonStatus: ['LiftOn_chaining_algorithm'],
    unresolvedBases: 0,
    reasons: ['disrupted', 'below_threshold'],
    sequenceEquality: 'different',
    sequenceEqualityReason: 'Synthetic unequal protein exports.',
    matchGroup: 'needs_review',
  },
];


test('overview gives long input names the available terminal width', async () => {
  const loaded = compatibleResult();
  const name = `/inputs/${'reference-genome-'.repeat(4)}assembly.fasta`;
  loaded.configuration.inputs.reference = {
    source: 'local',
    fasta: name,
    gff3: '/inputs/reference.gff3',
  };
  const screen = renderScreen(loaded);
  try {
    await screen.settle();
    assert.ok(screen.frame().split('\n').some(line => line.includes(name)));
  } finally {
    screen.unmount();
  }
});

test('files exposes all run input copies and recorded local source paths', async () => {
  const screen = renderScreen(compatibleResult(), {
    inputActive: true,
  });
  try {
    const files = (await tabFrames(screen, 6)).at(-1)!;
    for (const path of [
      'resolved/reference.fasta',
      'resolved/reference.gff3',
      'resolved/target.fasta',
      '/data/reference.fa',
      '/data/reference.gff3',
      '/data/target.fa',
    ]) {
      assert.ok(files.includes(path), `missing ${path}`);
    }
  } finally {
    screen.unmount();
  }
});

test('overview shows saved provider identities without looking up genome metadata', async () => {
  const loaded = compatibleResult();
  loaded.configuration.inputs.reference = {
    source: 'remote',
    reference: {
      source: 'ncbi',
      id: 'GCF_000000001.1',
      parameters: {},
    },
    cache_mode: 'reuse',
  };
  const screen = renderScreen(loaded);
  try {
    await screen.settle();
    const rows = screen.frame().split('\n').filter(line => line.includes('GCF_000000001.1'));
    assert.ok(rows.length >= 2);
    assert.ok(screen.frame().includes('/data/target.fa'));
  } finally {
    screen.unmount();
  }
});

test('↑/↓ scroll the overview in a small viewport', async () => {
  const screen = renderScreen(compatibleResult(), {
    inputActive: true,
    rows: 20,
  });
  try {
    await screen.settle();
    assert.ok(screen.frame().includes('/data/reference.fa'));
    for (let step = 0; step < 20 && screen.frame().includes('/data/reference.fa'); step += 1) {
      screen.output.clearOutput();
      await pressKey(screen.input, ARROW_DOWN);
      await screen.settle();
    }
    assert.ok(!screen.frame().includes('/data/reference.fa'));
    for (let step = 0; step < 20 && !screen.frame().includes('/data/reference.fa'); step += 1) {
      screen.output.clearOutput();
      await pressKey(screen.input, ARROW_UP);
      await screen.settle();
    }
    assert.ok(screen.frame().includes('/data/reference.fa'));
  } finally {
    screen.unmount();
  }
});

test('overview handles an empty coding-gene population without invented percentages', async () => {
  const loaded = compatibleResult();
  loaded.result.proteins.ratedGenes = 0;
  loaded.result.proteins.genesByMatch = {
    exactMatch: 0,
    nearMatch: 0,
    needsReview: 0,
    unverified: 0,
  };
  loaded.result.proteins.genesListedForReview = 0;
  loaded.result.proteins.genesByCategory = {
    unmapped: 0,
    lost: 0,
    disrupted: 0,
    inframe_indel: 0,
    substitutions: 0,
    unchanged: 0,
  };
  loaded.result.proteins.genesByReviewReason = {
    unmapped_or_lost: 0,
    disrupted: 0,
    below_threshold: 0,
    unresolved_bases: 0,
    sequence_disagreement: 0,
  };
  const screen = renderScreen(loaded);
  try {
    await screen.settle();
    assert.ok(!screen.frame().includes('NaN'));
    assert.ok(!screen.frame().includes('Infinity'));
    assert.ok(screen.frame().includes('—'));
  } finally {
    screen.unmount();
  }
});

test('overview retains an execution failure alongside the saved scientific result', async () => {
  const loaded = compatibleResult();
  loaded.result.statusExplanation = 'scientific-status-sentinel';
  const screen = renderScreen(loaded, {
    executionOutcome: {
      succeeded: false,
      exitCode: 17,
      error: 'execution-failure-sentinel',
      stdoutLogPath: '/logs/stdout-sentinel',
      stderrLogPath: '/logs/stderr-sentinel',
    },
  });
  try {
    await screen.settle();
    assert.ok(screen.frame().includes('execution-failure-sentinel'));
    assert.ok(screen.frame().includes('131'));
  } finally {
    screen.unmount();
  }
});

/** The screen on the Proteins tab, the fourth. */
async function proteinsTab(screen: ReturnType<typeof renderScreen>): Promise<string> {
  return (await tabFrames(screen, 4)).at(-1) ?? '';
}

test('the Proteins tab lists the genes in review order and opens and closes a gene detail', async () => {
  const paths: string[] = [];
  let backs = 0;
  const screen = renderScreen(compatibleResult(), {inputActive: true, onBack: () => {
    backs += 1;
  }, readReviewGenes: async ({path: table}) => {
    paths.push(table);
    return reviewGenes;
  }});
  try {
    const list = await proteinsTab(screen);
    assert.deepEqual(paths, ['/runs/result-42/results/feature-transfer.tsv']);
    assert.ok(list.includes('99%') && list.includes('120') && list.includes('117'));
    assert.ok(list.indexOf('gene-frame') < list.indexOf('gene-low'), 'the disrupted gene comes first');

    screen.output.clearOutput();
    await pressKey(screen.input, ENTER);
    await screen.settle();
    const detail = screen.frame();
    assert.ok(detail.includes('gene-frame-target') && detail.includes('LiftOn_chaining_algorithm') && detail.includes('60.00%'));
    assert.ok(!detail.includes('gene-low'));

    await pressKey(screen.input, 'c');
    await screen.settle();
    assert.ok(screen.frame().includes('gene-frame-target'));
    await pressKey(screen.input, TAB);
    await waitForOutput(() => screen.frame(), frame => frame.includes('index.json'));
    await pressKey(screen.input, SHIFT_TAB);
    await screen.settle();
    assert.ok(screen.frame().includes('gene-frame-target'));

    screen.output.clearOutput();
    await pressKey(screen.input, ESCAPE);
    await screen.settle();
    assert.ok(screen.frame().includes('gene-low'), 'Escape returns to the list');
    assert.equal(backs, 0);

    screen.output.clearOutput();
    await pressKey(screen.input, ARROW_DOWN);
    await screen.settle();
    await pressKey(screen.input, ENTER);
    await screen.settle();
    assert.ok(screen.frame().includes('97.00%'), 'the arrow keys move the selection');

    for (const [key, identity, reason] of [
      [ARROW_DOWN, '60.00%', 'the arrow keys wrap around at the end'],
      [PAGE_DOWN, '97.00%', 'the page keys move the selection'],
    ] as const) {
      await pressKey(screen.input, ESCAPE);
      await screen.settle();
      await pressKey(screen.input, key);
      await screen.settle();
      screen.output.clearOutput();
      await pressKey(screen.input, ENTER);
      await screen.settle();
      assert.ok(screen.frame().includes(identity), reason);
    }
  } finally {
    screen.unmount();
  }
});

test('Gene details steps through the listed genes, keeps its tab, and a saved mark shows in the list', async () => {
  let reads = 0;
  let helpReads = 0;
  const saves: string[] = [];
  const screen = renderScreen(compatibleResult(), {
    loadHelp: () => {
      helpReads += 1;
      return helpDocuments();
    },
    inputActive: true,
    readReviewGenes: async () => reviewGenes,
    readReviewDecisions: async () => {
      reads += 1;
      if (saves.length === 0) {
        return {
          ratingSha256: 'rating-sentinel',
        };
      }
      return {
        ratingSha256: 'rating-sentinel',
        latest: {
          number: 1,
          genes: new Map([['gene-frame', {
            verdict: 'needs_correction',
            assessments: emptyAssessments,
            note: '',
            reviewer: 'reviewer-sentinel',
            markedAt: '2026-12-15T10:00:00Z',
            ratingSha256: 'rating-sentinel',
          }]]),
        },
      };
    },
    saveVerdict: async request => {
      saves.push(`${request.referenceId}:${String(request.verdict)}`);
    },
  });
  const geneRow = (frame: string): string | undefined => frame.split('\n').find(line => line.includes('gene-frame') && line.includes('60.00%'));
  try {
    const unmarked = geneRow(await proteinsTab(screen));
    assert.ok(unmarked);
    await pressKey(screen.input, ENTER);
    await screen.settle();
    assert.ok(screen.frame().includes('60.00%'), screen.frame());
    await pressKey(screen.input, 'm');
    await screen.settle();
    assert.equal(helpReads, 1);
    await pressKey(screen.input, ESCAPE);
    await pressKey(screen.input, 'n');
    await waitForOutput(() => screen.frame(), frame => frame.includes('97.00%'));
    // The last listed gene has no next one.
    await pressKey(screen.input, 'n');
    await screen.settle();
    assert.ok(screen.frame().includes('97.00%'), screen.frame());
    // A sequence tab stays open when stepping back.
    await pressKey(screen.input, TAB);
    await waitForOutput(() => screen.frame(), frame => frame.includes('index.json'));
    await pressKey(screen.input, 'p');
    await waitForOutput(() => screen.frame(), frame => frame.includes('index.json') && frame.includes('gene-frame'));
    // Mark the gene: ← wraps to the last verdict, which needs no note.
    await pressKey(screen.input, 'm');
    await pressKey(screen.input, ARROW_LEFT);
    await pressKey(screen.input, '\x1b[A');
    await pressKey(screen.input, ENTER);
    await waitFor(() => saves.length === 1 && reads >= 2, 'the mark is saved and the verdicts read again');
    assert.deepEqual(saves, ['gene-frame:needs_correction']);
    assert.equal(helpReads, 1);
    screen.output.clearOutput();
    await pressKey(screen.input, ESCAPE);
    await screen.settle();
    // The reloaded verdict changes the gene's row.
    const list = screen.frame();
    const marked = geneRow(list);
    assert.ok(marked && marked !== unmarked, list);
  } finally {
    screen.unmount();
  }
});

test('the Proteins tab filters by review reason', async () => {
  const screen = renderScreen(compatibleResult(), {inputActive: true, readReviewGenes: async () => reviewGenes});
  try {
    await proteinsTab(screen);
    screen.output.clearOutput();
    await pressKey(screen.input, 'f');
    await screen.settle();
    screen.output.clearOutput();
    await pressKey(screen.input, 'f');
    await screen.settle();
    const disrupted = screen.frame();
    assert.ok(disrupted.includes('gene-frame') && !disrupted.includes('gene-low'));
  } finally {
    screen.unmount();
  }
});

test('the Proteins tab shows the genes with any problem by default and all genes on request', async () => {
  const exact: ReviewGene = {
    ...reviewGenes[0]!,
    referenceId: 'gene-exact',
    reasons: [],
    matchGroup: 'exact_match',
  };
  const screen = renderScreen(compatibleResult(), {inputActive: true, readReviewGenes: async () => [...reviewGenes, exact]});
  try {
    const problems = await proteinsTab(screen);
    assert.ok(problems.includes('gene-frame') && !problems.includes('gene-exact'));
    // `all` is the last filter.
    for (let step = 1; step < proteinFilters.length; step++) {
      await pressKey(screen.input, 'f');
      await screen.settle();
    }
    assert.ok(screen.frame().includes('gene-exact'));
  } finally {
    screen.unmount();
  }
});

test('the Proteins tab reports a table it cannot read', async () => {
  const screen = renderScreen(compatibleResult(), {inputActive: true, readReviewGenes: async () => {
    throw new Error('table-failure-sentinel');
  }});
  try {
    assert.ok((await proteinsTab(screen)).includes('table-failure-sentinel'));
  } finally {
    screen.unmount();
  }
});

test('names a release run by its version and marks a development build', () => {
  const commit = '0123456789abcdef0123456789abcdef01234567';
  assert.equal(genoPilotSummary({version: '1.2.3', build: {commit, modified: false, released: true}}), 'v1.2.3');
  const development = genoPilotSummary({version: '1.2.3', build: {commit, modified: false, released: false}});
  const modified = genoPilotSummary({version: '1.2.3', build: {commit, modified: true, released: false}});
  assert.ok(development.includes(commit.slice(0, 12)) && development !== 'v1.2.3');
  assert.ok(modified.startsWith(development) && modified.length > development.length);
  // A build of unknown commit is never presented as a release.
  assert.notEqual(genoPilotSummary({version: '1.2.3'}), 'v1.2.3');
});

const citationDocument: Document = {
  id: 'CITATION',
  title: 'Citing this run',
  blocks: parseMarkdown('# Citing this run\n\n## Methods\n\nReads were aligned with a synthetic aligner.\n'),
  copyable: true,
};

test('shows the run\'s citation on its own tab, or that the run has none yet', async () => {
  for (const [citation, expected] of [[citationDocument, 'synthetic aligner'], [undefined, 'citation/CITATION.md']] as const) {
    const screen = renderScreen(compatibleResult(), {inputActive: true, readCitation: async () => citation});
    try {
      const frames = await tabFrames(screen, 8);
      assert.ok(frames.at(-1)!.includes(expected), `missing ${expected}`);
      assert.ok(frames.slice(0, -1).every(frame => !frame.includes('synthetic aligner')));
    } finally {
      screen.unmount();
    }
  }
});

test('reads a run\'s citation as a copyable document once the run wrote it', async context => {
  const runDirectory = await mkdtemp(join(tmpdir(), 'genopilot-citation-'));
  context.after(() => rm(runDirectory, {recursive: true, force: true}));
  assert.equal(await readRunCitation(runDirectory), undefined);
  assert.equal(runSupportPaths(runDirectory, () => false).find(path => path.id === 'run.citation')?.available, false);
  await mkdir(join(runDirectory, 'citation'));
  await writeFile(join(runDirectory, 'citation', 'CITATION.md'), '# Citing this run\n\nDraft.\n', 'utf8');
  const citation = await readRunCitation(runDirectory);
  assert.equal(citation?.copyable, true);
  assert.ok(citation?.blocks?.length);
});

test('shows the run\'s start, finish, duration, attempts, and stage durations among its details', async () => {
  const loaded = compatibleResult();
  const timed: CompatibleAnnotationTransferResult = {
    ...loaded,
    shell: {
      ...loaded.shell,
      timing: {
        startedAt: '2026-10-21T08:00:00.000Z',
        finishedAt: '2026-10-21T10:00:05.000Z',
        durationMs: 3_605_000,
        attempts: [
          {startedAt: '2026-10-21T08:00:00.000Z', finishedAt: '2026-10-21T08:00:05.000Z', durationMs: 5_000},
          {startedAt: '2026-10-21T09:00:05.000Z', finishedAt: '2026-10-21T10:00:05.000Z', durationMs: 3_600_000},
        ],
        stages: [{id: 'unclassified', durationMs: 42_000}],
      },
    },
  };
  const screen = renderScreen(timed, {inputActive: true});
  try {
    const details = (await tabFrames(screen)).at(-1)!;
    for (const expected of [
      'formatted:2026-10-21T08:00:00.000Z',
      'formatted:2026-10-21T10:00:05.000Z',
      '1 h 0 min 5 s',
      '42 s',
    ]) {
      assert.ok(details.includes(expected), `missing ${expected}`);
    }
  } finally {
    screen.unmount();
  }

  const untimed = renderScreen(compatibleResult(), {inputActive: true});
  try {
    const details = (await tabFrames(untimed)).at(-1)!;
    assert.ok(!details.includes('formatted:2026-10-21T08:00:00.000Z') && !/\b\d+ s\b/.test(details));
  } finally {
    untimed.unmount();
  }
});

test('g on a finished run opens the find-and-replace for its GFF3 and Esc returns to the results', async () => {
  let leftResults = false;
  const input = new TestInput();
  const output = new TestOutput();
  const withGff3: WorkflowManifest = {...manifest, artifacts: [
    {id: 'annotation', label: 'Annotation', path: 'results/gff3-source-marker.gff3', type: 'gff3', produced_by: 'stage'},
  ]};
  const instance = render(
    <RunResultsScreen runDirectory="/runs/result-42" manifest={withGff3} loaded={refreshed(compatibleResult())} inputActive
      pathExists={() => true} loadHelp={helpDocuments} readCitation={async () => undefined} onBack={() => {leftResults = true;}} />,
    {exitOnCtrlC: false, interactive: true, patchConsole: false,
      stdin: input as unknown as NodeJS.ReadStream, stdout: output as unknown as NodeJS.WriteStream},
  );
  try {
    await rendered(instance);
    assert.doesNotMatch(output.readOutput(), /gff3-source-marker/);
    await pressKey(input, 'g');
    await rendered(instance);
    assert.match(output.readOutput(), /\/runs\/result-42\/results\/gff3-source-marker\.gff3/);
    output.clearOutput();
    await pressKey(input, ESCAPE);
    await rendered(instance);
    assert.doesNotMatch(output.readOutput(), /gff3-source-marker/);
    assert.equal(leftResults, false);
  } finally {
    instance.unmount();
  }
});
