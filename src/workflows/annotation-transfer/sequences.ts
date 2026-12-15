import {createHash, randomBytes} from 'node:crypto';
import {mkdir, readFile, readdir} from 'node:fs/promises';
import {writeNewFile} from '../write-new-file.js';
import {dirname, isAbsolute, join, relative, resolve} from 'node:path';
import type {SnakemakeRun, SnakemakeRunMode} from '../execution.js';
import {checkSequenceSupportDryRun, prepareSequenceSupportRun, readComparisonCompletion, sequenceSupportFingerprint} from './sequence-support.js';

export type SequenceMode = 'genomic' | 'cds' | 'protein';
export type SequenceSide =
  | {
      status: 'unavailable';
      reason: string;
    }
  | {
      status: 'ready';
      sequence: string;
      start: number;
      step: number;
      seqid?: string;
      clipped?: boolean;
    };
export type SequenceComparison = {
  status: 'pending' | 'ready' | 'unavailable';
  reason?: string;
  reference: SequenceSide;
  target: SequenceSide;
  alignedReference: string;
  alignedTarget: string;
  markers: string;
  identity?: number;
  pairedFraction?: number;
  referenceLength?: number;
  targetLength?: number;
};
export type TranslationDiagnostic = {
  hasCds: boolean;
  startingPhase: string;
  annotatedCdsLength: number;
  exportedCdsLength: number;
  start: string;
  stop: string;
  internalStops: number;
  unsupportedTranslation: boolean;
};
export type SequenceOption = {
  referenceTranscript: string;
  targetTranscript: string;
  targetId: string;
  copyNumber: number;
  transcriptLengths: {
    reference: number | null;
    target: number | null;
  };
  diagnostics: {
    reference?: TranslationDiagnostic;
    target?: TranslationDiagnostic;
  };
  comparisons: Record<SequenceMode, SequenceComparison>;
};
export type SequenceContig = {
  id: string;
  length: number;
  aliases: string[];
};
export type SequenceInventory = {
  status: 'ready' | 'unavailable';
  reason?: string;
  targetContigs: SequenceContig[];
  genes: Map<string, string>;
};
export type GeneSequenceEvidence = {
  referenceId: string;
  referenceSpan: {
    seqid: string;
    start: number;
    end: number;
    strand: string;
  };
  options: SequenceOption[];
  contigSuggestions: {
    target: string;
    origin: string;
  }[];
};
export type SequenceInspection = {
  id: string;
  state: 'pending' | 'ready' | 'incomplete';
  issue?: string;
  retryOf?: string;
  referenceId: string;
  targetContig: string;
  origin: string;
  comparison?: SequenceComparison;
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid sequence evidence: expected an object.');
  }
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Invalid sequence evidence: expected text.');
  }
  return value;
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('Invalid sequence evidence: expected a finite number.');
  }
  return value;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error('Invalid sequence evidence: expected a list.');
  }
  return value;
}
function safePath(root: string, value: string): string {
  const path = resolve(root, value);
  const local = relative(resolve(root), path);
  if (isAbsolute(value) || local === '..' || local.startsWith('../') || local.startsWith('..\\') || isAbsolute(local)) {
    throw new Error('Sequence artifact path escapes its directory.');
  }
  return path;
}
async function readJson(path: string, signal?: AbortSignal): Promise<unknown> {
  return JSON.parse(await readFile(path, {
    encoding: 'utf8',
    signal,
  })) as unknown;
}
function side(value: unknown): SequenceSide {
  const data = object(value);
  if (data.status === 'unavailable') {
    return {
      status: 'unavailable',
      reason: string(data.reason),
    };
  }
  const sequence = string(data.sequence);
  const start = number(data.start);
  const step = number(data.step);
  if (data.status !== 'ready' || !/^[A-Za-z*]+$/.test(sequence) || !Number.isSafeInteger(start) || start < 1 || ![1, -1].includes(step)) {
    throw new Error('Invalid sequence content or coordinates.');
  }
  return {
    status: 'ready',
    sequence,
    start,
    step,
    ...(data.seqid === undefined ? {} : {
      seqid: string(data.seqid),
    }),
    clipped: data.clipped === true,
  };
}
export function parseSequenceComparison(value: unknown): SequenceComparison {
  const data = object(value);
  const reference = side(data.reference);
  const target = side(data.target);
  if (data.status === 'unavailable' || data.status === 'pending') {
    if (data.status === 'pending' && (reference.status !== 'ready' || target.status !== 'ready')) {
      throw new Error('Pending comparison requires both saved sequences.');
    }
    return {
      status: data.status,
      reason: string(data.reason),
      reference,
      target,
      alignedReference: '',
      alignedTarget: '',
      markers: '',
    };
  }
  const left = string(data.aligned_reference);
  const right = string(data.aligned_target);
  const markers = string(data.markers);
  const identity = number(data.identity);
  const pairedFraction = number(data.paired_fraction);
  if (data.status !== 'ready' || reference.status !== 'ready' || target.status !== 'ready' ||
    !/^[A-Za-z*\-]+$/.test(left) || !/^[A-Za-z*\-]+$/.test(right) || !/^[|:. ]+$/.test(markers) ||
    left.length !== right.length || left.length !== markers.length ||
    left.replaceAll('-', '') !== reference.sequence || right.replaceAll('-', '') !== target.sequence ||
    identity < 0 || identity > 1 || pairedFraction < 0 || pairedFraction > 1) {
    throw new Error('Invalid or inconsistent saved alignment.');
  }
  return {
    status: 'ready',
    reference,
    target,
    alignedReference: left,
    alignedTarget: right,
    markers,
    identity,
    pairedFraction,
    referenceLength: number(data.reference_length),
    targetLength: number(data.target_length),
  };
}
function diagnostic(value: unknown): TranslationDiagnostic | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const data = object(value);
  if (typeof data.has_cds !== 'boolean') {
    throw new Error('Invalid CDS-presence diagnostic.');
  }
  return {
    hasCds: data.has_cds,
    startingPhase: string(data.starting_phase),
    annotatedCdsLength: number(data.annotated_cds_length),
    exportedCdsLength: number(data.exported_cds_length),
    start: string(data.start),
    stop: string(data.stop),
    internalStops: number(data.internal_stops),
    unsupportedTranslation: data.unsupported_translation === true,
  };
}
export async function readSequenceInventory(runDirectory: string, signal?: AbortSignal): Promise<SequenceInventory> {
  const root = join(runDirectory, 'results/sequences');
  const data = object(await readJson(join(root, 'index.json'), signal));
  if (data.schema_version !== 1 || !['ready', 'unavailable'].includes(string(data.status))) {
    throw new Error('Unsupported sequence evidence contract.');
  }
  const genes = new Map<string, string>();
  for (const value of array(data.genes)) {
    const entry = object(value);
    const id = string(entry.reference_id);
    if (genes.has(id)) {
      throw new Error('Duplicate gene in sequence inventory.');
    }
    genes.set(id, safePath(root, string(entry.path)));
  }
  return {
    status: data.status as SequenceInventory['status'],
    ...(data.reason === undefined ? {} : {
      reason: string(data.reason),
    }),
    genes,
    targetContigs: data.target_contigs === undefined ? [] : array(data.target_contigs).map(value => {
      const item = object(value);
      return {
        id: string(item.id),
        length: number(item.length),
        aliases: array(item.aliases).map(string),
      };
    }),
  };
}
/** A gene's saved sequence evidence with the run's inventory and the gene's saved inspections. */
export type GeneEvidence = {
  inventory: SequenceInventory;
  gene: GeneSequenceEvidence;
  inspections: SequenceInspection[];
};

