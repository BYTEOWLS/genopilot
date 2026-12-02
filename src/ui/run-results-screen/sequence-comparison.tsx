import React, {useCallback, useEffect, useRef, useState} from 'react';
import {join} from 'node:path';
import {Box, Text, useBoxMetrics, useInput, useWindowSize, type DOMElement} from 'ink';
import {Alert, Spinner} from '@inkjs/ui';
import {
  checkInspectionDryRun,
  prepareInspectionRun,
  readGeneSequences,
  readSequenceInspections,
  readSequenceInventory,
  saveSequenceInspection,
  windowCoordinates,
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
import type {DocumentsLoader} from '../../docs/documents.js';
import {EditPage, Page} from '../components/page.js';
import {Section} from '../components/section.js';
import {Table} from '../components/table.js';
import {SelectableList, SelectableTable} from '../components/selectable-list.js';
import {TabBar} from '../components/tabs.js';
import {MarkdownDocumentPage} from '../components/markdown-document-page.js';
import {WorkflowExecutionScreen} from '../new-run-screen/workflow-execution.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {useHomeSuspension} from '../home-navigation.js';
import {useExitCleanup} from '../exit-cleanup.js';

const modes = [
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

type ReadyEvidence = {
  inventory: SequenceInventory;
  gene: GeneSequenceEvidence;
  inspections: SequenceInspection[];
};
type View = 'options' | 'comparison' | 'contigs' | 'confirm' | 'inspections' | 'execute';
type ActionId = 'previous' | 'next' | 'pairs' | 'contigs' | 'inspections' | 'model';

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
    const color = problem && protein ? 'red' : symbol === '-' ? 'yellow' : protein ? (symbol === '*' ? 'yellow' : 'cyan') : baseColors[symbol] ?? 'magenta';
    return <Text key={index} color={color} bold={problem || symbol === '*' || symbol === '-'} underline={uncertain || start || problem}>{symbol}</Text>;
  })}</Text>;
}

