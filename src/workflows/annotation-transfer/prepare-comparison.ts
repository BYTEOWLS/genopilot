import {readFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {executeSnakemakeRun, type SnakemakeRunResult} from '../execution.js';
import {appendExecutionRecord, stageSeconds} from '../run-timing.js';
import {RunEventReader} from '../run-events.js';
import {
  checkModelComparisonDryRun,
  prepareModelComparisonRun,
  readModelComparison,
  saveModelComparison,
  type ModelComparisonRequest,
} from './model-comparisons.js';

/** Prepare one saved selection; Snakemake owns all execution and complete logs. */
export async function prepareComparison(
  selection: {
    runDirectory: string;
    referenceId: string;
    optionIndex: number;
    mode: ModelComparisonRequest['mode'];
  },
  signal: AbortSignal,
  execute = executeSnakemakeRun,
): Promise<ModelComparisonRequest> {
  signal.throwIfAborted();
  const request = await saveModelComparison(selection);
  signal.throwIfAborted();
  if (request.state === 'ready') {
    return request;
  }
  const preview = prepareModelComparisonRun(selection.runDirectory, request, 'dry-run');
  const checked = await execute(preview, undefined, signal);
  signal.throwIfAborted();
  if (checked.exitCode !== 0) {
    throw new Error('Comparison preparation failed. The complete Snakemake logs are retained with the request.');
  }
  const gate = await checkModelComparisonDryRun(preview);
  signal.throwIfAborted();
  if (!gate.allowed) {
    throw new Error(gate.reason);
  }
  const run = prepareModelComparisonRun(selection.runDirectory, request, 'execute');
  const startedAt = Date.now();
  let result: SnakemakeRunResult | undefined;
  let failure: unknown;
  try {
    result = await execute(run, undefined, signal);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (run.eventsPath) {
      const endedAt = Date.now();
      const peak = result?.peakMemoryBytes ?? (failure as SnakemakeRunResult | undefined)?.peakMemoryBytes;
      const events = await readFile(run.eventsPath, 'utf8').then(text => new RunEventReader().append(`${text}\n`)).catch(() => []);
      await appendExecutionRecord(dirname(run.eventsPath), {
        started_at: new Date(startedAt).toISOString(),
        finished_at: new Date(endedAt).toISOString(),
        duration_seconds: Math.round((endedAt - startedAt) / 1000),
        command: run.command,
        stages: stageSeconds(events, [{
          id: 'compare-sequences',
          rules: ['compare_sequences'],
        }], endedAt),
        ...(typeof result?.exitCode === 'number' ? {
          exit_code: result.exitCode,
        } : {}),
        ...(typeof peak === 'number' ? {
          peak_memory_bytes: peak,
        } : {}),
      }).catch(() => undefined);
    }
  }
  signal.throwIfAborted();
  if (result.exitCode !== 0) {
    throw new Error('Comparison failed. The complete Snakemake logs are retained with the request.');
  }
  const completed = await readModelComparison(selection, signal);
  if (completed?.state !== 'ready') {
    throw new Error(completed?.issue ?? 'Comparison finished without a verified result.');
  }
  return completed;
}
