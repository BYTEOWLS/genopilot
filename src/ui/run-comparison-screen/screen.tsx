import React, {useCallback, useEffect, useState} from 'react';
import {Alert} from '@inkjs/ui';
import {Box, Text, useInput, useWindowSize} from 'ink';
import type {GenoPilotDetails} from '../../workflows/configuration-validation.js';
import type {WorkflowManifest} from '../../workflows/manifest.js';
import type {DiscoveredRun} from '../../workflows/run-discovery.js';
import {
  compareRuns,
  exportRunComparison,
  loadComparableRun,
  type ComparableRun,
  type ComparisonMismatch,
  type ComparisonTables,
  type RunComparison,
  type RunLoad,
} from '../../workflows/annotation-transfer/run-comparison.js';
import {CheckboxGroup, type CheckboxRow} from '../components/checkbox-group.js';
import {EditPage} from '../components/page.js';
import {parameterLabelWidth} from '../components/parameter-list.js';
import {AssessmentRefreshScreen, type AssessmentRefresh} from '../run-results-screen/assessment-refresh.js';
import {useHomeSuspension} from '../home-navigation.js';
import {mutedColor} from '../theme.js';
import {formatLocalDateTime} from '../utils.js';
import {ComparedPage, runLabel, type ExportState} from './compared-page.js';

type Loads = ReadonlyMap<string, RunLoad | 'loading'>;

/** The highlighted rows of the runs compared last, by row ID; comparing other runs clears them. */
type Highlights = {
  runs: string;
  ids: ReadonlySet<string>;
};

type Phase =
  | {phase: 'select'}
  | {phase: 'compared'; comparison: RunComparison};

/** Lines of the select form besides its run rows: title, description, warning, margins, button, problems, shortcuts. */
const selectChromeLines = 16;

function detail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function valueText(value: unknown): string {
  return value === undefined ? 'missing' : JSON.stringify(value);
}

function mismatchText(mismatch: ComparisonMismatch, runs: readonly ComparableRun[]): string {
  const values = mismatch.values.map((value, index) => `${valueText(value)} (${runLabel(runs[index]!)})`);
  return `${mismatch.field} differs: ${values.join(', ')}`;
}

/**
 * Compares saved runs: the researcher selects two or more, marks a baseline, and sees their inputs
 * and summary metrics side by side. Viewing only reads saved files; export is explicit.
 */
