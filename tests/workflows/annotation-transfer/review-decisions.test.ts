import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import {emptyAssessments} from '../../../src/workflows/annotation-transfer/review-assessments.js';
import {markProblems, readReviewState, saveGeneVerdict, verdicts} from '../../../src/workflows/annotation-transfer/review-decisions.js';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

async function run(context: TestContext): Promise<string> {
  const tempDir = await mkdtemp(join(tmpdir(), 'genopilot-review-'));
  context.after(() => rm(tempDir, {
    recursive: true,
    force: true,
  }));
  await mkdir(join(tempDir, 'results/annotation'), {
    recursive: true,
  });
  await writeFile(join(tempDir, 'results/feature-transfer.tsv'), 'rating-1\n');
  await writeFile(join(tempDir, 'results/annotation/lifton.raw.gff3'), 'gff3-marker\n');
  return tempDir;
}

async function decision(tempDir: string, number: number): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(tempDir, 'decisions', `review-${String(number)}.yaml`), 'utf8')) as Record<string, unknown>;
}

test('assessments survive later marks and invalid selections block the decision', async context => {
  const runDirectory = await run(context);
  const mark = {
    runDirectory,
    referenceId: 'gene-a',
    listed: true,
    verdict: 'confirmed',
    note: 'first',
  } as const;
  const assessments = {
    genomic: ['SNV', 'deletion'],
    molecular: ['missense', 'frameshift'],
    functional: 'uncertain',
  } as const;
  await saveGeneVerdict({
    ...mark,
    assessments,
  });
  await saveGeneVerdict({
    ...mark,
    referenceId: 'gene-b',
    assessments: emptyAssessments,
  });
  const state = await readReviewState(runDirectory);
  assert.deepEqual(state.latest?.genes.get('gene-a')?.assessments, assessments);
  assert.deepEqual(state.latest?.genes.get('gene-b')?.assessments, emptyAssessments);
  const snapshot = await decision(runDirectory, 2);
  const genes = snapshot.genes as Record<string, Record<string, unknown>>;
  for (const invalid of [undefined, ['SNV', 'SNV'], ['unknown'], null]) {
    if (invalid === undefined) {
      delete genes['gene-a']!.assessments;
    } else {
      genes['gene-a']!.assessments = {
        ...assessments,
        genomic: invalid,
      };
    }
    await writeFile(join(runDirectory, 'decisions/review-2.yaml'), JSON.stringify(snapshot));
    await assert.rejects(readReviewState(runDirectory), /invalid assessments/);
  }
});

test('every verdict saves the next complete decision with the checksums it was made on', async context => {
  const tempDir = await run(context);
  assert.equal((await readReviewState(tempDir)).latest, undefined);
  for (const [index, verdict] of verdicts.entries()) {
    await saveGeneVerdict({
      runDirectory: tempDir,
      assessments: emptyAssessments,
      referenceId: `gene-${verdict}`,
      listed: true,
      verdict,
      note: ` note ${verdict} `,
      reviewer: 'reviewer-marker',
      now: new Date('2026-12-15T10:00:00Z'),
    });
    assert.equal((await readReviewState(tempDir)).latest?.number, index + 1);
  }
  const latest = await decision(tempDir, 3);
  assert.equal(latest.schema_version, 1);
  assert.equal(latest.feature_transfer_sha256, sha256('rating-1\n'));
  assert.equal(latest.raw_gff3_sha256, sha256('gff3-marker\n'));
  // Each decision is complete: the latest holds every gene marked so far.
  assert.deepEqual(Object.keys(latest.genes as object).sort(), verdicts.map(verdict => `gene-${verdict}`).sort());
  const state = await readReviewState(tempDir);
  assert.equal(state.latest?.number, 3);
  assert.deepEqual(state.latest?.genes.get('gene-confirmed'), {
    assessments: emptyAssessments,
    verdict: 'confirmed',
    note: 'note confirmed',
    reviewer: 'reviewer-marker',
    markedAt: '2026-12-15T10:00:00.000Z',
    ratingSha256: sha256('rating-1\n'),
  });
  // Earlier decisions stay unchanged as history.
  assert.deepEqual(Object.keys((await decision(tempDir, 1)).genes as object), ['gene-confirmed']);
});

