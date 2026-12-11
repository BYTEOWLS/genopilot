import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import React, {useEffect, useRef, useState} from 'react';
import {Alert, ConfirmInput} from '@inkjs/ui';
import {Box, Text, useInput, useWindowSize} from 'ink';
import {
  discoverPackagedWorkflows,
  type DiscoveredWorkflow,
} from '../../workflows/discovery.js';
import {
  countWorkflowRuns,
  deleteWorkflowRun,
  discoverWorkflowRuns,
  type DiscoveredRun,
} from '../../workflows/run-discovery.js';
import {formatDuration} from '../../workflows/run-timing.js';
import {Page} from '../components/page.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {RunResultsScreen} from '../run-results-screen/screen.js';
import {formatLocalDateTime} from '../utils.js';
import {
  useWorkflowSelection,
  WorkflowSelector,
  type WorkflowDiscovery,
} from '../components/workflow-selector.js';
import {mutedColor} from '../theme.js';
import {useTerminalTitle} from '../terminal-title.js';
import {useHomeSuspension} from '../home-navigation.js';
import type {GenoPilotDetails} from '../../workflows/configuration-validation.js';
import {supportsRunComparison} from '../../workflows/annotation-transfer/run-comparison.js';
import {RunComparisonScreen} from '../run-comparison-screen/screen.js';

export type RunDiscovery = (
  collectionRoot: string,
  workflow: DiscoveredWorkflow,
) => Promise<DiscoveredRun[]>;

export type RunDeletion = (runDirectory: string) => Promise<void>;

type RunState =
  | {state: 'loading'}
  | {state: 'failed'; message: string}
  | {state: 'ready'; runs: DiscoveredRun[]};

type DeletionState =
  | {state: 'confirm'; run: DiscoveredRun}
  | {state: 'deleting'; run: DiscoveredRun}
  | {state: 'failed'; run: DiscoveredRun; message: string};

function moveSelection<T>(
  values: readonly T[],
  selectedIndex: number,
  offset: -1 | 1,
): number {
  if (values.length === 0) {
    return 0;
  }
  return (selectedIndex + offset + values.length) % values.length;
}

function detail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function RunStatus({run}: {run: DiscoveredRun}): React.JSX.Element {
  switch (run.status) {
    case 'completed':
      return <Alert variant="success">Status: Completed</Alert>;
    case 'completed-with-warnings':
      return <Alert variant="warning">Completed with warnings</Alert>;
    case 'validation-failed':
      return <Alert variant="error">Validation failed</Alert>;
    case 'assessment-incomplete':
      return <Alert variant="error">Assessment refresh incomplete — retry required</Alert>;
    case 'transfer-degraded':
      return <Alert variant="error">Degraded transfer — partial results</Alert>;
    case 'incomplete':
      return <Alert variant="warning">Incomplete, interrupted, or failed</Alert>;
    case 'corrupt':
      return <Alert variant="error">Saved result is corrupt</Alert>;
    case 'incompatible':
      return <Alert variant="error">Unsupported or incompatible saved result</Alert>;
  }
}

