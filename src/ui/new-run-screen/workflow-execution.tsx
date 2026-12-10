import {stat} from 'node:fs/promises';
import {dirname} from 'node:path';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Box, Text, useBoxMetrics, useInput, useWindowSize, type DOMElement} from 'ink';
import {Alert} from '@inkjs/ui';
import {LiveOutputBuffer} from '../../live-output.js';
import {
  applyRunEvent,
  initialRunProgress,
  readAppendedRunEvents,
  RunEventReader,
  type RunProgress,
  type StageProgress,
} from '../../workflows/run-events.js';
import type {WorkflowManifest, WorkflowStage} from '../../workflows/manifest.js';
import {
  applyIsolateEvent,
  initialIsolateProgress,
  perIsolateRules,
  settleIsolateProgress,
  type IsolateProgress,
  type ProgressIsolate,
} from '../../workflows/isolate-progress.js';
import {loadWorkflowResult, type LoadedWorkflowResult} from '../../workflows/results.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {LiveLog} from '../components/live-log.js';
import {RunResultsScreen, type CohortRerun} from '../run-results-screen/screen.js';
import {mutedColor} from '../theme.js';
import {useTerminalTitle, type TerminalTitleStatus} from '../terminal-title.js';
import {useHomeSuspension} from '../home-navigation.js';
import {useExitCleanup} from '../exit-cleanup.js';
import {Page} from '../components/page.js';
import {Section} from '../components/section.js';
import {IsolateProgressList, isolateProgressHeight} from './isolate-progress-list.js';
import {ElapsedTime} from '../components/elapsed-time.js';
import {appendExecutionRecord, stageSeconds} from '../../workflows/run-timing.js';

// Lines kept in memory so the researcher can scroll back through a long run. Complete output
// always remains on disk regardless of this cap; see the run's stdout/stderr log files.
const maximumRetainedLogLines = 5000;
const eventPollIntervalMs = 250;
// Rows this screen uses around the log window: the status alert (3), the log's own margin,
// border, title, scroll markers and footer (7), up to three failure lines (stage failure,
// process error, exit code), the elapsed time (1), and the page's title, margins, and shortcut
// line (4). The stage list varies per workflow and is measured separately. Space taken by an
// outer wrapper, such as the welcome screen's own header and footer, is not visible here and is
// not reserved.
const reservedChromeLines = 18;
const minimumVisibleLogLines = 5;

export type WorkflowProgressStage = {
  id: string;
  label: string;
  description?: string;
  rules?: readonly string[];
  per_isolate?: WorkflowStage['per_isolate'];
};

const stateMarkers: Record<StageProgress['state'], {marker: string; color?: string}> = {
  pending: {marker: '·'},
  running: {marker: '●', color: 'cyan'},
  completed: {marker: '✔', color: 'green'},
  failed: {marker: '✖', color: 'red'},
  'up-to-date': {marker: '✔'},
  'not-implemented': {marker: '—'},
};

function stageDetail(stage: StageProgress): string {
  if (stage.state === 'not-implemented') {
    return 'not implemented';
  }
  if (stage.state === 'up-to-date') {
    return 'up to date';
  }
  return `${String(stage.done)}/${String(stage.total)}`;
}

/** Renders stage state from structured events; console text is never read as workflow state. */
function StageProgressList({progress}: {progress: RunProgress}): React.JSX.Element {
  const width = Math.max(...progress.stages.map(stage => stage.label.length), 0);
  return (
    <Section title="Stages">
      {progress.stages.map(stage => {
        const {marker, color} = stateMarkers[stage.state];
        return (
          <Box key={stage.id} flexDirection="column">
            <Box>
              <Box width={width + 2} flexShrink={1}>
                <Text color={stage.state === 'pending' ? mutedColor : color} wrap="truncate">
                  {marker} {sanitizeTerminalText(stage.label)}
                </Text>
              </Box>
              <Box flexShrink={0} paddingLeft={1}><Text color={color}>{stageDetail(stage)}</Text></Box>
            </Box>
            {(stage.state === 'running' || stage.state === 'failed') && stage.description?.trim() && stage.description.trim() !== stage.label.trim() ? (
              <Box paddingLeft={2}>
                <Text color={mutedColor}>{sanitizeTerminalText(stage.description.trim())}</Text>
              </Box>
            ) : null}
          </Box>
        );
      })}
      <Text color={mutedColor}>
        {progress.planned
          ? `${String(progress.done)}/${String(progress.total)} jobs`
          : 'Waiting for Snakemake to schedule jobs…'}
      </Text>
    </Section>
  );
}