/** Reads a run's gene evidence for Gene details, reading the run's large sequence index only once. */
export function geneEvidenceReader(runDirectory: string) {
  let inventory: Promise<SequenceInventory> | undefined;
  return {
    async read(referenceId: string): Promise<GeneEvidence> {
      inventory ??= readSequenceInventory(runDirectory).catch(error => {
        // A failed read is tried again next time.
        inventory = undefined;
        throw error;
      });
      const index = await inventory;
      if (index.status !== 'ready') {
        throw new Error(index.reason ?? 'Sequence evidence is unavailable.');
      }
      const path = index.genes.get(referenceId);
      if (!path) {
        throw new Error('No sequence evidence was recorded for this gene.');
      }
      const [gene, inspections] = await Promise.all([readGeneSequences(path), readSequenceInspections(runDirectory, referenceId)]);
      if (gene.referenceId !== referenceId) {
        throw new Error('Sequence artifact belongs to a different reference gene.');
      }
      return {
        inventory: index,
        gene,
        inspections,
      };
    },
  };
}
export type GeneEvidenceReader = ReturnType<typeof geneEvidenceReader>;

export async function readGeneSequences(path: string, signal?: AbortSignal): Promise<GeneSequenceEvidence> {
  const data = object(await readJson(path, signal));
  return {
    referenceId: string(data.reference_id),
    referenceSpan: {
      seqid: string(object(data.reference_span).seqid),
      start: number(object(data.reference_span).start),
      end: number(object(data.reference_span).end),
      strand: string(object(data.reference_span).strand),
    },
    contigSuggestions: array(data.contig_suggestions).map(value => {
      const item = object(value);
      return {
        target: string(item.target),
        origin: string(item.origin),
      };
    }),
    options: array(data.options).map(value => {
      const item = object(value);
      const comparisons = object(item.comparisons);
      const diagnostics = object(item.diagnostics);
      return {
        referenceTranscript: string(item.reference_transcript),
        targetTranscript: string(item.target_transcript),
        targetId: string(item.target_id),
        copyNumber: number(item.copy_number),
        transcriptLengths: {
          reference: object(item.transcript_lengths).reference === null ? null : number(object(item.transcript_lengths).reference),
          target: object(item.transcript_lengths).target === null ? null : number(object(item.transcript_lengths).target),
        },
        diagnostics: {
          reference: diagnostic(diagnostics.reference),
          target: diagnostic(diagnostics.target),
        },
        comparisons: {
          genomic: parseSequenceComparison(comparisons.genomic),
          cds: parseSequenceComparison(comparisons.cds),
          protein: parseSequenceComparison(comparisons.protein),
        },
      };
    }),
  };
}