export function SequenceAlignmentWindow({comparison, mode, offset, width, referenceDiagnostic, targetDiagnostic, compact = false, onFullHeight}: {
  comparison: SequenceComparison;
  mode: SequenceMode;
  offset: number;
  width: number;
  referenceDiagnostic?: TranslationDiagnostic;
  targetDiagnostic?: TranslationDiagnostic;
  compact?: boolean;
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
  const sequenceTable = <Table header={['Sequence', 'Reference', 'Target']} rows={sequenceDetailRows(comparison, mode, referenceDiagnostic, targetDiagnostic)} />;
  if (comparison.status !== 'ready') {
    return <Box ref={windowRef} flexDirection="column"><Section title="Sequences · unaligned" marginTop={0}>
      {comparison.status === 'pending' ? <Spinner label="Preparing comparison…" /> : <Text wrap="truncate">{sanitizeTerminalText(comparison.reason ?? 'Comparison unavailable.')}</Text>}
      <Text wrap="truncate">Positions are not paired; no differences inferred.</Text>
      {(['reference', 'target'] as const).map(role => {
        const side = comparison[role];
        return <Text key={role} wrap="truncate">{role === 'reference' ? 'Reference' : 'Target   '} {side.status === 'ready' ? `${sanitizeTerminalText(side.seqid ?? '')} ${windowCoordinates(side.sequence, side, offset, width, protein)}${side.clipped ? ' [clipped]' : ''}` : sanitizeTerminalText(side.reason)}</Text>;
      })}
      {(['reference', 'target'] as const).map(role => {
        const side = comparison[role];
        const diagnostic = role === 'reference' ? referenceDiagnostic : targetDiagnostic;
        return <Text key={role}>{role === 'reference' ? 'Ref  ' : 'Tgt  '}{side.status === 'ready' ? <SequenceRow sequence={side.sequence.slice(offset, offset + width)} markers="" protein={protein} offset={offset} firstColumn={0} terminalColumn={diagnostic?.stop === 'present' ? side.sequence.length - 1 : -1} startPresent={protein && diagnostic?.start === 'present'} /> : '—'}</Text>;
      })}
      {!compact ? <Section title="Sequence details">{sequenceTable}</Section> : null}
    </Section></Box>;
  }
  const left = comparison.alignedReference.slice(offset, offset + width);
  const right = comparison.alignedTarget.slice(offset, offset + width);
  const markers = comparison.markers.slice(offset, offset + width);
  const coordinates = (role: 'reference' | 'target'): string => {
    const side = comparison[role];
    const row = role === 'reference' ? comparison.alignedReference : comparison.alignedTarget;
    const position = windowCoordinates(row, side, offset, width, protein);
    const locus = side.status === 'ready' && side.seqid ? `${side.seqid} ` : '';
    return `${locus}${position}${side.status === 'ready' && side.step < 0 ? ' (−)' : ''}${side.status === 'ready' && side.clipped ? ' [clipped]' : ''}`;
  };
  return <Box ref={windowRef} flexDirection="column"><Section title="Aligned sequences" marginTop={0}>
    <Text wrap="truncate">Reference {sanitizeTerminalText(coordinates('reference'))}</Text>
    <Text wrap="truncate">Target    {sanitizeTerminalText(coordinates('target'))}</Text>
    <Text>Ref  <SequenceRow sequence={left} markers={markers} protein={protein} offset={offset} firstColumn={comparison.alignedReference.search(/[A-Z]/)} terminalColumn={referenceDiagnostic?.stop === 'present' ? comparison.alignedReference.replace(/-+$/, '').length - 1 : -1} startPresent={protein && referenceDiagnostic?.start === 'present'} /></Text>
    <Text>     {[...markers].map((mark, index) => <Text key={index} color={mark === '.' ? 'red' : mark === ':' ? 'yellow' : undefined} bold={mark === '.'}>{mark}</Text>)}</Text>
    <Text>Tgt  <SequenceRow sequence={right} markers={markers} protein={protein} offset={offset} firstColumn={comparison.alignedTarget.search(/[A-Z]/)} terminalColumn={targetDiagnostic?.stop === 'present' ? comparison.alignedTarget.replace(/-+$/, '').length - 1 : -1} startPresent={protein && targetDiagnostic?.start === 'present'} /></Text>
    {compact ? <Text wrap="truncate">Columns {String(offset + 1)}–{String(Math.min(offset + width, comparison.markers.length))}/{String(comparison.markers.length)}</Text> : <Section title="Comparison details">
      {sequenceTable}
      <Table header={['Comparison', 'Value']} rows={[
        ['Length change', `${String((comparison.targetLength ?? 0) - (comparison.referenceLength ?? 0))} ${protein ? 'aa' : 'nt'}`],
        ['Exact identity', `${((comparison.identity ?? 0) * 100).toFixed(1)}%`],
        ['Paired columns', `${((comparison.pairedFraction ?? 0) * 100).toFixed(1)}%`],
        ['Window columns', `${String(offset + 1)}–${String(Math.min(offset + width, comparison.markers.length))}/${String(comparison.markers.length)}`],
      ]} />
      <Text dimColor>? — Symbols and interpretation</Text>
    </Section>}
  </Section></Box>;
}

/** Displays saved evidence and requests missing comparisons through Snakemake. */
export function SequenceComparisonScreen({runDirectory, referenceId, inputActive, onBack, loadHelp, readComparison = readModelComparison, executeSupportRun = executeSnakemakeRun}: {
  runDirectory: string;
  referenceId: string;
  inputActive: boolean;
  onBack: () => void;
  loadHelp: DocumentsLoader;
  readComparison?: typeof readModelComparison;
  executeSupportRun?: typeof executeSnakemakeRun;
}): React.JSX.Element {
  const {columns, rows} = useWindowSize();
  const [evidence, setEvidence] = useState<ReadyEvidence>();
  const [error, setError] = useState<string>();
  const [view, setView] = useState<View>('options');
  const [mode, setMode] = useState<SequenceMode>('protein');
  const [optionIndex, setOptionIndex] = useState(0);
  const [selection, setSelection] = useState(0);
  const [actionId, setActionId] = useState<ActionId>('previous');
  const [chrome, setChrome] = useState({
    page: 12,
    surrounding: 0,
  });
  const measureChrome = useCallback((page: number, surrounding: number): void => {
    setChrome(current => current.page === page && current.surrounding === surrounding ? current : {
      page,
      surrounding,
    });
  }, []);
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
  const [modelRequest, setModelRequest] = useState<ModelComparisonRequest>();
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
    const controller = new AbortController();
    const load = async (): Promise<void> => {
      try {
        const inventory = await readSequenceInventory(runDirectory, controller.signal);
        if (inventory.status !== 'ready') {
          throw new Error(inventory.reason ?? 'Sequence evidence is unavailable.');
        }
        const path = inventory.genes.get(referenceId);
        if (!path) {
          throw new Error('No sequence evidence was recorded for this gene.');
        }
        const [gene, inspections] = await Promise.all([
          readGeneSequences(path, controller.signal),
          readSequenceInspections(runDirectory, referenceId, controller.signal),
        ]);
        controller.signal.throwIfAborted();
        if (gene.referenceId !== referenceId) {
          throw new Error('Sequence artifact belongs to a different reference gene.');
        }
        setEvidence({
          inventory,
          gene,
          inspections,
        });
        setInspection(current => current ? inspections.find(item => item.id === current.id) ?? current : undefined);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      }
    };
    void load();
    return () => controller.abort();
  }, [runDirectory, referenceId, reload]);
  const option = evidence?.gene.options[optionIndex];
  useEffect(() => {
    const controller = new AbortController();
    setModelRequest(undefined);
    if (!evidence || inspection || option?.comparisons[mode].status !== 'pending') {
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
  }, [runDirectory, referenceId, optionIndex, mode, evidence, inspection, reload, readComparison]);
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
  const comparison = inspection && mode === 'genomic' ? inspection.comparison : selectedRequest?.comparison ?? option?.comparisons[mode];
  useEffect(() => {
    if (leaving.current || view !== 'comparison' || inspection || !comparison || comparison.status !== 'pending' || readingRequest || preparing || attempted.current.has(selectionKey)) {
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
  }, [view, inspection, comparison, readingRequest, preparing, selectionKey, runDirectory, referenceId, optionIndex, mode, executeSupportRun]);
  const width = Math.max(1, Math.min(120, columns - 12));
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
    {
      id: 'pairs',
      label: 'Choose transcript / target copy',
    },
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
  useInput((input, key) => {
    if (saving || readingRequest || leaving.current) {
      return;
    }
    if (key.escape) {
      void back();
    } else if (input === '?') {
      setHelp(true);
    } else if (key.return && (view === 'confirm' || (columns >= 32 && pageRows >= 18))) {
      activate();
    }
  }, {
    isActive: inputActive && !help && (view !== 'execute' || preparing),
  });
  if (help) {
    return <MarkdownDocumentPage title="Sequence comparison help" load={loadHelp} onClose={() => setHelp(false)} inputActive={inputActive} />;
  }
  if (view === 'execute' && inspection) {
    if (preparing) {
      return <Page title="Sequence comparison" back="Comparison">
        <Spinner label="Finishing the current comparison…" />
      </Page>;
    }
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
  const title = 'Sequence comparison';
  const detail = referenceId;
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
  const active = inputActive && !saving && !readingRequest;
  const availableHeight = Math.max(0, pageRows - chrome.page);
  const smallTerminal = columns < 32 || pageRows < 18;
  let content: React.ReactNode;
  if (smallTerminal) {
    content = <Text wrap="truncate">Enlarge the terminal for comparison controls.</Text>;
  } else if (!evidence) {
    content = error ? <Alert variant="warning">{sanitizeTerminalText(error)}</Alert> : <Text>Reading saved sequence evidence…</Text>;
  } else if (view === 'options') {
    content = <Section title="Choose transcript and target copy" marginTop={0}>
      <SelectableTable
        header={['Reference transcript', 'Target transcript', 'Target gene', 'Copy']}
        rows={evidence.gene.options.map(item => [item.referenceTranscript || 'unavailable', item.targetTranscript || 'not transferred / unmatched', item.targetId || 'unmapped', String(item.copyNumber)])}
        selectedIndex={selection}
        onSelect={setSelection}
        active={active}
        height={Math.max(4, availableHeight - 1)}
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
    const windowRows = !hasWindow ? 1 : 7;
    const estimatedFullRows = hasWindow ? (comparison.status === 'ready' ? 17 : 11) + sequenceDetailRows(comparison, mode, inspection ? undefined : option?.diagnostics.reference, inspection ? undefined : option?.diagnostics.target).length : 1;
    const fullWindowRows = fullWindow?.key === windowKey ? fullWindow.height : estimatedFullRows;
    const fullRows = 2 + 1 + fullWindowRows + (error ? 1 : 0);
    const compactRows = 2 + windowRows + (error ? 1 : 0);
    // Keep an action row, its position line, and the shared section heading visible.
    const level = columns >= 72 && availableHeight >= fullRows + 4 ? 'full' : availableHeight >= compactRows + 4 ? 'compact' : 'minimal';
    const detailRows = level === 'full' ? fullRows : level === 'compact' ? compactRows : Math.max(0, Math.min(3, availableHeight - 4));
    const actionMargin = detailRows > 0 ? 1 : 0;
    const actionHeight = Math.max(2, Math.min(actions.length + 1, availableHeight - detailRows - actionMargin - 1));
    const showWindow = level !== 'minimal';
    content = <>
      {detailRows >= 1 ? <Section title={`${option?.referenceTranscript || 'No reference transcript'} → ${option?.targetTranscript || 'No target transcript'} · copy ${String(option?.copyNumber ?? 0)}`} marginTop={0}>
        {detailRows >= 2 ? <Text wrap="truncate" dimColor={!inspection} color={inspection ? 'yellow' : undefined}>{inspection ? 'Unverified target location · same-coordinate inspection' : `Transcript ${String(option?.transcriptLengths.reference ?? '—')} → ${String(option?.transcriptLengths.target ?? '—')} nt · ${selectedRequest?.state === 'ready' ? 'saved' : 'transferred-model evidence'}`}</Text> : null}
      </Section> : null}
      {showWindow ? <Box marginTop={level === 'full' ? 1 : 0} flexDirection="column">
        {inspection && mode !== 'genomic' ? <Text wrap="truncate">No target CDS/protein is established. Return to model evidence.</Text> : comparison ? <SequenceAlignmentWindow
          comparison={comparison.status === 'pending' && preparationFailure ? {
            ...comparison,
            status: 'unavailable',
            reason: preparationFailure,
          } : comparison}
          mode={mode}
          offset={shownOffset}
          width={width}
          referenceDiagnostic={inspection ? undefined : option?.diagnostics.reference}
          targetDiagnostic={inspection ? undefined : option?.diagnostics.target}
          compact={level === 'compact'}
          onFullHeight={measureFullWindow}
        /> : <Text wrap="truncate">{sanitizeTerminalText(inspection?.issue ?? 'Inspection pending; open saved inspections to prepare or retry.')}</Text>}
      </Box> : detailRows >= 3 ? <Text wrap="truncate">Enlarge the terminal for sequence rows; choices remain available.</Text> : null}
      {level !== 'minimal' && error ? <Text color="red" wrap="truncate">{sanitizeTerminalText(error)}</Text> : null}
      <Section title="Actions" marginTop={actionMargin}>
        <SelectableList
          count={actions.length}
          selectedIndex={actionIndex}
          onSelect={index => setActionId(actions[index]!.id)}
          renderItem={(index, selected) => <Text key={actions[index]!.id} wrap="truncate" color={selected ? 'cyan' : undefined}>{selected ? '› ' : '  '}{actions[index]!.label}</Text>}
          active={active}
          height={actionHeight}
          noun="actions"
        />
      </Section>
    </>;
  }
  return <Page
    title={title}
    detail={detail}
    onChromeHeight={measureChrome}
    header={view === 'comparison' && !smallTerminal ? <TabBar
      tabs={modes}
      activeId={mode}
      onChange={next => {
        setMode(next);
        setOffset(0);
      }}
      inputActive={active}
    /> : undefined}
    shortcuts={[view === 'comparison' && !smallTerminal && 'Tab/←/→ — Sequence type', !smallTerminal && 'Enter — Activate', '? — Help']}
    back={view === 'options' || view === 'comparison' ? 'Gene details' : 'Comparison'}
  >
    <Box height={availableHeight} overflow="hidden" flexDirection="column">
      <Box flexDirection="column" flexShrink={0}>{content}</Box>
    </Box>
  </Page>;
}