test('a required note, a gene no longer listed, and removal are validated before saving', async context => {
  const tempDir = await run(context);
  assert.equal(markProblems({
    verdict: 'confirmed',
    note: ' ',
    listed: true,
  }).length, 1);
  assert.equal(markProblems({
    verdict: 'rejected',
    note: '',
    listed: true,
  }).length, 1);
  assert.deepEqual(markProblems({
    verdict: 'needs_correction',
    note: '',
    listed: true,
  }), []);
  await assert.rejects(saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'gene',
    listed: true,
    verdict: 'confirmed',
    note: '',
  }));
  await assert.rejects(saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'unlisted',
    listed: false,
    verdict: 'needs_correction',
    note: '',
  }));
  assert.equal((await readReviewState(tempDir)).latest, undefined);

  await saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'gene',
    listed: true,
    verdict: 'rejected',
    note: 'misplaced',
  });
  // The gene is no longer listed: it keeps its verdict, can lose it, but takes no other one.
  await saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'gene',
    listed: false,
    verdict: 'rejected',
    note: 'still misplaced',
  });
  await assert.rejects(saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'gene',
    listed: false,
    verdict: 'confirmed',
    note: 'real',
  }));
  await saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'gene',
    listed: false,
    verdict: undefined,
    note: '',
  });
  const state = await readReviewState(tempDir);
  assert.equal(state.latest?.number, 3);
  assert.equal(state.latest?.genes.size, 0);
  assert.equal(Object.keys((await decision(tempDir, 2)).genes as object).length, 1);
});

test('a verdict made on an earlier rating keeps that rating, so it can be reported', async context => {
  const tempDir = await run(context);
  await saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'gene',
    listed: true,
    verdict: 'needs_correction',
    note: '',
  });
  await writeFile(join(tempDir, 'results/feature-transfer.tsv'), 'rating-2\n');
  const state = await readReviewState(tempDir);
  assert.equal(state.ratingSha256, sha256('rating-2\n'));
  assert.equal(state.latest?.genes.get('gene')?.ratingSha256, sha256('rating-1\n'));
  // A newly listed gene has no verdict.
  assert.equal(state.latest?.genes.get('new-gene'), undefined);
});

test('a decision number taken by another window is never overwritten, and saving again adds the mark', async context => {
  const tempDir = await run(context);
  const save = (referenceId: string) => saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId,
    listed: true,
    verdict: 'needs_correction',
    note: '',
  });
  // Two windows save at once: both read no decision and write review-1; one finds it taken.
  const results = await Promise.allSettled([save('first'), save('second')]);
  assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  const lost = results[0]!.status === 'rejected' ? 'first' : 'second';
  await save(lost);
  const names = (await readdir(join(tempDir, 'decisions'))).filter(name => name.endsWith('.yaml')).sort();
  assert.deepEqual(names, ['review-1.yaml', 'review-2.yaml']);
  assert.deepEqual([...(await readReviewState(tempDir)).latest!.genes.keys()].sort(), ['first', 'second']);
});

test('a failed save keeps every earlier decision unchanged', async context => {
  const tempDir = await run(context);
  await saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'gene',
    listed: true,
    verdict: 'needs_correction',
    note: '',
  });
  const before = await readFile(join(tempDir, 'decisions/review-1.yaml'), 'utf8');
  await rm(join(tempDir, 'results/annotation/lifton.raw.gff3'));
  await assert.rejects(saveGeneVerdict({
    runDirectory: tempDir,
    assessments: emptyAssessments,
    referenceId: 'other',
    listed: true,
    verdict: 'needs_correction',
    note: '',
  }));
  assert.equal(await readFile(join(tempDir, 'decisions/review-1.yaml'), 'utf8'), before);
  assert.deepEqual(await readdir(join(tempDir, 'decisions')), ['review-1.yaml']);
});