/**
 * The first and last position of a window's rows, in reading order: a reverse-strand gene reads
 * from its highest position down. A stop is a marker, not a residue; neither stops nor gaps consume
 * protein coordinates. Undefined when the window holds no position.
 */
export function windowRange(row: string, side: SequenceSide, offset: number, width: number, protein = false): {
  first: number;
  last: number;
} | undefined {
  if (side.status !== 'ready') {
    return undefined;
  }
  const consumes = (symbol: string): boolean => symbol !== '-' && (!protein || symbol !== '*');
  const before = [...row.slice(0, offset)].filter(consumes).length;
  const within = [...row.slice(offset, offset + width)].filter(consumes).length;
  if (within === 0) {
    return undefined;
  }
  const first = side.start + before * side.step;
  return {
    first,
    last: first + (within - 1) * side.step,
  };
}

export async function saveSequenceInspection({runDirectory, referenceId, targetContig, origin = 'user-selected', retryOf}: {
  runDirectory: string;
  referenceId: string;
  targetContig: string;
  origin?: string;
  retryOf?: string;
}): Promise<SequenceInspection> {
  const inventory = await readSequenceInventory(runDirectory);
  if (inventory.status !== 'ready' || !inventory.genes.has(referenceId) || !inventory.targetContigs.some(contig => contig.id === targetContig)) {
    throw new Error('Choose a gene and target contig present in this run’s sequence inventory.');
  }
  if (retryOf !== undefined) {
    if (!/^[a-f0-9]{32}$/.test(retryOf)) {
      throw new Error('Invalid original inspection identifier.');
    }
    const original = object(await readJson(join(runDirectory, 'decisions/sequence-inspections', `${retryOf}.yaml`)));
    if (original.schema_version !== 1 || original.reference_id !== referenceId || original.target_contig !== targetContig) {
      throw new Error('An inspection retry must retain its original gene and target contig.');
    }
  }
  const genePath = inventory.genes.get(referenceId)!;
  const geneSha256 = createHash('sha256').update(await readFile(genePath)).digest('hex');
  const supportSha256 = await sequenceSupportFingerprint();
  const id = randomBytes(16).toString('hex');
  const path = join(runDirectory, 'decisions/sequence-inspections', `${id}.yaml`);
  await mkdir(dirname(path), {
    recursive: true,
    mode: 0o700,
  });
  // JSON is a YAML subset readable by the workflow's standard-library-only script.
  await writeNewFile(path, `${JSON.stringify({
    schema_version: 1,
    kind: 'same-coordinate',
    request_id: id,
    reference_id: referenceId,
    gene_path: relative(resolve(runDirectory), resolve(genePath)).replaceAll('\\', '/'),
    gene_sha256: geneSha256,
    support_sha256: supportSha256,
    target_contig: targetContig,
    origin,
    ...(retryOf === undefined ? {} : {
      retry_of: retryOf,
    }),
    created_at: new Date().toISOString(),
  }, null, 2)}\n`);
  return {
    id,
    state: 'pending',
    referenceId,
    targetContig,
    origin,
    retryOf,
  };
}
export async function readSequenceInspections(runDirectory: string, referenceId: string, signal?: AbortSignal): Promise<SequenceInspection[]> {
  const directory = resolve(runDirectory);
  const root = join(directory, 'decisions/sequence-inspections');
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const inspections: SequenceInspection[] = [];
  for (const name of names.sort()) {
    signal?.throwIfAborted();
    if (!/^[a-f0-9]{32}\.yaml$/.test(name)) {
      continue;
    }
    const decision = object(await readJson(join(root, name), signal));
    if (decision.schema_version !== 1) {
      throw new Error('Unsupported sequence inspection decision.');
    }
    if (decision.reference_id !== referenceId) {
      continue;
    }
    const id = name.slice(0, -5);
    const completion = await readComparisonCompletion(
      directory,
      `decisions/sequence-inspections/${name}`,
      `results/sequence-inspections/${id}/comparison.json`,
      'same-coordinate-unverified',
      decision,
      signal,
    );
    if (completion.state === 'ready') {
      try {
        const source = safePath(directory, string(decision.gene_path));
        const sourceHash = createHash('sha256').update(await readFile(source, {
          signal,
        })).digest('hex');
        if (sourceHash !== decision.gene_sha256 || await sequenceSupportFingerprint() !== decision.support_sha256) {
          throw new Error('Source evidence or support settings changed; prepare a new linked inspection.');
        }
      } catch (error) {
        signal?.throwIfAborted();
        completion.state = 'incomplete';
        completion.issue = error instanceof Error ? error.message : String(error);
        completion.comparison = undefined;
      }
    }
    inspections.push({
      id,
      ...completion,
      referenceId,
      targetContig: string(decision.target_contig),
      origin: string(decision.origin),
      retryOf: decision.retry_of === undefined ? undefined : string(decision.retry_of),
    });
  }
  return inspections;
}
export function prepareInspectionRun(runDirectory: string, inspection: SequenceInspection, mode: SnakemakeRunMode): SnakemakeRun {
  return prepareSequenceSupportRun(
    runDirectory,
    `decisions/sequence-inspections/${inspection.id}.yaml`,
    `results/sequence-inspections/${inspection.id}/comparison.json`,
    mode,
  );
}
export async function checkInspectionDryRun(run: SnakemakeRun): Promise<{
  allowed: true;
} | {
  allowed: false;
  reason: string;
}> {
  return checkSequenceSupportDryRun(run, 'inspect_sequence');
}
