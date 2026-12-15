import {validAssessments, type ReviewAssessments} from './review-assessments.js';
import {createHash} from 'node:crypto';
import {mkdir, readFile, readdir} from 'node:fs/promises';
import {userInfo} from 'node:os';
import {join} from 'node:path';
import {writeNewFile} from '../write-new-file.js';

/**
 * Review verdicts marked on Gene details. Every saved mark writes the next complete decision,
 * `decisions/review-<n>.yaml`; earlier ones stay as history and are never rewritten.
 */

export const verdicts = ['confirmed', 'rejected', 'needs_correction'] as const;
export type Verdict = typeof verdicts[number];
export const verdictLabels: Record<Verdict, string> = {
  confirmed: 'confirmed',
  rejected: 'rejected',
  needs_correction: 'needs correction',
};

export type GeneVerdict = {
  assessments: ReviewAssessments;
  verdict: Verdict;
  note: string;
  reviewer: string;
  markedAt: string;
  /** The checksum of `results/feature-transfer.tsv` the gene was marked on. */
  ratingSha256: string;
};
type ReviewDecision = {
  number: number;
  genes: ReadonlyMap<string, GeneVerdict>;
};
/** The latest decision and the checksum of the current rating table, to report earlier ratings. */
export type ReviewState = {
  latest?: ReviewDecision;
  ratingSha256: string;
};

const ratingPath = 'results/feature-transfer.tsv';
const rawGff3Path = 'results/annotation/lifton.raw.gff3';
const decisionName = /^review-([1-9]\d*)\.yaml$/;

async function sha256(path: string, signal?: AbortSignal): Promise<string> {
  return createHash('sha256').update(await readFile(path, {signal})).digest('hex');
}

function invalid(name: string, detail: string): never {
  throw new Error(`Invalid review decision ${name}: ${detail}`);
}

function parseDecision(name: string, number: number, source: string): ReviewDecision {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    invalid(name, 'not readable');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    invalid(name, 'expected an object');
  }
  const record = data as Record<string, unknown>;
  if (record.schema_version !== 1 || record.number !== number || !record.genes || typeof record.genes !== 'object') {
    invalid(name, 'unsupported schema');
  }
  const genes = new Map<string, GeneVerdict>();
  for (const [id, value] of Object.entries(record.genes as Record<string, unknown>)) {
    const gene = value as Record<string, unknown> | null;
    if (!gene || !verdicts.includes(gene.verdict as Verdict) || typeof gene.note !== 'string' || typeof gene.reviewer !== 'string' ||
        typeof gene.marked_at !== 'string' || typeof gene.rating_sha256 !== 'string') {
      invalid(name, `gene ${id} is incomplete`);
    }
    if (!validAssessments(gene.assessments)) {
      invalid(name, `gene ${id} has invalid assessments`);
    }
    genes.set(id, {
      assessments: gene.assessments,
      verdict: gene.verdict as Verdict,
      note: gene.note,
      reviewer: gene.reviewer,
      markedAt: gene.marked_at,
      ratingSha256: gene.rating_sha256,
    });
  }
  return {
    number,
    genes,
  };
}

async function latestDecision(runDirectory: string, signal?: AbortSignal): Promise<ReviewDecision | undefined> {
  let names: string[];
  try {
    names = await readdir(join(runDirectory, 'decisions'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  let latest = 0;
  for (const name of names) {
    const match = decisionName.exec(name);
    if (match) {
      latest = Math.max(latest, Number(match[1]));
    }
  }
  if (latest === 0) {
    return undefined;
  }
  const name = `review-${String(latest)}.yaml`;
  return parseDecision(name, latest, await readFile(join(runDirectory, 'decisions', name), {
    encoding: 'utf8',
    signal,
  }));
}

export async function readReviewState(runDirectory: string, signal?: AbortSignal): Promise<ReviewState> {
  const [latest, ratingSha256] = await Promise.all([latestDecision(runDirectory, signal), sha256(join(runDirectory, ratingPath), signal)]);
  return {
    latest,
    ratingSha256,
  };
}

export function noteRequired(verdict: Verdict | undefined): boolean {
  return verdict === 'confirmed' || verdict === 'rejected';
}

/** Why a mark cannot be saved; empty when it can. `listed` is whether the gene has review reasons. */
export function markProblems({verdict, note, listed, previous}: {
  verdict: Verdict | undefined;
  note: string;
  listed: boolean;
  previous?: GeneVerdict;
}): string[] {
  const problems: string[] = [];
  if (verdict && !listed && verdict !== previous?.verdict) {
    problems.push('This gene is no longer listed for review: keep or remove its verdict.');
  }
  if (noteRequired(verdict) && note.trim() === '') {
    problems.push('A note is required for this verdict.');
  }
  return problems;
}

function serialize(number: number, genes: ReadonlyMap<string, GeneVerdict>, checksums: {
  ratingSha256: string;
  rawGff3Sha256: string;
}): string {
  // JSON is a YAML subset readable by the workflow's standard-library-only scripts.
  return `${JSON.stringify({
    schema_version: 1,
    number,
    created_at: new Date().toISOString(),
    feature_transfer_sha256: checksums.ratingSha256,
    raw_gff3_sha256: checksums.rawGff3Sha256,
    genes: Object.fromEntries([...genes].map(([id, gene]) => [id, {
      verdict: gene.verdict,
      assessments: gene.assessments,
      note: gene.note,
      reviewer: gene.reviewer,
      marked_at: gene.markedAt,
      rating_sha256: gene.ratingSha256,
    }])),
  }, null, 2)}\n`;
}

/**
 * Saves one gene's mark as the next complete decision; `verdict` undefined removes the gene's verdict.
 * A decision is never overwritten: if another window took the number first, saving again builds on its decision.
 */
export async function saveGeneVerdict({runDirectory, referenceId, listed, verdict, note, assessments, reviewer = userInfo().username, now = new Date()}: {
  runDirectory: string;
  referenceId: string;
  listed: boolean;
  verdict: Verdict | undefined;
  note: string;
  assessments: ReviewAssessments;
  reviewer?: string;
  now?: Date;
}): Promise<void> {
  await mkdir(join(runDirectory, 'decisions'), {
    recursive: true,
    mode: 0o700,
  });
  const [{latest, ratingSha256}, rawGff3Sha256] = await Promise.all([readReviewState(runDirectory), sha256(join(runDirectory, rawGff3Path))]);
  const problems = markProblems({
    verdict,
    note,
    listed,
    previous: latest?.genes.get(referenceId),
  });
  if (!validAssessments(assessments)) {
    problems.push('Invalid review assessments.');
  }
  if (problems.length > 0) {
    throw new Error(problems.join(' '));
  }
  const genes = new Map(latest?.genes);
  if (verdict) {
    genes.set(referenceId, {
      verdict,
      assessments,
      note: note.trim(),
      reviewer,
      markedAt: now.toISOString(),
      ratingSha256,
    });
  } else {
    genes.delete(referenceId);
  }
  const number = (latest?.number ?? 0) + 1;
  try {
    await writeNewFile(join(runDirectory, 'decisions', `review-${String(number)}.yaml`), serialize(number, genes, {
      ratingSha256,
      rawGff3Sha256,
    }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('Another window saved a mark at the same time. Save again to add yours.', {cause: error});
    }
    throw error;
  }
}