export function RunComparisonScreen({
  runs,
  manifest,
  outputRoot,
  genopilot,
  onBack,
  inputActive,
  loadRun = loadComparableRun,
  exportComparison = exportRunComparison,
  refreshOperations,
  formatDateTime = formatLocalDateTime,
}: {
  /** The workflow's saved runs, in list order. */
  runs: readonly DiscoveredRun[];
  manifest: WorkflowManifest;
  outputRoot: string;
  genopilot: GenoPilotDetails;
  onBack: () => void;
  inputActive: boolean;
  loadRun?: (directory: string) => Promise<RunLoad>;
  exportComparison?: typeof exportRunComparison;
  refreshOperations?: AssessmentRefresh;
  formatDateTime?: (value: string) => string;
}): React.JSX.Element {
  const {rows: terminalRows} = useWindowSize();
  const [loads, setLoads] = useState<Loads>(() => new Map(runs.map(run => [run.directory, 'loading'])));
  const [checked, setChecked] = useState<readonly string[]>([]);
  const [baseline, setBaseline] = useState<string>();
  const [selected, setSelected] = useState<string>(runs[0]?.directory ?? 'save');
  const [problems, setProblems] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>({phase: 'select'});
  const [exportState, setExportState] = useState<ExportState>();
  const [refreshing, setRefreshing] = useState<DiscoveredRun>();
  const [highlights, setHighlights] = useState<Highlights>();
  useHomeSuspension(exportState?.state === 'exporting' ? 'busy' : undefined);

  const load = useCallback(async (directories: readonly string[]): Promise<void> => {
    await Promise.all(directories.map(async directory => {
      let result: RunLoad;
      try {
        result = await loadRun(directory);
      } catch (error) {
        result = {
          kind: 'not-comparable',
          reason: `Its saved files could not be read: ${detail(error)}`,
          refreshable: false,
        };
      }
      setLoads(current => new Map(current).set(directory, result));
    }));
  }, [loadRun]);

  useEffect(() => {
    void load(runs.map(run => run.directory));
  }, [load, runs]);

  const rowIds = [...runs.map(run => run.directory), 'save'];
  const selectedRun = runs.find(run => run.directory === selected);
  const selectedLoad = selectedRun ? loads.get(selectedRun.directory) : undefined;
  const effectiveBaseline = baseline !== undefined && checked.includes(baseline)
    ? baseline
    : runs.find(run => checked.includes(run.directory))?.directory;

  const startComparison = (): void => {
    const chosen = runs.filter(run => checked.includes(run.directory));
    if (chosen.length < 2) {
      setProblems(['Select at least two runs.']);
      return;
    }
    const ordered = [
      ...chosen.filter(run => run.directory === effectiveBaseline),
      ...chosen.filter(run => run.directory !== effectiveBaseline),
    ].map(run => loads.get(run.directory));
    const comparable = ordered.flatMap(item => typeof item === 'object' && item.kind === 'comparable' ? [item.run] : []);
    if (comparable.length !== ordered.length) {
      setProblems(['Every selected run must be comparable.']);
      return;
    }
    const result = compareRuns(comparable);
    if (result.kind === 'refused') {
      setProblems(result.mismatches.map(mismatch => mismatchText(mismatch, comparable)));
      return;
    }
    setProblems([]);
    setExportState(undefined);
    setPhase({phase: 'compared', comparison: result.comparison});
  };

  const startExport = async (comparison: RunComparison, tables: ComparisonTables): Promise<void> => {
    setExportState({state: 'exporting'});
    try {
      const {directory, files} = await exportComparison({
        comparison,
        outputRoot,
        genopilot,
        tables,
      });
      setExportState({state: 'exported', directory, files});
    } catch (error) {
      setExportState({state: 'failed', message: detail(error)});
    }
  };

  useInput((input, key) => {
    if (key.escape) {
      onBack();
      return;
    }
    if (key.tab || key.upArrow || key.downArrow) {
      const offset = key.upArrow || (key.tab && key.shift) ? -1 : 1;
      const index = Math.max(0, rowIds.indexOf(selected));
      setSelected(rowIds[(index + offset + rowIds.length) % rowIds.length]!);
      return;
    }
    if (selected === 'save' && key.return) {
      startComparison();
      return;
    }
    if (selectedRun && typeof selectedLoad === 'object') {
      if (input === 'b' && selectedLoad.kind === 'comparable') {
        setBaseline(selectedRun.directory);
        setChecked(current => current.includes(selectedRun.directory) ? current : [...current, selectedRun.directory]);
      } else if (input === 'r' && selectedLoad.kind === 'not-comparable' && selectedLoad.refreshable) {
        setRefreshing(selectedRun);
      }
    }
  }, {isActive: inputActive && !refreshing && phase.phase === 'select'});

  if (refreshing) {
    return (
      <AssessmentRefreshScreen
        runDirectory={refreshing.directory}
        manifest={manifest}
        operations={refreshOperations}
        inputActive={inputActive}
        onBack={() => {
          setLoads(current => new Map(current).set(refreshing.directory, 'loading'));
          setRefreshing(undefined);
          void load([refreshing.directory]);
        }}
      />
    );
  }

  if (phase.phase === 'compared') {
    const comparedRuns = phase.comparison.runs.map(run => run.directory).join('\n');
    return (
      <ComparedPage
        comparison={phase.comparison}
        exportState={exportState}
        stages={manifest.stages}
        formatDateTime={formatDateTime}
        highlighted={highlights?.runs === comparedRuns ? highlights.ids : new Set()}
        onHighlight={ids => setHighlights({
          runs: comparedRuns,
          ids,
        })}
        inputActive={inputActive && !refreshing}
        onBack={() => setPhase({phase: 'select'})}
        onExport={tables => void startExport(phase.comparison, tables)}
      />
    );
  }

  const checkboxRows: CheckboxRow[] = runs.map(run => {
    const item = loads.get(run.directory);
    let description: string;
    if (item === 'loading' || item === undefined) {
      description = 'reading…';
    } else if (item.kind === 'not-comparable') {
      description = `not comparable: ${item.reason}`;
    } else {
      description = run.directory === effectiveBaseline ? 'baseline' : '';
    }
    return {
      id: run.directory,
      label: runLabel(run.metadata),
      checked: checked.includes(run.directory),
      description,
      disabled: typeof item !== 'object' || item.kind !== 'comparable',
    };
  });
  const visibleCount = Math.max(3, terminalRows - selectChromeLines - problems.length);
  const selectedIndex = Math.max(0, runs.findIndex(run => run.directory === selected));
  const first = Math.max(0, Math.min(selectedIndex - Math.floor(visibleCount / 2), checkboxRows.length - visibleCount));
  const visibleRows = checkboxRows.slice(first, first + visibleCount);
  return (
    <EditPage
      title="Compare runs"
      detail={manifest.label}
      description="Select two or more runs and mark one as the baseline. The comparison only reads their saved files."
      shortcuts={[
        'Tab/↑/↓ — Run',
        selectedLoad && typeof selectedLoad === 'object' && selectedLoad.kind === 'comparable' && 'b — Baseline',
        selectedLoad && typeof selectedLoad === 'object' && selectedLoad.kind === 'not-comparable' && selectedLoad.refreshable && 'r — Refresh assessment',
        selected === 'save' && 'Enter — Compare',
      ]}
      back="Back to runs"
      saveLabel="Compare runs"
      saveSelected={selected === 'save'}
      problems={problems}
      problemsTitle="Not compared:"
    >
      <Box marginBottom={1}>
        <Alert variant="warning">A comparison is only meaningful between runs of the same species.</Alert>
      </Box>
      <CheckboxGroup
        rows={visibleRows}
        selectedId={selected}
        inputActive={inputActive}
        labelWidth={parameterLabelWidth(checkboxRows)}
        onChange={(id, value) => {
          setChecked(current => value ? [...current, id] : current.filter(item => item !== id));
        }}
      />
      {checkboxRows.length > visibleCount ? (
        <Text color={mutedColor}>{'  '}runs {String(first + 1)}–{String(first + visibleRows.length)} of {String(checkboxRows.length)}</Text>
      ) : null}
    </EditPage>
  );
}
