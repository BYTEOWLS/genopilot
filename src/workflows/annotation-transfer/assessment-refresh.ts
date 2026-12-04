import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {packagedPath} from '../../package-root.js';
import type {ToolingPaths} from '../../tooling/paths.js';
import {prepareSnakemakeRun, type SnakemakeRun, type SnakemakeRunMode} from '../execution.js';
import {RunEventReader} from '../run-events.js';
import {ANNOTATION_TRANSFER_WORKFLOW_ID, ANNOTATION_TRANSFER_WORKFLOW_VERSION, parseAnnotationTransferConfiguration} from './configuration.js';
import type {WorkflowManifest} from '../manifest.js';

export function supportsAssessmentRefresh(manifest: WorkflowManifest): boolean {
  return manifest.id === ANNOTATION_TRANSFER_WORKFLOW_ID && manifest.workflow_version === ANNOTATION_TRANSFER_WORKFLOW_VERSION;
}

/** Validate the saved configuration in the application before offering execution. */
export async function readAssessmentRefreshCpus(runDirectory: string): Promise<number> {
  const configuration = parseAnnotationTransferConfiguration(await readFile(join(runDirectory, 'config.yaml'), 'utf8'));
  return configuration.resources.effective_cpus;
}

export const assessmentRefreshRules = [
  'assessment_refresh',
  'begin_assessment_refresh',
  'summarize_annotation_transfer',
  'record_annotation_transfer_provenance',
  'write_citation',
  'finish_assessment_refresh',
] as const;

export function prepareAssessmentRefresh({runDirectory, mode, cores, paths}: {
  runDirectory: string;
  mode: SnakemakeRunMode;
  cores: number;
  paths?: ToolingPaths;
}): SnakemakeRun {
  return prepareSnakemakeRun({
    mode,
    runDirectory,
    configurationPath: join(runDirectory, 'config.yaml'),
    snakefilePath: packagedPath('workflows/annotation-transfer/assessment.smk'),
    cores,
    targets: ['provenance/assessment-refresh.json'],
    forceRules: ['begin_assessment_refresh', 'summarize_annotation_transfer'],
    logDirectory: 'logs/assessment-refresh',
    recordDryRunEvents: true,
    rerunIncomplete: true,
    keepIncomplete: true,
    ...(paths ? {
      paths,
    } : {}),
  });
}

/** A successful preview must contain the complete refresh and no upstream work. */
export async function checkAssessmentRefreshDryRun(run: Pick<SnakemakeRun, 'dryRunEventsPath'>): Promise<{
  allowed: true;
} | {
  allowed: false;
  reason: string;
}> {
  let content: string | undefined;
  try {
    content = run.dryRunEventsPath ? await readFile(run.dryRunEventsPath, 'utf8') : undefined;
  } catch {
    // No reliable plan means no permission to execute.
  }
  const plan = content ? new RunEventReader().append(`${content}\n`).filter(event => event.type === 'run-info').at(-1) : undefined;
  const allowed = new Set<string>(assessmentRefreshRules);
  if (!plan || plan.jobs.summarize_annotation_transfer !== 1 || plan.jobs.begin_assessment_refresh !== 1 ||
      plan.jobs.finish_assessment_refresh !== 1 || Object.entries(plan.jobs).some(([rule, count]) => !allowed.has(rule) && count > 0)) {
    return {
      allowed: false,
      reason: 'Only assessment, provenance, and citation may refresh. Retained input, transfer, validation, and extraction evidence must already exist.',
    };
  }
  return {
    allowed: true,
  };
}
