import {createHash, randomBytes} from 'node:crypto';
import {mkdir, readFile, readdir} from 'node:fs/promises';
import {join, relative, resolve} from 'node:path';
import type {SnakemakeRun, SnakemakeRunMode} from '../execution.js';
import {writeNewFile} from '../write-new-file.js';
import {readGeneSequences, readSequenceInventory, type SequenceMode} from './sequences.js';
import {
  checkSequenceSupportDryRun,
  prepareSequenceSupportRun,
  readComparisonCompletion,
  sequenceSupportFingerprint,
  type ComparisonCompletion,
} from './sequence-support.js';

export type ModelComparisonRequest = ComparisonCompletion & {
  cacheKey: string;
  id: string;
  referenceId: string;
  optionIndex: number;
  mode: SequenceMode;
};

type Selection = {
  runDirectory: string;
  referenceId: string;
  optionIndex: number;
  mode: SequenceMode;
};
type Source = Selection & {
  cacheKey: string;
  genePath: string;
  geneSha256: string;
  supportSha256: string;
};

async function source(selection: Selection, signal?: AbortSignal): Promise<Source> {
  const {runDirectory, referenceId, optionIndex, mode} = selection;
  if (!Number.isSafeInteger(optionIndex) || optionIndex < 0 || !['genomic', 'cds', 'protein'].includes(mode)) {
    throw new Error('Choose a valid transcript/copy and sequence type.');
  }
  const inventory = await readSequenceInventory(runDirectory, signal);
  const path = inventory.genes.get(referenceId);
  if (inventory.status !== 'ready' || !path) {
    throw new Error('No extracted gene evidence is available.');
  }
  const gene = await readGeneSequences(path, signal);
  if (gene.referenceId !== referenceId || !gene.options[optionIndex]) {
    throw new Error('The transcript/copy is not present in the extracted evidence.');
  }
  const pair = gene.options[optionIndex]!.comparisons[mode];
  if (pair.reference.status !== 'ready' || pair.target.status !== 'ready') {
    throw new Error('Both selected sequences must be available before preparing a comparison.');
  }
  const geneSha256 = createHash('sha256').update(await readFile(path, {
    signal,
  })).digest('hex');
  const supportSha256 = await sequenceSupportFingerprint();
  signal?.throwIfAborted();
  const cacheKey = createHash('sha256').update(JSON.stringify([geneSha256, referenceId, optionIndex, mode, supportSha256])).digest('hex');
  return {
    ...selection,
    genePath: relative(resolve(runDirectory), resolve(path)).replaceAll('\\', '/'),
    geneSha256,
    supportSha256,
    cacheKey,
  };
}

async function saved(context: Source, signal?: AbortSignal): Promise<ModelComparisonRequest | undefined> {
  const root = join(context.runDirectory, 'decisions/sequence-comparisons', context.cacheKey);
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  const attempts: {
    request: ModelComparisonRequest;
    created: string;
  }[] = [];
  for (const name of names.filter(name => /^[a-f0-9]{32}\.yaml$/.test(name)).sort()) {
    signal?.throwIfAborted();
    const id = name.slice(0, -5);
    const request = {
      id,
      cacheKey: context.cacheKey,
      referenceId: context.referenceId,
      optionIndex: context.optionIndex,
      mode: context.mode,
    };
    let created = '';
    let completion: ComparisonCompletion;
    try {
      const decision = JSON.parse(await readFile(join(root, name), {
        encoding: 'utf8',
        signal,
      })) as Record<string, unknown>;
      if (decision.schema_version !== 1 || decision.kind !== 'model' ||
        decision.cache_key !== context.cacheKey || decision.request_id !== id ||
        decision.reference_id !== context.referenceId || decision.option_index !== context.optionIndex ||
        decision.mode !== context.mode || decision.gene_path !== context.genePath ||
        decision.gene_sha256 !== context.geneSha256 || decision.support_sha256 !== context.supportSha256 ||
        typeof decision.created_at !== 'string') {
        throw new Error('Saved comparison request does not match the selected source evidence.');
      }
      created = decision.created_at;
      completion = await readComparisonCompletion(
        context.runDirectory,
        `decisions/sequence-comparisons/${context.cacheKey}/${name}`,
        `results/sequence-comparisons/${context.cacheKey}/${id}/comparison.json`,
        'transferred-model',
        decision,
        signal,
      );
    } catch (error) {
      signal?.throwIfAborted();
      completion = {
        state: 'incomplete',
        issue: error instanceof Error ? error.message : String(error),
      };
    }
    attempts.push({
      request: {
        ...request,
        ...completion,
      },
      created,
    });
  }
  attempts.sort((a, b) => b.created.localeCompare(a.created) || b.request.id.localeCompare(a.request.id));
  return attempts.find(attempt => attempt.request.state === 'ready')?.request ?? attempts[0]?.request;
}

/** Reads saved evidence only; prepare-comparison.ts owns automatic preparation. */
export async function readModelComparison(selection: Selection, signal?: AbortSignal): Promise<ModelComparisonRequest | undefined> {
  return saved(await source(selection, signal), signal);
}

/** A matching completed/pending attempt is reused; incomplete evidence is never replaced. */
export async function saveModelComparison(selection: Selection): Promise<ModelComparisonRequest> {
  const context = await source(selection);
  const existing = await saved(context);
  if (existing && existing.state !== 'incomplete') {
    return existing;
  }
  const id = randomBytes(16).toString('hex');
  const directory = join(context.runDirectory, 'decisions/sequence-comparisons', context.cacheKey);
  await mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });
  await writeNewFile(join(directory, `${id}.yaml`), `${JSON.stringify({
    schema_version: 1,
    kind: 'model',
    cache_key: context.cacheKey,
    request_id: id,
    reference_id: context.referenceId,
    gene_path: context.genePath,
    gene_sha256: context.geneSha256,
    support_sha256: context.supportSha256,
    option_index: context.optionIndex,
    mode: context.mode,
    ...(existing ? {
      retry_of: existing.id,
    } : {}),
    created_at: new Date().toISOString(),
  }, null, 2)}\n`);
  return {
    cacheKey: context.cacheKey,
    id,
    state: 'pending',
    referenceId: context.referenceId,
    optionIndex: context.optionIndex,
    mode: context.mode,
  };
}

export function prepareModelComparisonRun(runDirectory: string, request: ModelComparisonRequest, mode: SnakemakeRunMode): SnakemakeRun {
  return prepareSequenceSupportRun(
    runDirectory,
    `decisions/sequence-comparisons/${request.cacheKey}/${request.id}.yaml`,
    `results/sequence-comparisons/${request.cacheKey}/${request.id}/comparison.json`,
    mode,
  );
}

export async function checkModelComparisonDryRun(run: SnakemakeRun): ReturnType<typeof checkSequenceSupportDryRun> {
  return checkSequenceSupportDryRun(run, 'compare_sequences');
}
