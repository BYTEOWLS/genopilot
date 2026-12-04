import {readFile} from 'node:fs/promises';

export type TransferExecutionHealth = {
  status: 'healthy' | 'degraded' | 'unknown';
  pipelineFailures: number | null;
  explanation: string;
};

function object(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function unknown(explanation: string): TransferExecutionHealth {
  return {
    status: 'unknown',
    pipelineFailures: null,
    explanation,
  };
}

/** Execution-health projection only; protein assessment remains producer-owned. */
export function liftOnExecutionHealth(value: unknown): TransferExecutionHealth {
  const manifest = object(value);
  if (manifest?.schema_version !== 2) {
    return unknown('LiftOn execution health is unavailable or uses an unsupported manifest schema.');
  }
  const run = object(manifest.run);
  const counts = object(manifest.counts);
  const failures = manifest.failures;
  if (!run || !counts || !Array.isArray(failures) || failures.some(failure => !object(failure))) {
    return unknown('LiftOn execution-health records are malformed.');
  }
  const status = run.status;
  if (status !== 'success' && status !== 'partial_success' && status !== 'failed') {
    return unknown('LiftOn execution status is unavailable or unsupported.');
  }
  const count = counts.pipeline_failures;
  if (!Number.isSafeInteger(count) || (count as number) < 0) {
    return unknown('LiftOn pipeline-failure count is unavailable or malformed.');
  }
  if (status === 'success' && ((count as number) > 0 || failures.length > 0)) {
    return {
      status: 'degraded',
      pipelineFailures: count as number,
      explanation: `LiftOn claims success but records ${String(count)} pipeline failures and ${String(failures.length)} failure records. Execution evidence is contradictory; do not treat this as a successful transfer.`,
    };
  }
  if (status === 'partial_success' && count === 0 && failures.length === 0) {
    return unknown('LiftOn partial execution has no recorded failures; success cannot be established.');
  }
  const degraded = status !== 'success' || (count as number) > 0 || failures.length > 0;
  return {
    status: degraded ? 'degraded' : 'healthy',
    pipelineFailures: count as number,
    explanation: degraded
      ? `LiftOn reported ${status} with ${String(count)} internal pipeline failures and ${String(failures.length)} failure records. Partial results are retained; do not treat this as a successful transfer.`
      : 'LiftOn reported success with no recorded pipeline failures.',
  };
}

export function parsePersistedExecutionHealth(value: unknown): TransferExecutionHealth {
  const source = object(value);
  if (!source || Object.keys(source).some(key => !['status', 'pipeline_failures', 'explanation'].includes(key)) ||
      !['healthy', 'degraded', 'unknown'].includes(String(source.status)) ||
      typeof source.explanation !== 'string' || source.explanation.length === 0 ||
      (source.status === 'unknown' ? source.pipeline_failures !== null :
        !Number.isSafeInteger(source.pipeline_failures) || (source.pipeline_failures as number) < 0) ||
      (source.status === 'healthy' && source.pipeline_failures !== 0)) {
    throw new Error('Invalid persisted LiftOn execution health.');
  }
  return {
    status: source.status as TransferExecutionHealth['status'],
    pipelineFailures: source.pipeline_failures as number | null,
    explanation: source.explanation,
  };
}

export async function readLiftOnExecutionHealth(path?: string): Promise<TransferExecutionHealth> {
  try {
    if (!path) {
      return unknown('LiftOn execution-health evidence is missing.');
    }
    return liftOnExecutionHealth(JSON.parse(await readFile(path, 'utf8')) as unknown);
  } catch {
    return unknown('LiftOn execution-health evidence is missing, unreadable, or malformed.');
  }
}
