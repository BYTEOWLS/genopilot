import React, {useCallback, useEffect, useRef, useState} from 'react';
import {join} from 'node:path';
import {Box, Text, useBoxMetrics, useInput, useWindowSize, type DOMElement} from 'ink';
import {Alert, Spinner} from '@inkjs/ui';
import {
  checkInspectionDryRun,
  prepareInspectionRun,
  geneEvidenceReader,
  saveSequenceInspection,
  type GeneEvidence,
  type GeneEvidenceReader,
  windowRange,
  type GeneSequenceEvidence,
  type SequenceComparison,
  type SequenceInspection,
  type SequenceInventory,
  type SequenceMode,
  type TranslationDiagnostic,
} from '../../workflows/annotation-transfer/sequences.js';
import {executeSnakemakeRun} from '../../workflows/execution.js';
import {readModelComparison, type ModelComparisonRequest} from '../../workflows/annotation-transfer/model-comparisons.js';
import {prepareComparison} from '../../workflows/annotation-transfer/prepare-comparison.js';
import {geneFacts, type ReviewGene} from '../../workflows/annotation-transfer/proteins.js';
import type {ReviewState, saveGeneVerdict} from '../../workflows/annotation-transfer/review-decisions.js';
import {useGeneReviewPanel} from './gene-review-panel.js';
import type {DocumentsLoader} from '../../docs/documents.js';
import {EditPage, Page} from '../components/page.js';
import {Section} from '../components/section.js';
import {Table} from '../components/table.js';
import {ParameterList, parameterLabelWidth} from '../components/parameter-list.js';
import {SelectableList, SelectableTable} from '../components/selectable-list.js';
import {TabBar} from '../components/tabs.js';
import {MarkdownDocumentPage} from '../components/markdown-document-page.js';
import {WorkflowExecutionScreen} from '../new-run-screen/workflow-execution.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {useHomeSuspension} from '../home-navigation.js';
import {useExitCleanup} from '../exit-cleanup.js';
import {formatPercent} from '../../percent.js';

const tabs = [
  {
    id: 'gene',
    label: 'Gene',
  },
  {
    id: 'genomic',
    label: 'Genomic DNA',
  },
  {
    id: 'cds',
    label: 'CDS DNA',
  },
  {
    id: 'protein',
    label: 'Amino acids',
  },
] as const;
const baseColors: Record<string, string> = {
  A: 'green',
  C: 'blueBright',
  G: 'yellow',
  T: 'red',
};

export type GeneTab = 'gene' | SequenceMode;
type View = 'options' | 'comparison' | 'contigs' | 'confirm' | 'inspections' | 'execute';
type ActionId = 'previous' | 'next' | 'previous-gene' | 'next-gene' | 'pairs' | 'contigs' | 'inspections' | 'model';

function sequenceDetailRows(comparison: SequenceComparison, mode: SequenceMode, reference?: TranslationDiagnostic, target?: TranslationDiagnostic): string[][] {
  const length = (role: 'reference' | 'target'): string => {
    const side = comparison[role];
    return side.status === 'ready' ? String(mode === 'protein' ? side.sequence.replaceAll('*', '').length : side.sequence.length) : '—';
  };
  const value = (diagnostic: TranslationDiagnostic | undefined, field: keyof TranslationDiagnostic): string => {
    if (!diagnostic) {
      return 'unavailable';
    }
    if (!diagnostic.hasCds) {
      return 'no annotated CDS';
    }
    return diagnostic.unsupportedTranslation ? 'unsupported' : String(diagnostic[field]);
  };
  const rows = [[`Length (${mode === 'protein' ? 'aa' : 'nt'})`, length('reference'), length('target')]];
  if (mode !== 'genomic') {
    rows.push(['Start', value(reference, 'start'), value(target, 'start')], ['Stop', value(reference, 'stop'), value(target, 'stop')]);
    if (reference?.internalStops || target?.internalStops) {
      rows.push(['Internal stops', value(reference, 'internalStops'), value(target, 'internalStops')]);
    }
    if ((reference && reference.startingPhase !== '0') || (target && target.startingPhase !== '0')) {
      rows.push(['CDS phase', value(reference, 'startingPhase'), value(target, 'startingPhase')]);
    }
    if (reference?.annotatedCdsLength !== reference?.exportedCdsLength || target?.annotatedCdsLength !== target?.exportedCdsLength) {
      rows.push(['CDS annotated (nt)', value(reference, 'annotatedCdsLength'), value(target, 'annotatedCdsLength')], ['CDS exported (nt)', value(reference, 'exportedCdsLength'), value(target, 'exportedCdsLength')]);
    }
  }
  return rows;
}

/** Colors supplement the saved marker row and literal gap/stop/ambiguity symbols. */
function SequenceRow({sequence, markers, protein, offset, terminalColumn, firstColumn, startPresent}: {
  sequence: string;
  markers: string;
  protein: boolean;
  offset: number;
  terminalColumn: number;
  firstColumn: number;
  startPresent: boolean;
}): React.JSX.Element {
  return <Text>{[...sequence].map((symbol, index) => {
    const problem = markers[index] === '.' || (symbol === '*' && offset + index !== terminalColumn);
    const uncertain = markers[index] === ':';
    const start = startPresent && offset + index === firstColumn;
    const color = problem && protein ? 'red' : symbol === '-' ? 'yellow' : protein ? (symbol === '*' ? 'yellow' : 'cyan') : baseColors[symbol.toUpperCase()] ?? 'magenta';
    return <Text key={index} color={color} bold={problem || symbol === '*' || symbol === '-'} underline={uncertain || start || problem}>{symbol}</Text>;
  })}</Text>;
}

