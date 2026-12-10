import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import type {AccessionEntry, CachedCopy} from '../../src/accessions/catalog.js';
import {accessionGenomeView} from '../../src/accessions/views.js';
import {FastaIndexes} from '../../src/browser/fasta-index.js';
import {prepareGenome} from '../../src/browser/genomes.js';

const application = {
  name: 'genopilot',
  version: '0.0.0',
};
const fasta = '>chr1\nACGT\n';
const original = '##gff-version 3\nchr1\tsrc\tprotein_coding_gene\t1\t4\t.\t+\t.\tID=g1\n';
const prepared = '##gff-version 3\nchr1\tsrc\tgene\t1\t4\t.\t+\t.\tID=g1\n';

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function copyDirectory(context: TestContext, files: Record<string, string>, originals?: Record<string, string>): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'genopilot-accession-view-')));
  context.after(() => rm(directory, {recursive: true, force: true}));
  await mkdir(join(directory, 'original'));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(directory, name), content);
  }
  await writeFile(join(directory, 'genome.json'), JSON.stringify({
    reference: {
      source: 'veupathdb',
      id: 'G1',
      parameters: {},
    },
    ...(originals ? {originals} : {}),
  }));
  return directory;
}

function entry(copies: CachedCopy[]): AccessionEntry {
  return {
    source: 'veupathdb',
    id: 'G1',
    parameters: {},
    metadata: null,
    cached_copies: copies,
  };
}

test('accession view shows the prepared and the untouched provider annotation', async context => {
  const directory = await copyDirectory(context, {
    'genomic.fna': fasta,
    'genomic.gff': prepared,
    'original/genomic.gff': original,
  }, {
    gff3: sha256(original),
  });
  const view = await accessionGenomeView(entry([{
    path: directory,
    verified_at: '2026-01-01T00:00:00.000Z',
    fasta_sha256: sha256(fasta),
    gff3_sha256: sha256(prepared),
  }]), application);
  assert.deepEqual(view.content.tracks.map(track => [track.id, track.file, track.shown]), [
    ['annotation', join(directory, 'genomic.gff'), true],
    ['original-annotation', join(directory, 'original', 'genomic.gff'), true],
  ]);
  assert.equal(view.provenance.sources.length, 3);
});

test('accession view takes annotation from another verified copy and skips an identical original', async context => {
  const genome = await copyDirectory(context, {
    'genomic.fna': fasta,
  });
  const annotation = await copyDirectory(context, {
    'genomic.gff': prepared,
  }, {
    gff3: sha256(prepared),
  });
  const view = await accessionGenomeView(entry([
    {
      path: genome,
      verified_at: '2026-01-01T00:00:00.000Z',
      fasta_sha256: sha256(fasta),
    },
    {
      path: annotation,
      verified_at: '2026-01-01T00:00:00.000Z',
      gff3_sha256: sha256(prepared),
    },
  ]), application);
  assert.deepEqual(view.content.tracks.map(track => track.file), [join(annotation, 'genomic.gff')]);
});

test('accession view refuses an original annotation that no longer matches its checksum', async context => {
  const directory = await copyDirectory(context, {
    'genomic.fna': fasta,
    'genomic.gff': prepared,
    'original/genomic.gff': `${original}# changed\n`,
  }, {
    gff3: sha256(original),
  });
  await assert.rejects(accessionGenomeView(entry([{
    path: directory,
    verified_at: '2026-01-01T00:00:00.000Z',
    fasta_sha256: sha256(fasta),
    gff3_sha256: sha256(prepared),
  }]), application), /recorded checksum/);
});

test('an untouched FASTA with excluded sequences is the reference, so both annotations load', async context => {
  const whole = '>chr1\nACGT\n>mito\nACGT\n';
  const untouched = `${original}mito\tsrc\tprotein_coding_gene\t1\t4\t.\t+\t.\tID=m1\n`;
  const directory = await copyDirectory(context, {
    'genomic.fna': fasta,
    'genomic.gff': prepared,
    'original/genomic.fna': whole,
    'original/genomic.gff': untouched,
  }, {
    fasta: sha256(whole),
    gff3: sha256(untouched),
  });
  const view = await accessionGenomeView(entry([{
    path: directory,
    verified_at: '2026-01-01T00:00:00.000Z',
    fasta_sha256: sha256(fasta),
    gff3_sha256: sha256(prepared),
  }]), application);
  assert.equal(view.content.reference.fasta, join(directory, 'original', 'genomic.fna'));
  const preparedView = await prepareGenome(view, new FastaIndexes(), new AbortController().signal);
  assert.deepEqual(preparedView.view.content.tracks.map(track => [track.id, track.shown, track.problem]), [
    ['annotation', true, undefined],
    ['original-annotation', true, undefined],
  ]);
  assert.deepEqual(preparedView.view.content.reference.sequences?.map(sequence => sequence.name), ['chr1', 'mito']);
});