function hasSucceeded(finished: FinishedExecution): boolean {
  return finished.exitCode === 0 && !finished.error;
}

/**
 * Marks the terminal title while Snakemake runs and keeps the outcome there afterwards, so a run
 * that finished in a background tab is recognizable without switching to it.
 */
function terminalTitleStatus(
  screen: ExecutionState<WorkflowRun>,
): TerminalTitleStatus | undefined {
  switch (screen.state) {
    case 'running':
      return 'running';
    case 'finished':
      return hasSucceeded(screen) ? 'succeeded' : 'failed';
    case 'result':
      return hasSucceeded(screen.finished) ? 'succeeded' : 'failed';
    default:
      return undefined;
  }
}

export type WorkflowRunMode = 'dry-run' | 'execute';

/** The presentation-level shape of a prepared run; the transport details stay in `execution.ts`. */
export type WorkflowRun = {
  mode: WorkflowRunMode;
  command: string;
  stdoutLogPath: string;
  stderrLogPath: string;
  /** Where the run appends its structured progress events; absent for a dry run. */
  eventsPath?: string;
};

/**
 * Checks a finished, successful dry run before the execution runs: nothing when it may be
 * executed, otherwise why not.
 */
export type DryRunGate<R extends WorkflowRun> = (run: R) => Promise<{allowed: true} | {allowed: false; reason: string}>;

export type WorkflowRunResult = WorkflowRun & {exitCode: number | null; peakMemoryBytes?: number};

export type WorkflowRunPreparer<R extends WorkflowRun> = (mode: WorkflowRunMode) => R;

export type WorkflowRunExecutor<R extends WorkflowRun> = (
  run: R,
  onOutput: (output: {stream: 'stdout' | 'stderr'; text: string}) => void,
  signal: AbortSignal,
) => Promise<WorkflowRunResult>;

export type WorkflowExecutionOutcome = {
  succeeded: boolean;
  exitCode?: number | null;
  error?: string;
  stdoutLogPath: string;
  stderrLogPath: string;
};

/** Bookkeeping after a successful run: what is shown while it runs, and its eventual note. */
export type RunFollowUp = {label: string; outcome: Promise<string | undefined>};

export type WorkflowResultHandoff = {
  runDirectory: string;
  manifest: WorkflowManifest;
  loadResult?: typeof loadWorkflowResult;
  /** Lets the results review a reference-consensus cohort and rerun its iterations. */
  cohortRerun?: CohortRerun;
};

type PersistedRunResult = {
  loaded: LoadedWorkflowResult;
  outcome: WorkflowExecutionOutcome;
  handoff: Pick<WorkflowResultHandoff, 'runDirectory' | 'manifest' | 'cohortRerun'>;
};

type FinishedExecution = {
  state: 'finished';
  run: WorkflowRun;
  /** The dry run an execution starts with to pass the dry-run gate; see `start`. */
  checking?: boolean;
  /** When the process was started and when it ended, in epoch milliseconds. */
  startedAt: number;
  endedAt: number;
  logLines: string[];
  exitCode?: number | null;
  error?: string;
  /** What the success follow-up reported, e.g. that a downloaded accession was cataloged. */
  followUp?: {text: string; error: boolean};
  /** What the dry-run gate decided about this dry run. */
  gate?: {allowed: boolean; text: string};
  // Present once a finished execution's persisted results are loaded and can be opened.
  result?: PersistedRunResult;
};

type ExecutionState<R extends WorkflowRun> =
  | {state: 'ready'; mode: WorkflowRunMode}
  | {state: 'running'; run: R; logLines: string[]; startedAt: number; checking?: boolean}
  | FinishedExecution
  | {state: 'result'; finished: FinishedExecution & {result: PersistedRunResult}};