/** The comparison's state as a short heading suffix; the `?` help explains it. */
function sequencesState(comparison: SequenceComparison): string {
  if (comparison.status === 'ready') {
    return 'aligned';
  }
  if (comparison.status === 'pending') {
    return 'aligning…';
  }
  const referenceMissing = comparison.reference.status !== 'ready';
  const targetMissing = comparison.target.status !== 'ready';
  if (referenceMissing !== targetMissing) {
    return `not aligned, ${referenceMissing ? 'reference' : 'target'} missing`;
  }
  return 'not aligned';
}

/** Why a sequence is unavailable, once: each side's reason, else the comparison's own. */
export function comparisonWarnings(comparison: SequenceComparison): string[] {
  const sides = (['reference', 'target'] as const).flatMap(role => {
    const side = comparison[role];
    return side.status === 'ready' ? [] : [{
      role,
      reason: side.reason,
    }];
  });
  if (sides.length > 0) {
    return sides.map(({role, reason}) => sides.length > 1 ? `${role === 'reference' ? 'Reference' : 'Target'}: ${reason}` : reason);
  }
  return comparison.status === 'unavailable' ? [comparison.reason ?? 'Comparison unavailable.'] : [];
}

export function SequenceAlignmentWindow({comparison, mode, offset, width, referenceDiagnostic, targetDiagnostic, compact = false, loadingLabel, onFullHeight}: {
  comparison: SequenceComparison;
  mode: SequenceMode;
  offset: number;
  width: number;
  referenceDiagnostic?: TranslationDiagnostic;
  targetDiagnostic?: TranslationDiagnostic;
  compact?: boolean;
  loadingLabel?: string;
  onFullHeight?: (height: number) => void;
}): React.JSX.Element {
  const windowRef = useRef<DOMElement>(null);
  const metrics = useBoxMetrics(windowRef);
  useEffect(() => {
    if (!compact && metrics.height > 0) {
      onFullHeight?.(metrics.height);
    }
  }, [compact, metrics.height, onFullHeight]);
  const protein = mode === 'protein';
  const ready = comparison.status === 'ready';
  const pending = comparison.status === 'pending';
  const row = (role: 'reference' | 'target'): string => {
    if (ready) {
      return role === 'reference' ? comparison.alignedReference : comparison.alignedTarget;
    }
    const side = comparison[role];
    return side.status === 'ready' ? side.sequence : '';
  };
  const markers = ready ? comparison.markers.slice(offset, offset + width) : '';
  // Only genomic DNA lies on a contig and strand; CDS and protein positions count along the gene.
  const genomic = mode === 'genomic';
  const locationHeader = genomic ? ['Sequence', 'Chromosome / contig', 'Location', 'Window', 'Strand'] : ['Sequence', protein ? 'Residues' : 'CDS positions', 'Window'];
  /** A sequence's place: its whole range as the browser writes a locus, and the shown window in reading order. */
  const location = (role: 'reference' | 'target') => {
    const side = comparison[role];
    const label = role === 'reference' ? 'Reference' : 'Target';
    const value = row(role);
    const full = windowRange(value, side, 0, value.length, protein);
    const shown = windowRange(value, side, offset, width, protein);
    if (side.status !== 'ready' || !full) {
      return {label};
    }
    const number = (position: number): string => position.toLocaleString('en-US');
    return {
      label,
      contig: side.seqid ?? '—',
      full: `${number(Math.min(full.first, full.last))}-${number(Math.max(full.first, full.last))}${side.clipped ? ' (clipped)' : ''}`,
      shown: shown ? `${number(shown.first)} → ${number(shown.last)}` : '—',
      // Named, not only a sign: a bare minus reads like the dash of an empty cell. A reverse-strand
      // sequence reads as the gene does: reverse-complemented, from its highest position down.
      strand: side.step < 0 ? 'reverse (−)' : 'forward (+)',
    };
  };
  const locationRow = (role: 'reference' | 'target'): string[] => {
    const {label, contig = '—', full = '—', shown = '—', strand = '—'} = location(role);
    return genomic ? [label, contig, full, shown, strand] : [label, full, shown];
  };
  /** One line per sequence for a short terminal; the window comes first, so truncation drops the rest. */
  const locationLine = (role: 'reference' | 'target'): string => {
    const {label, contig, full, shown, strand} = location(role);
    if (!full) {
      return `${label.padEnd(10)}—`;
    }
    return `${label.padEnd(10)}${shown} of ${full}${genomic ? ` · ${strand} · ${contig}` : ''}`;
  };
  const sequence = (role: 'reference' | 'target'): React.JSX.Element => {
    const diagnostic = role === 'reference' ? referenceDiagnostic : targetDiagnostic;
    const value = row(role);
    return <Text wrap="truncate">{role === 'reference' ? 'Ref  ' : 'Tgt  '}{comparison[role].status === 'ready' ? <SequenceRow
      sequence={value.slice(offset, offset + width)}
      markers={markers}
      protein={protein}
      offset={offset}
      firstColumn={ready ? value.search(/[A-Za-z]/) : 0}
      terminalColumn={diagnostic?.stop === 'present' ? value.replace(/-+$/, '').length - 1 : -1}
      startPresent={protein && diagnostic?.start === 'present'}
    /> : '—'}</Text>;
  };
  const columns = `${String(offset + 1)}–${String(Math.min(offset + width, comparison.markers.length))}/${String(comparison.markers.length)}`;
  const gap = compact ? 0 : 1;
  return <Box ref={windowRef} flexDirection="column" flexShrink={0}>
    <Section title={`Sequences · ${sequencesState(comparison)}${compact && ready ? ` · columns ${columns}` : ''}`} marginTop={0}>
      {/* A short terminal keeps the two location rows without the table's header. */}
      {compact ? (['reference', 'target'] as const).map(role => <Text key={role} wrap="truncate">{sanitizeTerminalText(locationLine(role))}</Text>) : <Box marginTop={1} flexDirection="column">
        <Table header={locationHeader} rows={[locationRow('reference'), locationRow('target')]} />
      </Box>}
      <Box marginTop={gap} flexDirection="column">
        {sequence('reference')}
        {pending ? <Box height={1} paddingLeft={5} overflow="hidden">
          <Spinner label={loadingLabel ?? 'Preparing comparison…'} />
        </Box> : ready ? <Text wrap="truncate">     {[...markers].map((mark, index) => <Text key={index} color={mark === '.' ? 'red' : mark === ':' ? 'yellow' : undefined} bold={mark === '.'}>{mark}</Text>)}</Text> : null}
        {sequence('target')}
      </Box>
    </Section>
    {!compact ? <Section title="Comparison details">
      <Table header={['Sequence', 'Reference', 'Target']} rows={sequenceDetailRows(comparison, mode, referenceDiagnostic, targetDiagnostic)} />
      <Box marginTop={1} flexDirection="column">
        <Table header={['Comparison', 'Value']} rows={[
          ['Length change', ready ? `${String((comparison.targetLength ?? 0) - (comparison.referenceLength ?? 0))} ${protein ? 'aa' : 'nt'}` : '—'],
          ['Exact identity', ready ? formatPercent(comparison.identity ?? 0) : '—'],
          ['Paired columns', ready ? formatPercent(comparison.pairedFraction ?? 0) : '—'],
          ['Window columns', ready ? columns : '—'],
        ]} />
      </Box>
      <Box marginTop={1}>
        <Text>? — Symbols and interpretation</Text>
      </Box>
    </Section> : null}
  </Box>;
}