/** The deletion of a run as its card shows it: the question, the progress, or the failure. */
function DeletionNotice({deletion, inputActive, onConfirm, onCancel}: {
  deletion: DeletionState;
  inputActive: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  switch (deletion.state) {
    case 'confirm':
      return (
        <Alert variant="warning">
          Permanently delete this run and all its files? <ConfirmInput
            isDisabled={!inputActive}
            defaultChoice="cancel"
            submitOnEnter={false}
            onConfirm={onConfirm}
            onCancel={onCancel}
          />
        </Alert>
      );
    case 'deleting':
      return <Text>Deleting run…</Text>;
    case 'failed':
      return <Alert variant="error">Could not delete run: {sanitizeTerminalText(deletion.message)}</Alert>;
  }
}

/** One run in the list: its name, description, dates, status, and any deletion in progress. */
function RunCard({run, selected, deletion, inputActive, formatDateTime, onConfirmDeletion, onCancelDeletion}: {
  run: DiscoveredRun;
  selected: boolean;
  deletion?: DeletionState;
  inputActive: boolean;
  formatDateTime: (value: string) => string;
  onConfirmDeletion: () => void;
  onCancelDeletion: () => void;
}): React.JSX.Element {
  const created = run.metadata.createdAt ? formatDateTime(run.metadata.createdAt) : 'Unavailable';
  const duration = run.timing ? ` · Duration: ${formatDuration(run.timing.durationMs)}` : '';
  const missing = run.missingLinkedPaths;
  return (
    <Box
      borderStyle="round"
      borderColor={selected ? 'cyan' : 'gray'}
      flexDirection="column"
      marginTop={1}
      paddingX={1}
    >
      <Text bold color={selected ? 'cyan' : undefined}>
        {selected ? '› ' : '  '}{sanitizeTerminalText(run.metadata.name ?? 'Unnamed run')}
      </Text>
      {run.metadata.description ? (
        <Text wrap="truncate">Description: {sanitizeTerminalText(run.metadata.description)}</Text>
      ) : null}
      <Text>Created: {created}{duration}</Text>
      <RunStatus run={run} />
      {missing > 0 ? (
        <Alert variant="warning">
          {String(missing)} linked path{missing === 1 ? ' is' : 's are'} missing
        </Alert>
      ) : null}
      {deletion ? (
        <DeletionNotice deletion={deletion} inputActive={inputActive} onConfirm={onConfirmDeletion} onCancel={onCancelDeletion} />
      ) : null}
    </Box>
  );
}

/** Selects and opens a persisted run without invoking Snakemake. */
export function OpenRunScreen({
  currentDirectory,
  genopilot,
  onBack,
  inputActive = true,
  discoverWorkflows = discoverPackagedWorkflows,
  discoverRuns = (collectionRoot, workflow) =>
    discoverWorkflowRuns(collectionRoot, workflow.manifest),
  deleteRun,
  countRuns = countWorkflowRuns,
  formatDateTime = formatLocalDateTime,
}: {
  currentDirectory: string;
  /** The running GenoPilot, recorded in what it exports. */
  genopilot: GenoPilotDetails;
  onBack: () => void;
  inputActive?: boolean;
  discoverWorkflows?: WorkflowDiscovery;
  discoverRuns?: RunDiscovery;
  deleteRun?: RunDeletion;
  countRuns?: (collectionRoot: string, workflowId: string) => Promise<number>;
  formatDateTime?: (value: string) => string;
}): React.JSX.Element {
  const {rows: terminalRows} = useWindowSize();
  const collectionRoot = resolve(currentDirectory, 'runs');
  const workflowSelection = useWorkflowSelection(discoverWorkflows);
  const [runCounts, setRunCounts] = useState<Record<string, number>>({});
  // A ref, so a caller's inline function does not recount on every render.
  const countRunsRef = useRef(countRuns);
  countRunsRef.current = countRuns;
  const workflows = workflowSelection.discovery.state === 'ready' ? workflowSelection.discovery.workflows : undefined;
  const [selectedWorkflow, setSelectedWorkflow] = useState<DiscoveredWorkflow>();
  // Counted again whenever the workflow list is shown, so a deletion is reflected.
  useEffect(() => {
    if (!workflows || selectedWorkflow) {
      return;
    }
    let active = true;
    // A workflow whose runs cannot be counted shows no count.
    void Promise.all(workflows.map(async workflow =>
      countRunsRef.current(collectionRoot, workflow.manifest.id).then(
        count => [[workflow.manifest.id, count] as const],
        () => [],
      ),
    )).then(counts => {
      if (active) {
        setRunCounts(Object.fromEntries(counts.flat()));
      }
    });
    return () => {
      active = false;
    };
  }, [workflows, selectedWorkflow, collectionRoot]);
  useTerminalTitle({label: selectedWorkflow?.manifest.label});
  const [runState, setRunState] = useState<RunState>();
  const [runIndex, setRunIndex] = useState(0);
  const [openedRun, setOpenedRun] = useState<DiscoveredRun>();
  const [comparing, setComparing] = useState(false);
  const [deletionState, setDeletionState] = useState<DeletionState>();
  useHomeSuspension(deletionState?.state === 'deleting' ? 'busy' : undefined);

  const openWorkflow = async (workflow: DiscoveredWorkflow): Promise<void> => {
    setSelectedWorkflow(workflow);
    setRunState({state: 'loading'});
    try {
      const runs = await discoverRuns(collectionRoot, workflow);
      setRunIndex(0);
      setRunState({state: 'ready', runs});
    } catch (error) {
      setRunState({state: 'failed', message: detail(error)});
    }
  };

  const confirmDeletion = async (run: DiscoveredRun): Promise<void> => {
    setDeletionState({state: 'deleting', run});
    try {
      if (deleteRun) {
        await deleteRun(run.directory);
      } else {
        if (!collectionRoot || !selectedWorkflow) {
          throw new Error('The selected workflow run directory is unavailable.');
        }
        await deleteWorkflowRun(collectionRoot, selectedWorkflow.manifest.id, run.directory);
      }
      setRunState(current => {
        if (current?.state !== 'ready') {
          return current;
        }
        return {state: 'ready', runs: current.runs.filter(candidate => candidate.directory !== run.directory)};
      });
      setRunIndex(index => Math.max(0, index - 1));
      setDeletionState(undefined);
    } catch (error) {
      setDeletionState({state: 'failed', run, message: detail(error)});
    }
  };

  const comparable = selectedWorkflow !== undefined && supportsRunComparison(selectedWorkflow.manifest) &&
    runState?.state === 'ready' && runState.runs.length >= 2;

  useInput((input, key) => {
    if (!inputActive || openedRun || comparing || !selectedWorkflow) {
      return;
    }
    if (deletionState) {
      if (deletionState.state === 'failed' && key.escape) {
        setDeletionState(undefined);
      }
      return;
    }
    if (key.escape) {
      setSelectedWorkflow(undefined);
      setRunState(undefined);
      return;
    }
    if (runState?.state !== 'ready') {
      return;
    }
    if (key.upArrow) {
      setRunIndex(index => moveSelection(runState.runs, index, -1));
    } else if (key.downArrow) {
      setRunIndex(index => moveSelection(runState.runs, index, 1));
    } else if (key.return) {
      const run = runState.runs[runIndex];
      if (run) {
        setOpenedRun(run);
      }
    } else if (input === 'c' && comparable) {
      setComparing(true);
    } else if (input.toLowerCase() === 'd') {
      const run = runState.runs[runIndex];
      if (run) {
        setDeletionState({state: 'confirm', run});
      }
    }
  });

  const visibleRunCount = Math.max(
    1,
    Math.floor((terminalRows - (deletionState ? 14 : 8)) / 8),
  );
  const visibleRunStart = runState?.state === 'ready'
    ? Math.max(0, Math.min(
        runIndex - Math.floor(visibleRunCount / 2),
        runState.runs.length - visibleRunCount,
      ))
    : 0;
  const visibleRuns = runState?.state === 'ready'
    ? runState.runs.slice(visibleRunStart, visibleRunStart + visibleRunCount)
    : [];

  if (openedRun && selectedWorkflow) {
    return (
      <RunResultsScreen
        runDirectory={openedRun.directory}
        manifest={selectedWorkflow.manifest}
        loaded={openedRun.loaded}
        runMetadata={openedRun.metadata}
        formatDateTime={formatDateTime}
        onBack={() => setOpenedRun(undefined)}
        inputActive={inputActive}
        cohortRerun={{snakefilePath: fileURLToPath(new URL(selectedWorkflow.manifest.entry_snakefile, selectedWorkflow.directoryUrl))}}
      />
    );
  }

  if (comparing && selectedWorkflow && runState?.state === 'ready') {
    return (
      <RunComparisonScreen
        runs={runState.runs}
        manifest={selectedWorkflow.manifest}
        outputRoot={collectionRoot}
        genopilot={genopilot}
        inputActive={inputActive}
        onBack={() => {
          setComparing(false);
          // A refresh from the comparison may have changed a run's status.
          void openWorkflow(selectedWorkflow);
        }}
      />
    );
  }

  if (!selectedWorkflow) {
    return (
      <WorkflowSelector
        title="Open existing run"
        selection={workflowSelection}
        onBack={onBack}
        onSelect={workflow => void openWorkflow(workflow)}
        detail={workflow => {
          const count = runCounts[workflow.manifest.id];
          return count === undefined ? undefined : `${String(count)} run${count === 1 ? '' : 's'}`;
        }}
        inputActive={inputActive}
      />
    );
  }

  return (
    <Page
      title="Open existing run"
      detail={selectedWorkflow.manifest.label}
      description={`Run directory: ${sanitizeTerminalText(collectionRoot)}`}
      shortcuts={['↑/↓ — Select', 'Enter — Open results', comparable && 'c — Compare runs', 'd — Delete']}
      back="Back to workflows"
    >
      {runState?.state === 'loading' ? <Text>Discovering runs…</Text> : null}
      {runState?.state === 'failed' ? <Alert variant="error">{sanitizeTerminalText(runState.message)}</Alert> : null}
      {runState?.state === 'ready' && runState.runs.length === 0 ? (
        <Alert variant="warning">No runs were found for this workflow.</Alert>
      ) : null}
      {visibleRuns.map((run, visibleIndex) => (
        <RunCard
          key={run.directory}
          run={run}
          selected={visibleRunStart + visibleIndex === runIndex}
          deletion={deletionState?.run.directory === run.directory ? deletionState : undefined}
          inputActive={inputActive}
          formatDateTime={formatDateTime}
          onConfirmDeletion={() => void confirmDeletion(run)}
          onCancelDeletion={() => setDeletionState(undefined)}
        />
      ))}
      {runState?.state === 'ready' && runState.runs.length > visibleRunCount ? (
        <Text color={mutedColor}>{runIndex + 1} of {runState.runs.length}</Text>
      ) : null}
    </Page>
  );
}