const modeOptions: readonly {mode: WorkflowRunMode; label: string; description: string}[] = [
  {
    mode: 'dry-run',
    label: 'Dry run',
    description: 'Preview the jobs Snakemake would execute without producing results.',
  },
  {
    mode: 'execute',
    label: 'Run workflow',
    description: 'Execute the jobs and write results into the run directory.',
  },
];

async function defaultFileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Starts a saved run through the managed Snakemake runtime and follows its output.
 *
 * A dry run and an execution are independent choices rather than a fixed sequence: previewing
 * jobs is valuable while a workflow is still being developed, but a researcher running a
 * released, stable workflow should not have to dry-run it first.
 */
export function WorkflowExecutionScreen<R extends WorkflowRun>({
  configurationPath,
  prepareRun,
  executeRun,
  onBack,
  inputActive,
  stages = [],
  readEvents = readAppendedRunEvents,
  recordTiming = appendExecutionRecord,
  resultHandoff,
  onSucceeded,
  executionUnavailableReason,
  isolates = [],
  completedIsolates,
  dryRunGate,
  fileSize = defaultFileSize,
  labels = {},
}: {
  configurationPath: string;
  prepareRun: WorkflowRunPreparer<R>;
  executeRun: WorkflowRunExecutor<R>;
  onBack: () => void;
  inputActive: boolean;
  stages?: readonly WorkflowProgressStage[];
  readEvents?: typeof readAppendedRunEvents;
  /** Saves an execution's timing in its run directory when Snakemake ends. */
  recordTiming?: typeof appendExecutionRecord;
  resultHandoff?: WorkflowResultHandoff;
  /**
   * Runs after a successful execution, never a dry run, and returns nothing when there is nothing
   * to do. Its outcome is only reported; it cannot change the run's status or outputs.
   */
  onSucceeded?: () => RunFollowUp | undefined;
  /**
   * Why the workflow cannot be executed yet. The execution stays listed, visibly marked as not
   * available, and only the dry run can be started.
   */
  executionUnavailableReason?: string;
  /** The run's isolates, each shown with its own progress when a stage splits its rules per isolate. */
  isolates?: readonly ProgressIsolate[];
  /** The isolates whose results are complete, read after a failed execution; see `settleIsolateProgress`. */
  completedIsolates?: () => Promise<ReadonlySet<string>>;
  /**
   * When given, starting the execution first runs the dry run and checks what it would schedule;
   * the execution follows only when the check passes. Once refused, the execution stays
   * unavailable until a dry run passes.
   */
  dryRunGate?: DryRunGate<R>;
  /** The size of the event file before an execution appends to it; 0 when it does not exist. */
  fileSize?: (path: string) => Promise<number>;
  /** Wording for starting something other than a newly configured run, such as a cohort iteration. */
  labels?: {title?: string; intro?: string; back?: string};
}): React.JSX.Element {
  const [gateReason, setGateReason] = useState<string | undefined>();
  const unavailableReason = executionUnavailableReason ?? gateReason;
  const availableModes = modeOptions.filter(option =>
    option.mode !== 'execute' || unavailableReason === undefined);
  // With a gate, the execution checks itself first, so it is the one action to start.
  const [screen, setScreen] = useState<ExecutionState<R>>({
    state: 'ready',
    mode: dryRunGate && unavailableReason === undefined ? 'execute' : 'dry-run',
  });
  useTerminalTitle({status: terminalTitleStatus(screen)});
  // Leaving would unmount the screen and abort Snakemake without waiting for its cleanup.
  useHomeSuspension(screen.state === 'running' ? 'busy' : undefined);
  const [progress, setProgress] = useState<RunProgress>(() => initialRunProgress([...stages]));
  const initialIsolates = (): readonly IsolateProgress[] =>
    initialIsolateProgress(isolatesRef.current, perIsolateRules(stagesRef.current));
  const isolatesRef = useRef(isolates);
  isolatesRef.current = isolates;
  // Lines back from the newest; 0 follows the output as it arrives.
  const [scrollOffset, setScrollOffset] = useState(0);
  // Every visit to the mode chooser re-prepares both commands so a second attempt in the same
  // run directory gets its own timestamped log files instead of colliding with the first.
  const [attempt, setAttempt] = useState(0);
  const abortController = useRef<AbortController | undefined>(undefined);
  const pendingRun = useRef<Promise<void> | undefined>(undefined);
  useExitCleanup(async () => {
    abortController.current?.abort();
    await pendingRun.current;
  });
  const liveOutput = useRef<LiveOutputBuffer | undefined>(undefined);
  // Read from callbacks that must not be re-created when a caller passes fresh literals.
  const stagesRef = useRef(stages);
  stagesRef.current = stages;
  const readEventsRef = useRef(readEvents);
  readEventsRef.current = readEvents;
  const eventReader = useRef(new RunEventReader());
  const eventOffset = useRef(0);
  const jobStages = useRef(new Map<number, string>());
  const jobIsolates = useRef(new Map<number, string>());
  const [isolateProgress, setIsolateProgress] = useState<readonly IsolateProgress[]>(initialIsolates);

  useEffect(() => () => abortController.current?.abort(), []);

  // Held in a ref because callers pass an inline arrow: a plain dependency on `prepareRun`
  // would re-prepare on every render, and each preparation stamps fresh log-file names, so the
  // paths on screen would drift away from the ones the next Enter actually uses.
  const prepareRunRef = useRef(prepareRun);
  prepareRunRef.current = prepareRun;
  const {rows: terminalRows, columns: terminalColumns} = useWindowSize();
  const stageProgressRef = useRef<DOMElement>(null);
  const stageProgressMetrics = useBoxMetrics(stageProgressRef);
  // Isolate rows share the screen with the log; beyond a quarter of it, the busiest are shown.
  const maximumIsolateRows = Math.max(3, Math.floor(terminalRows / 4));
  const preparedRuns = useMemo(
    () => ({
      'dry-run': prepareRunRef.current('dry-run'),
      execute: prepareRunRef.current('execute'),
    }),
    [attempt],
  );

  /** Applies everything appended to the event file since the last read. */
  const drainEvents = useCallback(async (eventsPath: string | undefined): Promise<void> => {
    if (!eventsPath || eventOffset.current < 0) {
      return;
    }
    try {
      const appended = await readEventsRef.current(
        eventsPath,
        eventOffset.current,
        eventReader.current,
      );
      eventOffset.current = appended.offset;
      if (appended.events.length > 0) {
        setProgress(current =>
          appended.events.reduce(
            (state, event) => applyRunEvent(state, event, jobStages.current, [...stagesRef.current]),
            current,
          ),
        );
        const rules = perIsolateRules(stagesRef.current);
        setIsolateProgress(current =>
          appended.events.reduce(
            (state, event) => applyIsolateEvent(state, event, jobIsolates.current, rules),
            current,
          ),
        );
      }
    } catch {
      // Following progress must never interfere with the run itself; the complete Snakemake
      // logs remain on disk either way.
    }
  }, []);

  const runningEventsPath = screen.state === 'running' ? screen.run.eventsPath : undefined;
  useEffect(() => {
    if (!runningEventsPath) {
      return;
    }
    const timer = setInterval(() => {
      void drainEvents(runningEventsPath);
    }, eventPollIntervalMs);
    return () => clearInterval(timer);
  }, [runningEventsPath, drainEvents]);

  const loadPersistedResult = async (): Promise<LoadedWorkflowResult> => {
    if (!resultHandoff) {
      throw new Error('Result handoff is not configured.');
    }
    try {
      return await (resultHandoff.loadResult ?? loadWorkflowResult)(
        resultHandoff.runDirectory,
        resultHandoff.manifest,
      );
    } catch (error) {
      return {
        kind: 'incompatible',
        error: {
          kind: 'invalid-summary',
          message: `Persisted results could not be loaded: ${errorMessage(error)}`,
        },
      };
    }
  };

  /**
   * Starts a dry run or an execution. With a dry-run gate, an execution starts as its dry run
   * (`checkFirst`) and continues as the execution only when the gate allows it.
   */
  const start = (mode: WorkflowRunMode, checkFirst = mode === 'execute' && dryRunGate !== undefined): void => {
    const run = preparedRuns[checkFirst ? 'dry-run' : mode];
    const controller = new AbortController();
    abortController.current = controller;
    eventReader.current = new RunEventReader();
    // Unknown until the event file's current size is read below; nothing is read before that.
    eventOffset.current = -1;
    jobStages.current = new Map();
    jobIsolates.current = new Map();
    setIsolateProgress(initialIsolates());
    setScrollOffset(0);
    setProgress(initialRunProgress([...stagesRef.current]));
    const startedAt = Date.now();
    setScreen({state: 'running', run, logLines: [], startedAt, ...(checkFirst ? {checking: true} : {})});
    liveOutput.current = new LiveOutputBuffer(lines => {
      setScreen(current =>
        current.state === 'running'
          ? {...current, logLines: [...current.logLines, ...lines].slice(-maximumRetainedLogLines)}
          : current,
      );
      // The offset counts back from the newest line, so arriving output would otherwise drag
      // the view forward while it is being read. Holding a scrolled position means moving the
      // offset with the new lines; following (offset 0) stays pinned to the end.
      setScrollOffset(current => (current === 0 ? 0 : current + lines.length));
    });
    // The event file is appended to by every attempt in the run directory, so this attempt's
    // progress starts where the file ended.
    const startOffset = run.eventsPath ? fileSize(run.eventsPath).catch(() => 0) : Promise.resolve(0);
    let firstEventOffset = 0;
    /** Records this execution's process times, with stage times from the events it appended. */
    const saveTiming = async (endedAt: number, exitCode?: number | null, peakMemoryBytes?: number): Promise<void> => {
      if (!run.eventsPath) {
        return;
      }
      const {events} = await readEventsRef.current(run.eventsPath, firstEventOffset, new RunEventReader());
      // A timing that cannot be saved leaves the run without one; it never fails the run.
      await recordTiming(dirname(run.eventsPath), {
        started_at: new Date(startedAt).toISOString(),
        finished_at: new Date(endedAt).toISOString(),
        duration_seconds: Math.round((endedAt - startedAt) / 1000),
        ...(typeof exitCode === 'number' ? {exit_code: exitCode} : {}),
        ...(peakMemoryBytes === undefined ? {} : {peak_memory_bytes: peakMemoryBytes}),
        command: run.command,
        stages: stageSeconds(events, stagesRef.current, endedAt),
      }).catch(() => undefined);
    };
    pendingRun.current = startOffset.then(offset => {
      eventOffset.current = offset;
      firstEventOffset = offset;
      return executeRun(
        run,
        output => liveOutput.current?.append(output.stream, output.text),
        controller.signal,
      );
    }).then(
      async result => {
        const endedAt = Date.now();
        liveOutput.current?.flush();
        // The last events can land after the final poll, so drain once more before settling.
        await drainEvents(run.eventsPath);
        await saveTiming(endedAt, result.exitCode, result.peakMemoryBytes);
        const persisted =
          run.mode === 'execute' && resultHandoff
            ? {
                loaded: await loadPersistedResult(),
                handoff: resultHandoff,
                outcome: {
                  succeeded: result.exitCode === 0,
                  exitCode: result.exitCode,
                  stdoutLogPath: result.stdoutLogPath,
                  stderrLogPath: result.stderrLogPath,
                },
              }
            : undefined;
        if (run.mode === 'execute') {
          await settleIsolates(result.exitCode === 0);
        }
        const followUp = run.mode === 'execute' && result.exitCode === 0 ? onSucceeded?.() : undefined;
        const gate = run.mode === 'dry-run' && dryRunGate ? await checkGate(run, result.exitCode === 0) : undefined;
        // The check passed: the execution follows, unless the screen was left meanwhile.
        if (checkFirst && gate?.allowed) {
          if (!controller.signal.aborted) {
            start('execute', false);
          }
          return;
        }
        setScreen(current => ({
          state: 'finished',
          run: result,
          startedAt,
          endedAt,
          logLines: current.state === 'running' ? current.logLines : [],
          exitCode: result.exitCode,
          ...(followUp ? {followUp: {text: followUp.label, error: false}} : {}),
          ...(gate ? {gate} : {}),
          ...(checkFirst ? {checking: true} : {}),
          ...(persisted ? {result: persisted} : {}),
        }));
        // The run is finished either way; its follow-up may take a while and must not hold the
        // finished screen back, so its outcome is filled in when it arrives.
        if (followUp) {
          followUp.outcome.then(
            text => setFollowUp(text ? {text, error: false} : undefined),
            error => setFollowUp({text: errorMessage(error), error: true}),
          );
        }
      },
      async error => {
        const endedAt = Date.now();
        liveOutput.current?.flush();
        await drainEvents(run.eventsPath);
        // A stopped or failed execution carries the peak memory it reached.
        const peak = (error as {peakMemoryBytes?: unknown} | undefined)?.peakMemoryBytes;
        await saveTiming(endedAt, undefined, typeof peak === 'number' ? peak : undefined);
        if (run.mode === 'execute') {
          await settleIsolates(false);
        }
        const message = errorMessage(error);
        const persisted =
          run.mode === 'execute' && resultHandoff
            ? {
                loaded: await loadPersistedResult(),
                handoff: resultHandoff,
                outcome: {
                  succeeded: false,
                  error: message,
                  stdoutLogPath: run.stdoutLogPath,
                  stderrLogPath: run.stderrLogPath,
                },
              }
            : undefined;
        setScreen(current => ({
          state: 'finished',
          run,
          startedAt,
          endedAt,
          logLines: current.state === 'running' ? current.logLines : [],
          error: message,
          ...(checkFirst ? {checking: true} : {}),
          ...(persisted ? {result: persisted} : {}),
        }));
      },
    );
  };

  /** Applies the dry-run gate to a finished dry run and offers or withholds the execution. */
  const checkGate = async (run: R, succeeded: boolean): Promise<{allowed: boolean; text: string}> => {
    if (!succeeded) {
      const text = 'The dry run failed, so the workflow was not run.';
      setGateReason(text);
      return {allowed: false, text};
    }
    let decision: Awaited<ReturnType<DryRunGate<R>>>;
    try {
      decision = await (dryRunGate as DryRunGate<R>)(run);
    } catch (error) {
      decision = {allowed: false, reason: `The dry run could not be checked: ${errorMessage(error)}`};
    }
    if (decision.allowed) {
      setGateReason(undefined);
      return {allowed: true, text: 'Only the expected steps would run; the workflow can run.'};
    }
    setGateReason(decision.reason);
    return {allowed: false, text: decision.reason};
  };

  /** Marks isolates finished in this or an earlier attempt as complete once Snakemake exits. */
  const settleIsolates = async (succeeded: boolean): Promise<void> => {
    let completed: ReadonlySet<string> | 'all' = 'all';
    if (!succeeded) {
      try {
        completed = (await completedIsolates?.()) ?? new Set();
      } catch {
        // Unknown completion leaves every isolate as its events left it.
        completed = new Set();
      }
    }
    setIsolateProgress(current => settleIsolateProgress(current, completed));
  };

  /** Records the follow-up outcome on the finished run, also while its results are open. */
  const setFollowUp = (followUp: FinishedExecution['followUp']): void => {
    const withFollowUp = (finished: FinishedExecution): FinishedExecution => {
      const {followUp: _previous, ...rest} = finished;
      return followUp ? {...rest, followUp} : rest;
    };
    setScreen(current => {
      if (current.state === 'finished') {
        return withFollowUp(current);
      }
      if (current.state === 'result') {
        return {...current, finished: {...withFollowUp(current.finished), result: current.finished.result}};
      }
      return current;
    });
  };

  const returnToModes = (mode: WorkflowRunMode): void => {
    setAttempt(current => current + 1);
    setScreen({state: 'ready', mode});
  };

  const logLines = screen.state === 'running' || screen.state === 'finished' ? screen.logLines : [];
  const visibleLogLines = Math.max(
    minimumVisibleLogLines,
    terminalRows - reservedChromeLines -
      // Only an execution shows stage and isolate progress; a dry run gives its rows to the log.
      ((screen.state === 'running' || screen.state === 'finished') && screen.run.eventsPath
        ? stageProgressMetrics.height + isolateProgressHeight(isolateProgress.length, maximumIsolateRows)
        : 0),
  );
  // Scrolling is clamped to what is actually behind the window, so the view can never be
  // parked past the start of the retained output.
  const maximumScrollOffset = Math.max(0, logLines.length - visibleLogLines);
  // Clamped on the way out rather than in state: the retained buffer is trimmed as the run
  // grows, so a held position can fall off the start of what is still kept.
  const effectiveScrollOffset = Math.min(scrollOffset, maximumScrollOffset);
  const scroll = (byLines: number): void => {
    setScrollOffset(Math.min(maximumScrollOffset, Math.max(0, effectiveScrollOffset + byLines)));
  };

  useInput(
    (input, key) => {
      // Scrolling the log stays available while the workflow runs and after it finishes; it
      // never starts, stops, or otherwise affects the process.
      if (screen.state === 'running' || screen.state === 'finished') {
        if (key.upArrow) {
          scroll(1);
          return;
        }
        if (key.downArrow) {
          scroll(-1);
          return;
        }
        if (key.pageUp) {
          scroll(visibleLogLines);
          return;
        }
        if (key.pageDown) {
          scroll(-visibleLogLines);
          return;
        }
        if (input === 'g') {
          setScrollOffset(maximumScrollOffset);
          return;
        }
        if (input === 'G') {
          setScrollOffset(0);
          return;
        }
      }
      if (screen.state === 'running' || screen.state === 'result') {
        return;
      }
      if (screen.state === 'finished') {
        // The run stays on screen after it finishes; the researcher decides when to open its
        // persisted results.
        if (key.return && screen.result) {
          setScreen({state: 'result', finished: {...screen, result: screen.result}});
          return;
        }
        if (!key.escape) {
          return;
        }
        // A finished dry run is a step towards executing, so Esc offers the mode chooser again
        // with the execution preselected. A finished execution has nothing left to choose.
        if (screen.run.mode === 'dry-run') {
          returnToModes(unavailableReason === undefined ? 'execute' : 'dry-run');
        } else {
          onBack();
        }
        return;
      }
      if (key.escape) {
        onBack();
      } else if (key.upArrow || key.downArrow || input === ' ') {
        const offset = key.upArrow ? -1 : 1;
        const currentIndex = availableModes.findIndex(option => option.mode === screen.mode);
        const option = availableModes[(currentIndex + offset + availableModes.length) % availableModes.length];
        if (option) {
          setScreen({state: 'ready', mode: option.mode});
        }
      } else if (key.return) {
        start(screen.mode);
      }
    },
    {isActive: inputActive},
  );

  if (screen.state === 'result') {
    const {result} = screen.finished;
    return (
      <RunResultsScreen
        runDirectory={result.handoff.runDirectory}
        manifest={result.handoff.manifest}
        loaded={result.loaded}
        executionOutcome={result.outcome}
        onBack={() => setScreen(screen.finished)}
        inputActive={inputActive}
        {...(result.handoff.cohortRerun ? {cohortRerun: result.handoff.cohortRerun} : {})}
      />
    );
  }

  if (screen.state === 'ready') {
    const run = preparedRuns[screen.mode];
    return (
      <Page
        title={labels.title ?? 'Start run'}
        shortcuts={[availableModes.length > 1 && '↑/↓ — Choose', 'Enter — Start']}
        back={labels.back ?? 'Back to workflow'}
      >
        <Alert variant="info">{labels.intro ?? 'Choose how to start this run. It is saved when it starts.'}</Alert>
        <Text>{sanitizeTerminalText(configurationPath)}</Text>
        <Box marginTop={1} flexDirection="column">
          {modeOptions.map(option => {
            const selected = option.mode === screen.mode;
            const unavailable = !availableModes.includes(option);
            return (
              <Box key={option.mode} flexDirection="column">
                <Text color={selected ? 'cyan' : unavailable ? mutedColor : undefined}>
                  {selected ? '›' : ' '} ({selected ? '●' : ' '}) {option.label}
                  {unavailable ? ' — not available yet' : ''}
                </Text>
                <Text color={mutedColor} wrap="wrap">
                  {'      '}
                  {unavailable ? unavailableReason : option.description}
                </Text>
              </Box>
            );
          })}
        </Box>
        <Section title="Snakemake command">
          <Text wrap="wrap">{sanitizeTerminalText(run.command)}</Text>
        </Section>
      </Page>
    );
  }

  const finished = screen.state === 'finished';
  const error = finished ? screen.error : undefined;
  const exitCode = finished ? screen.exitCode : undefined;
  const succeeded = finished && hasSucceeded(screen);
  const checking = screen.state === 'running' || screen.state === 'finished' ? screen.checking === true : false;
  // The check an execution starts with is part of running it, so it is shown as the run.
  const label = checking || screen.run.mode === 'execute' ? 'Workflow run' : 'Snakemake dry run';
  // A successful process can still have saved a result that needs attention, such as a degraded
  // transfer; the finished run then shows that result status instead of claiming success.
  const loadedResult = finished ? screen.result?.loaded : undefined;
  const resultStatus = succeeded && !checking && loadedResult?.kind === 'compatible' &&
    loadedResult.shell.status.variant !== 'success'
    ? loadedResult.shell.status
    : undefined;
  let outcome = `${label} failed.`;
  if (checking) {
    outcome = 'The workflow was not run.';
  } else if (resultStatus) {
    outcome = `${label} finished — ${resultStatus.explanation}`;
  } else if (succeeded) {
    outcome = `${label} succeeded.`;
  }
  let outcomeVariant: 'success' | 'warning' | 'error' = 'error';
  if (resultStatus) {
    outcomeVariant = resultStatus.variant;
  } else if (succeeded && !checking) {
    outcomeVariant = 'success';
  }
  return (
    <Page
      title={label}
      shortcuts={[finished && screen.run.mode === 'execute' && screen.result && 'Enter — View results']}
      // Leaving a running workflow would abort it, so Esc waits until it finishes.
      back={!finished ? false : screen.run.mode === 'dry-run' ? 'Start options' : labels.back ?? 'Back to workflow'}
    >
      {finished ? (
        <Alert variant={outcomeVariant}>{sanitizeTerminalText(outcome)}</Alert>
      ) : (
        <Text bold color="cyan">Running {sanitizeTerminalText(label.toLowerCase())}…</Text>
      )}
      <ElapsedTime startedAt={screen.startedAt} {...(finished ? {endedAt: screen.endedAt} : {})} />
      {screen.run.eventsPath ? <Box ref={stageProgressRef} flexDirection="column"><StageProgressList progress={progress} /></Box> : null}
      {screen.run.eventsPath ? (
        <IsolateProgressList isolates={isolateProgress} maximumRows={maximumIsolateRows} width={terminalColumns} />
      ) : null}
      <LiveLog
        title={
          effectiveScrollOffset > 0
            ? `Snakemake log — line ${String(Math.max(1, logLines.length - effectiveScrollOffset - visibleLogLines + 1))}–${String(logLines.length - effectiveScrollOffset)} of ${String(logLines.length)}`
            : 'Snakemake log'
        }
        lines={logLines}
        emptyMessage="Waiting for output…"
        visibleLines={visibleLogLines}
        scrollOffset={effectiveScrollOffset}
        footer={
          maximumScrollOffset > 0
            ? '↑/↓ — Scroll · PageUp/PageDown (or fn + ↑/↓) — Page · g — Oldest · G — Follow newest'
            : undefined
        }
      />
      {progress.failureMessage ? (
        <Text color="red">{sanitizeTerminalText(progress.failureMessage)}</Text>
      ) : null}
      {error ? <Text color="red">{sanitizeTerminalText(error)}</Text> : null}
      {finished && exitCode !== undefined && exitCode !== null && exitCode !== 0 ? (
        <Text color="red">Snakemake exited with code {String(exitCode)}.</Text>
      ) : null}
      {finished && screen.gate ? (
        <Text color={screen.gate.allowed ? 'green' : 'yellow'} wrap="wrap">
          {sanitizeTerminalText(screen.gate.text)}
        </Text>
      ) : null}
      {finished && screen.followUp ? (
        <Text color={screen.followUp.error ? 'yellow' : mutedColor} wrap="wrap">
          {sanitizeTerminalText(screen.followUp.text)}
        </Text>
      ) : null}
      {finished ? null : <Text color={mutedColor}>Do not close this terminal.</Text>}
    </Page>
  );
}