export type GeneChrome = {
  page: number;
  surrounding: number;
};

/** A gene's evidence and its saved comparison on a tab, read before `n` or `p` shows the gene. */
export type GenePage = {
  evidence?: GeneEvidence;
  request?: ModelComparisonRequest;
};

/**
 * Reads what the gene's page shows first on `tab`, so stepping to it swaps the page in one frame.
 * A part that cannot be read is left out; the page then reads it and reports the problem itself.
 */
export async function readGenePage(reader: GeneEvidenceReader, runDirectory: string, referenceId: string, tab: GeneTab,
  readComparison: typeof readModelComparison = readModelComparison): Promise<GenePage> {
  if (tab === 'gene') {
    return {};
  }
  const evidence = await reader.read(referenceId).catch(() => undefined);
  // A gene with several transcript/copy pairs opens on its pair chooser, without a comparison.
  if (!evidence || evidence.gene.options.length !== 1 || evidence.gene.options[0]!.comparisons[tab].status !== 'pending') {
    return {
      evidence,
    };
  }
  const request = await readComparison({
    runDirectory,
    referenceId,
    optionIndex: 0,
    mode: tab,
  }).catch(() => undefined);
  return {
    evidence,
    request,
  };
}

/** Gene facts and saved sequence evidence share one page; Snakemake prepares comparisons. */
export function GeneDetailsScreen({
  runDirectory,
  gene: reviewGene,
  inputActive,
  onBack,
  loadHelp,
  initialTab = 'gene',
  onTabChange,
  position,
  onPrevious,
  onNext,
  review,
  onReviewSaved,
  saveVerdict,
  onView,
  viewStatus,
  evidenceReader: sharedReader,
  initial,
  initialChrome,
  onChrome,
  readComparison = readModelComparison,
  executeSupportRun = executeSnakemakeRun,
}: {
  runDirectory: string;
  gene: ReviewGene;
  inputActive: boolean;
  onBack: () => void;
  loadHelp: DocumentsLoader;
  /** The tab to open on, such as the one the previous gene was left on. */
  initialTab?: GeneTab;
  onTabChange?: (tab: GeneTab) => void;
  /** The gene's place in the listed genes, from 1, and the filter that lists them, so `n`/`p` steps are clear. */
  position?: {
    index: number;
    count: number;
    filter: string;
  };
  /** Step to the previous or next listed gene; the parent shows that gene's page. */
  onPrevious?: () => boolean;
  onNext?: () => boolean;
  review?: ReviewState | {error: string};
  onReviewSaved?: () => void;
  saveVerdict?: typeof saveGeneVerdict;
  /** Opens the genome view at this gene. */
  onView?: () => void;
  /** The genome view's progress or problem, shown on the feedback row. */
  viewStatus?: string;
  /** The run's evidence reader, kept by the parent across genes; without it, the page reads its own. */
  evidenceReader?: GeneEvidenceReader;
  /** What `n` or `p` read before switching, so the page opens complete, in one frame. */
  initial?: GenePage;
  /** The rows the page's title, tabs, and shortcuts took for the previous gene, and the surrounding rows. */
  initialChrome?: GeneChrome;
  onChrome?: (chrome: GeneChrome) => void;
  readComparison?: typeof readModelComparison;
  executeSupportRun?: typeof executeSnakemakeRun;
}): React.JSX.Element {
  const {columns, rows} = useWindowSize();
  const referenceId = reviewGene.referenceId;
  const [ownReader] = useState(() => geneEvidenceReader(runDirectory));
  const evidenceReader = sharedReader ?? ownReader;
  // The review panel shows the verdict; the facts stay the gene's own.
  const facts = geneFacts(reviewGene);
  const geneContentRef = useRef<DOMElement>(null);
  const geneMetrics = useBoxMetrics(geneContentRef);
  const [geneScroll, setGeneScroll] = useState(0);
  const [tab, setTab] = useState<GeneTab>(initialTab);
  const [openedSequences, setOpenedSequences] = useState(initialTab !== 'gene');
  const [evidence, setEvidence] = useState(initial?.evidence);
  const [error, setError] = useState<string>();
  const [view, setView] = useState<View>(() => evidence?.gene.options.length === 1 ? 'comparison' : 'options');
  const [mode, setMode] = useState<SequenceMode>(initialTab === 'gene' ? 'protein' : initialTab);
  const [optionIndex, setOptionIndex] = useState(0);
  const [selection, setSelection] = useState(0);
  const [actionId, setActionId] = useState<ActionId>('previous');
  // The previous gene's measured page frame, so the next one does not open on a guessed layout.
  const [chrome, setChrome] = useState(initialChrome ?? {
    page: 12,
    surrounding: 0,
  });
  const measureChrome = useCallback((page: number, surrounding: number): void => {
    onChrome?.({
      page,
      surrounding,
    });
    setChrome(current => current.page === page && current.surrounding === surrounding ? current : {
      page,
      surrounding,
    });
  }, [onChrome]);
  const pageRows = Math.max(0, rows - chrome.surrounding);
  const [fullWindow, setFullWindow] = useState<{
    key: string;
    height: number;
  }>();
  const [offset, setOffset] = useState(0);
  const [help, setHelp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [targetContig, setTargetContig] = useState('');
  const [retryOf, setRetryOf] = useState<string>();
  const [inspection, setInspection] = useState<SequenceInspection>();
  const [modelRequest, setModelRequest] = useState(initial?.request);
  // The saved comparison `n` or `p` read is shown once, instead of being read again.
  const givenRequest = useRef(initial?.request);
  const [readingRequest, setReadingRequest] = useState(false);
  const [reload, setReload] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const [preparationFailures, setPreparationFailures] = useState<ReadonlyMap<string, string>>(new Map());
  const attempted = useRef(new Set<string>());
  const task = useRef<{
    controller: AbortController;
    done: Promise<void>;
  } | undefined>(undefined);
  const leaving = useRef(false);
  const stopPreparation = useCallback(async (): Promise<void> => {
    leaving.current = true;
    task.current?.controller.abort();
    await task.current?.done;
  }, []);
  useExitCleanup(stopPreparation);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      task.current?.controller.abort();
    };
  }, []);
  useHomeSuspension(saving || preparing ? 'busy' : undefined);
  useEffect(() => {
    // A page opened by `n` or `p` comes with its evidence; a reload, such as a saved inspection, reads again.
    if (!openedSequences || (initial?.evidence && reload === 0)) {
      return;
    }
    let current = true;
    evidenceReader.read(referenceId).then(loaded => {
      if (!current) {
        return;
      }
      setEvidence(loaded);
      setView(view => view === 'options' && loaded.gene.options.length === 1 ? 'comparison' : view);
      setInspection(shown => shown ? loaded.inspections.find(item => item.id === shown.id) ?? shown : undefined);
    }, (failure: unknown) => {
      if (current) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    });
    return () => {
      current = false;
    };
  }, [evidenceReader, referenceId, reload, openedSequences]);
  const option = evidence?.gene.options[optionIndex];
  useEffect(() => {
    const controller = new AbortController();
    const given = givenRequest.current;
    givenRequest.current = undefined;
    if (given && given.referenceId === referenceId && given.optionIndex === optionIndex && given.mode === mode) {
      return () => controller.abort();
    }
    setModelRequest(undefined);
    if (tab === 'gene' || view !== 'comparison' || !evidence || inspection || option?.comparisons[mode].status !== 'pending') {
      setReadingRequest(false);
      return () => controller.abort();
    }
    setReadingRequest(true);
    void readComparison({
      runDirectory,
      referenceId,
      optionIndex,
      mode,
    }, controller.signal).then(request => {
      controller.signal.throwIfAborted();
      setModelRequest(request);
    }).catch(failure => {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    }).finally(() => {
      if (!controller.signal.aborted) {
        setReadingRequest(false);
      }
    });
    return () => controller.abort();
  }, [runDirectory, referenceId, optionIndex, mode, evidence, inspection, reload, readComparison, tab, view]);
  const selectedRequest = modelRequest?.referenceId === referenceId && modelRequest.optionIndex === optionIndex && modelRequest.mode === mode ? modelRequest : undefined;
  const selectionKey = `${referenceId}:${optionIndex}:${mode}`;
  const windowKey = `${selectionKey}:${columns}:${inspection?.id ?? 'model'}`;
  const measureFullWindow = useCallback((height: number): void => {
    setFullWindow(current => current?.key === windowKey && current.height === height ? current : {
      key: windowKey,
      height,
    });
  }, [windowKey]);
  const preparationFailure = preparationFailures.get(selectionKey);
  const savedComparison = inspection && mode === 'genomic' ? inspection.comparison : selectedRequest?.comparison ?? option?.comparisons[mode];
  const comparison: SequenceComparison | undefined = savedComparison?.status === 'pending' && preparationFailure ? {
    ...savedComparison,
    status: 'unavailable',
    reason: preparationFailure,
  } : savedComparison;
  useEffect(() => {
    if (leaving.current || tab === 'gene' || view !== 'comparison' || inspection || !comparison || comparison.status !== 'pending' || readingRequest || preparing || attempted.current.has(selectionKey)) {
      return;
    }
    attempted.current.add(selectionKey);
    const controller = new AbortController();
    setPreparing(true);
    const done = prepareComparison({
      runDirectory,
      referenceId,
      optionIndex,
      mode,
    }, controller.signal, executeSupportRun).then(() => undefined).catch(failure => {
      if (mounted.current && !controller.signal.aborted) {
        setPreparationFailures(current => new Map(current).set(selectionKey, failure instanceof Error ? failure.message : String(failure)));
      }
    }).finally(() => {
      if (mounted.current) {
        setPreparing(false);
        setReload(current => current + 1);
      }
    });
    task.current = {
      controller,
      done,
    };
  }, [tab, view, inspection, comparison, readingRequest, preparing, selectionKey, runDirectory, referenceId, optionIndex, mode, executeSupportRun]);
  // The window takes the terminal's width beside the five-column row label, and grows with it.
  const width = Math.max(1, columns - 8);
  const length = comparison?.status === 'ready' ? comparison.markers.length : Math.max(
    comparison?.reference.status === 'ready' ? comparison.reference.sequence.length : 0,
    comparison?.target.status === 'ready' ? comparison.target.sequence.length : 0,
  );
  const maximumOffset = Math.max(0, Math.ceil(length / width) - 1) * width;
  const shownOffset = Math.min(Math.floor(offset / width) * width, maximumOffset);
  const back = async (): Promise<void> => {
    if (view === 'options' || view === 'comparison' || !evidence) {
      if (leaving.current) {
        return;
      }
      await stopPreparation();
      onBack();
    } else if (view === 'confirm') {
      setView(retryOf ? 'inspections' : 'contigs');
      setRetryOf(undefined);
    } else {
      setView('comparison');
    }
    setError(undefined);
  };
  const save = async (): Promise<void> => {
    setSaving(true);
    setError(undefined);
    try {
      await task.current?.done;
      if (!mounted.current || leaving.current) {
        return;
      }
      const suggestion = evidence?.gene.contigSuggestions.find(item => item.target === targetContig);
      const saved = await saveSequenceInspection({
        runDirectory,
        referenceId,
        targetContig,
        origin: retryOf ? 'user-requested-retry' : suggestion ? `user-confirmed:${suggestion.origin}` : 'user-selected',
        retryOf,
      });
      if (mounted.current) {
        setInspection(saved);
        setView('execute');
      }
    } catch (failure) {
      if (mounted.current) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    } finally {
      if (mounted.current) {
        setSaving(false);
      }
    }
  };
  const showTab = (next: GeneTab): void => {
    setTab(next);
    onTabChange?.(next);
  };
  const mainView = view === 'options' || view === 'comparison';
  const panel = useGeneReviewPanel({
    loadHelp,
    runDirectory,
    gene: reviewGene,
    review,
    inputActive: inputActive && !help && mainView,
    width: columns,
    compact: pageRows - chrome.page < 30,
    onSaved: onReviewSaved,
    saveVerdict,
  });
  const canPrevious = !!onPrevious && !!position && position.index > 1;
  const canNext = !!onNext && !!position && position.index < position.count;
  /** Steps to another listed gene after unfinished preparation is cancelled, as Esc does. */
  const stepGene = async (move: (() => boolean) | undefined): Promise<void> => {
    if (!move || leaving.current) {
      return;
    }
    await stopPreparation();
    if (!move()) {
      leaving.current = false;
    }
  };
  const contigs = [...(evidence?.inventory.targetContigs ?? [])].sort((a, b) => Number(evidence?.gene.contigSuggestions.some(item => item.target === b.id)) - Number(evidence?.gene.contigSuggestions.some(item => item.target === a.id)));
  const actions: {
    id: ActionId;
    label: string;
  }[] = [
    {
      id: 'previous',
      label: `Previous window${shownOffset === 0 ? ' (start)' : ''}`,
    },
    {
      id: 'next',
      label: `Next window${shownOffset >= maximumOffset ? ' (end)' : ''}`,
    },
    ...((evidence?.gene.options.length ?? 0) > 1 ? [{
      id: 'pairs' as const,
      label: 'Choose transcript / target copy',
    }] : []),
    {
      id: 'contigs',
      label: 'Inspect target chromosome / contig',
    },
    {
      id: 'inspections',
      label: 'Open saved genomic inspection',
    },
    ...(inspection ? [{
      id: 'model' as const,
      label: 'Return to transferred-model evidence',
    }] : []),
    ...(canPrevious ? [{
      id: 'previous-gene' as const,
      label: 'Previous gene',
    }] : []),
    ...(canNext ? [{
      id: 'next-gene' as const,
      label: 'Next gene',
    }] : []),
  ];
  const actionIndex = Math.max(0, actions.findIndex(item => item.id === actionId));
  const action = actions[actionIndex]!.id;
  const activate = (): void => {
    if (view === 'confirm') {
      void save();
    } else if (view === 'options' && evidence?.gene.options[selection]) {
      setOptionIndex(selection);
      setInspection(undefined);
      setOffset(0);
      setActionId('previous');
      setView('comparison');
    } else if (view === 'contigs' && contigs[selection]) {
      setTargetContig(contigs[selection]!.id);
      setRetryOf(undefined);
      setView('confirm');
    } else if (view === 'inspections') {
      const selected = evidence?.inspections[selection];
      if (selected) {
        if (selected.state === 'incomplete') {
          setTargetContig(selected.targetContig);
          setRetryOf(selected.id);
          setView('confirm');
        } else {
          setInspection(selected);
          showTab('genomic');
          setMode('genomic');
          setOffset(0);
          setView(selected.state === 'ready' ? 'comparison' : 'execute');
        }
      }
    } else if (view === 'comparison') {
      if (action === 'previous') {
        setOffset(Math.max(0, shownOffset - width));
      } else if (action === 'next') {
        setOffset(Math.min(maximumOffset, shownOffset + width));
      } else if (action === 'previous-gene') {
        void stepGene(onPrevious);
      } else if (action === 'next-gene') {
        void stepGene(onNext);
      } else if (action === 'pairs') {
        setSelection(optionIndex);
        setView('options');
      } else if (action === 'contigs' || action === 'inspections') {
        setSelection(0);
        setRetryOf(undefined);
        setView(action);
      } else {
        setInspection(undefined);
        setActionId('inspections');
        setOffset(0);
      }
    }
  };
  const bodyHeight = Math.max(0, pageRows - chrome.page);
  const feedbackHeight = Math.min(1, bodyHeight);
  const availableHeight = bodyHeight - feedbackHeight;
  // The review panel sits at the bottom of every main view, so the content above it never moves.
  const panelRows = mainView ? panel.restingHeight : 0;
  const contentHeight = Math.max(0, availableHeight - panelRows);
  const maximumGeneScroll = Math.max(0, geneMetrics.height - contentHeight);
  const shownGeneScroll = Math.min(geneScroll, maximumGeneScroll);
  useInput((input, key) => {
    if (saving || leaving.current) {
      return;
    }
    if (key.escape) {
      void back();
    } else if (input === '?') {
      setHelp(true);
    } else if (mainView && input === 'm') {
      panel.open();
    } else if (mainView && input === 'n' && canNext) {
      void stepGene(onNext);
    } else if (mainView && input === 'p' && canPrevious) {
      void stepGene(onPrevious);
    } else if (mainView && input === 'v' && onView) {
      onView();
    } else if (tab === 'gene' && (key.upArrow || key.downArrow || key.pageUp || key.pageDown)) {
      const step = key.pageUp || key.pageDown ? Math.max(1, contentHeight) : 1;
      setGeneScroll(Math.max(0, Math.min(maximumGeneScroll, shownGeneScroll + (key.upArrow || key.pageUp ? -step : step))));
    } else if (tab !== 'gene' && key.return && (view === 'confirm' || (columns >= 32 && pageRows >= 18))) {
      activate();
    }
  }, {
    isActive: inputActive && !help && !panel.editing && (view !== 'execute' || preparing),
  });
  if (help) {
    return <MarkdownDocumentPage title="Gene details help" load={loadHelp} onClose={() => setHelp(false)} inputActive={inputActive} />;
  }
  if (view === 'execute' && inspection && !preparing) {
    return <WorkflowExecutionScreen
      configurationPath={join(runDirectory, 'decisions/sequence-inspections', `${inspection.id}.yaml`)}
      prepareRun={runMode => prepareInspectionRun(runDirectory, inspection, runMode)}
      executeRun={executeSupportRun}
      dryRunGate={checkInspectionDryRun}
      inputActive={inputActive}
      stages={[
        {
          id: 'sequence-evidence',
          label: 'Inspect target region',
          rules: ['inspect_sequence'],
        },
      ]}
      onBack={() => {
        showTab('genomic');
        setMode('genomic');
        setOffset(0);
        setView('comparison');
        setReload(current => current + 1);
      }}
      labels={{
        title: 'Prepare genomic inspection',
        intro: 'Inspect the same numeric interval on the chosen target contig. This does not establish a corresponding gene. Only the inspection may run; upstream results are reused.',
        back: 'Back to comparison',
      }}
    />;
  }
  const title = 'Gene details';
  const detail = position ? `${referenceId} · ${String(position.index)}/${String(position.count)} filtered for "${position.filter}"` : referenceId;
  if (view === 'confirm') {
    return <EditPage
      title={title}
      detail={detail}
      saveLabel={retryOf ? 'Save linked retry and prepare Snakemake' : 'Save inspection and prepare Snakemake'}
      saveSelected
      saving={saving}
      problems={error ? [error] : []}
      back={retryOf ? 'Saved inspections' : 'Target chromosomes'}
      shortcuts={['Enter — Save decision', '? — Help']}
      onChromeHeight={measureChrome}
    >
      <Box height={Math.max(0, pageRows - chrome.page)} overflow="hidden" flexDirection="column">
        <Section title="Unverified target location" marginTop={0}>
        <Text wrap="truncate">Reference: {sanitizeTerminalText(evidence?.gene.referenceSpan.seqid ?? '')}:{String(evidence?.gene.referenceSpan.start)}–{String(evidence?.gene.referenceSpan.end)} ({sanitizeTerminalText(evidence?.gene.referenceSpan.strand ?? '')})</Text>
        <Text wrap="truncate">Target: {sanitizeTerminalText(targetContig)} · {String(evidence?.inventory.targetContigs.find(contig => contig.id === targetContig)?.length)} bases</Text>
        {retryOf ? <Text wrap="truncate">Retry of {retryOf}; original decision and partial evidence are retained.</Text> : null}
        <Text wrap="truncate">Same numeric interval and strand; clipping is recorded.</Text>
        <Text wrap="truncate">Genomic inspection only, not a gene model or evidence of gene loss. ? — Details</Text>
        </Section>
      </Box>
    </EditPage>;
  }
  const active = inputActive && !saving && !leaving.current;
  const loading = preparing ? 'Preparing comparison…' : openedSequences && !evidence && !error ? 'Reading sequence evidence…' : readingRequest ? 'Reading saved comparison…' : undefined;
  const smallTerminal = columns < 32 || pageRows < 18;
  let content: React.ReactNode;
  let footer: React.ReactNode = null;
  let inlineLoading = false;
  if (tab === 'gene') {
    content = <Box height={contentHeight} overflow="hidden" flexDirection="column">
      <Box ref={geneContentRef} marginTop={-shownGeneScroll} flexDirection="column" flexShrink={0}>
        <Section title="Gene" marginTop={0}>
          <ParameterList rows={facts} inputActive={false} labelWidth={Math.min(parameterLabelWidth(facts), Math.max(1, Math.floor((columns - 4) * 0.6)))} />
        </Section>
      </Box>
    </Box>;
  } else if (smallTerminal) {
    content = <Text wrap="truncate">Enlarge the terminal for comparison controls.</Text>;
  } else if (!evidence) {
    content = error ? <Alert variant="warning">{sanitizeTerminalText(error)}</Alert> : null;
  } else if (view === 'options') {
    content = <Section title="Choose transcript and target copy" marginTop={0}>
      <SelectableTable
        header={['Reference transcript', 'Target transcript', 'Target gene', 'Copy']}
        rows={evidence.gene.options.map(item => [item.referenceTranscript || 'unavailable', item.targetTranscript || 'not transferred / unmatched', item.targetId || 'unmapped', String(item.copyNumber)])}
        selectedIndex={selection}
        onSelect={setSelection}
        active={active}
        height={Math.max(4, contentHeight - 1)}
        noun="transcript/copy pairs"
      />
    </Section>;
  } else if (view === 'contigs') {
    content = <Section title="Choose target chromosome / contig" marginTop={0}>
      <Text wrap="truncate">Suggestions do not verify the gene’s target location.</Text>
      <SelectableTable
        header={['Target', 'Length', 'Suggestion evidence']}
        rows={contigs.map(item => [item.id, String(item.length), evidence.gene.contigSuggestions.find(suggestion => suggestion.target === item.id)?.origin ?? 'manual selection'])}
        selectedIndex={selection}
        onSelect={setSelection}
        active={active}
        height={Math.max(4, availableHeight - 2)}
        noun="contigs"
      />
    </Section>;
  } else if (view === 'inspections') {
    content = <Section title="Saved genomic inspections" marginTop={0}>
      {evidence.inspections.length === 0 ? <Text wrap="truncate">No inspection decision is saved yet.</Text> : <SelectableTable
        header={['Target contig', 'State', 'Origin / problem']}
        rows={evidence.inspections.map(item => [item.targetContig, item.state, item.issue ?? item.origin])}
        selectedIndex={selection}
        onSelect={setSelection}
        active={active}
        height={Math.max(4, availableHeight - 1)}
        noun="inspections"
      />}
    </Section>;
  } else {
    // Tables may wrap: retain their measured full height when switching to compact.
    const hasWindow = comparison !== undefined && !(inspection && mode !== 'genomic');
    const windowRows = hasWindow ? 6 : 1;
    const estimatedFullRows = hasWindow ? 23 + sequenceDetailRows(comparison, mode, inspection ? undefined : option?.diagnostics.reference, inspection ? undefined : option?.diagnostics.target).length : 1;
    const fullWindowRows = fullWindow?.key === windowKey ? fullWindow.height : estimatedFullRows;
    const fullRows = 2 + 1 + fullWindowRows + (error ? 1 : 0);
    const compactRows = 1 + windowRows + (error ? 1 : 0);
    const warnings = hasWindow ? comparisonWarnings(comparison) : [];
    // A warning alert has a border line above and below its text and a blank line before it.
    const fullWarningRows = warnings.length > 0 ? 3 + warnings.length : 0;
    const compactWarningRows = warnings.length;
    // Keep an action row, its position line, and the shared section heading visible.
    let level: 'full' | 'compact' | 'minimal' = 'minimal';
    if (columns >= 72 && contentHeight >= fullRows + fullWarningRows + 4) {
      level = 'full';
    } else if (contentHeight >= compactRows + compactWarningRows + 4) {
      level = 'compact';
    }
    const warningRows = level === 'full' ? fullWarningRows : level === 'compact' ? compactWarningRows : 0;
    const detailRows = level === 'full' ? fullRows : level === 'compact' ? compactRows : Math.max(0, Math.min(3, contentHeight - 4));
    const actionMargin = detailRows > 0 ? 1 : 0;
    const actionHeight = Math.max(2, Math.min(actions.length + 1, contentHeight - detailRows - warningRows - actionMargin - 1));
    const showWindow = level !== 'minimal';
    inlineLoading = showWindow && hasWindow && comparison.status === 'pending';
    content = <>
      {detailRows >= 1 ? <Section title={`${option?.referenceTranscript || 'No reference transcript'} → ${option?.targetTranscript || 'No target transcript'} · copy ${String(option?.copyNumber ?? 0)}`} marginTop={0}>
        {level === 'full' && detailRows >= 2 ? <Text wrap="truncate" color={inspection ? 'yellow' : undefined}>{inspection ? 'Unverified target location · same-coordinate inspection' : `Transcript ${String(option?.transcriptLengths.reference ?? '—')} → ${String(option?.transcriptLengths.target ?? '—')} nt · ${selectedRequest?.state === 'ready' ? 'saved' : 'transferred-model evidence'}`}</Text> : null}
      </Section> : null}
      {showWindow ? <Box marginTop={level === 'full' ? 1 : 0} flexDirection="column" flexShrink={0}>
        {inspection && mode !== 'genomic' ? <Text wrap="truncate">No target CDS/protein is established. Return to model evidence.</Text> : comparison ? <SequenceAlignmentWindow
          comparison={comparison}
          mode={mode}
          offset={shownOffset}
          width={width}
          referenceDiagnostic={inspection ? undefined : option?.diagnostics.reference}
          targetDiagnostic={inspection ? undefined : option?.diagnostics.target}
          compact={level === 'compact'}
          loadingLabel={loading}
          onFullHeight={measureFullWindow}
        /> : <Text wrap="truncate">{sanitizeTerminalText(inspection?.issue ?? 'Inspection pending; open saved inspections to prepare or retry.')}</Text>}
      </Box> : detailRows >= 3 ? <Text wrap="truncate">Enlarge the terminal for sequence rows; choices remain available.</Text> : null}
      {level !== 'minimal' && error ? <Text color="red" wrap="truncate">{sanitizeTerminalText(error)}</Text> : null}
      {/* The warning sits above the review panel, so the sequences keep their place between genes. */}
      <Box flexGrow={1} />
      {level === 'full' && warnings.length > 0 ? <Box marginTop={1} height={fullWarningRows - 1} overflow="hidden" flexShrink={0}>
        <Alert variant="warning">{sanitizeTerminalText(warnings.join('\n'))}</Alert>
      </Box> : null}
      {level === 'compact' ? warnings.map(warning => <Text key={warning} color="yellow" wrap="truncate">{sanitizeTerminalText(warning)}</Text>) : null}
    </>;
    footer = <Section title="Actions">
      <SelectableList
        count={actions.length}
        selectedIndex={actionIndex}
        onSelect={index => setActionId(actions[index]!.id)}
        renderItem={(index, selected) => <Text key={actions[index]!.id} wrap="truncate" color={selected ? 'cyan' : undefined}>{selected ? '› ' : '  '}{actions[index]!.label}</Text>}
        active={active && !panel.editing}
        height={actionHeight}
        noun="actions"
      />
    </Section>;
  }
  return <Page
    title={title}
    detail={detail}
    onChromeHeight={measureChrome}
    header={view === 'options' || view === 'comparison' ? <TabBar
      tabs={tabs}
      activeId={tab}
      onChange={next => {
        showTab(next);
        if (next !== 'gene') {
          setOpenedSequences(true);
          setMode(next);
          setOffset(0);
        }
      }}
      inputActive={active && !panel.editing}
    /> : undefined}
    shortcuts={panel.editing ? panel.shortcuts : [
      mainView && 'Tab/←/→ — Switch tab',
      tab === 'gene' && maximumGeneScroll > 0 && '↑/↓ — Scroll',
      tab === 'gene' && maximumGeneScroll > 0 && 'PageUp/PageDown — Page',
      tab !== 'gene' && !smallTerminal && 'Enter — Activate',
      ...(mainView ? panel.shortcuts : []),
      mainView && canPrevious && 'p — Previous gene',
      mainView && canNext && 'n — Next gene',
      mainView && onView && 'v — Genome view',
      '? — Help',
    ]}
    back={panel.back ?? (mainView ? 'Protein list' : 'Comparison')}
  >
    <Box height={bodyHeight} overflow="hidden" flexDirection="column">
      <Box height={availableHeight} overflow="hidden" flexDirection="column" flexShrink={0}>
        <Box flexGrow={1} flexShrink={1} overflow="hidden" flexDirection="column">{content}</Box>
        {mainView ? panel.element : null}
        {footer}
      </Box>
      <Box height={feedbackHeight} overflow="hidden" flexShrink={0}>
        {loading && !inlineLoading ? <Spinner label={loading} /> : viewStatus ? <Text color="yellow" wrap="truncate">{sanitizeTerminalText(viewStatus)}</Text> : null}
      </Box>
    </Box>
  </Page>;
}
