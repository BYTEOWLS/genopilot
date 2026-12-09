import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { recordedGenomeSummary, resolveGenomeCache } from '../../src/accessions/cache.js';
import { GenomeProviderRegistry } from '../../src/accessions/provider/provider.js';
import type { ProviderContext } from '../../src/accessions/provider/provider-model.js';
import { veupathdbProvider } from '../../src/accessions/provider/veupathdb/index.js';
import { annotationPolicy, normalizeAnnotation, preparationDescription, prepareAnnotation } from '../../src/accessions/provider/veupathdb/normalization.js';
import { veupathdbSites } from '../../src/accessions/provider/veupathdb/sites.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const signal = () => new AbortController().signal;
const row = (type: string, attrs: string) => `chr1\tsynthetic\t${type}\t1\t4\t.\t+\t.\t${attrs}`;
const raw = `##gff-version 3\n${row('protein_coding_gene', 'ID=g;ebi_biotype=protein_coding')}\n`;
const fasta = '>chr1\nACGT\n>mitochondrion\nAAAA\n';
const reference = {
  source: 'veupathdb',
  id: 'FungiDB-70_Synthetic',
  parameters: {
    site: 'FungiDB',
    release: 70,
    organism_abbreviation: 'Synthetic',
  },
};
const registry = new GenomeProviderRegistry([veupathdbProvider]);

async function temporary(t: {
  after: (fn: () => Promise<void>) => void;
}) {
  const root = await mkdtemp(join(tmpdir(), 'genopilot-normalization-'));
  t.after(() => rm(root, {
    recursive: true,
    force: true,
  }));
  return root;
}

function context(gff = raw, calls: string[] = [], missing = false): ProviderContext {
  return {
    signal: signal(),
    secrets: {
      'api-key': 'synthetic',
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/a/service')) {
        return Response.json({
          projectId: 'FungiDB',
          buildNumber: '71',
        });
      }
      if (url.includes('/reports/standard')) {
        return Response.json({
          records: [],
          meta: {
            totalCount: 0,
            responseCount: 0,
          },
        });
      }
      return new Response(init?.method === 'HEAD' ? null : url.endsWith('.gff') ? gff : fasta, {
        status: missing && url.endsWith('.gff') ? 404 : 200,
      });
    },
  };
}

test('all sites explicitly enable the approved policy; local dispatch supports disabled and alternate policies', async t => {
  for (const site of veupathdbSites) {
    assert.deepEqual(site.annotationPolicy, annotationPolicy);
  }
  const root = await temporary(t);
  await writeFile(join(root, 'annotation.gff'), raw);
  const disabled = await prepareAnnotation({
    directory: root,
    files: {
      gff3: 'annotation.gff',
    },
    requested: true,
    site: 'SyntheticDB',
    policy: null,
    signal: signal(),
  });
  assert.equal(disabled.status, 'disabled');
  assert.equal(disabled.evidence, undefined);
  assert.equal(await readFile(join(root, 'annotation.gff'), 'utf8'), raw);
  const alternate = await prepareAnnotation({
    directory: root,
    files: {
      gff3: 'annotation.gff',
    },
    requested: true,
    site: 'SyntheticDB',
    policy: {
      id: 'synthetic-biotype-only-v1',
      renameProteinCodingGene: false,
      addGeneBiotype: true,
    },
    signal: signal(),
  });
  assert.equal(alternate.evidence?.features_renamed, 0);
  assert.equal(alternate.evidence?.gene_biotypes_added, 1);
  assert.equal(alternate.policy, 'synthetic-biotype-only-v1');
  assert.match(await readFile(join(root, 'annotation.gff'), 'utf8'), /\tprotein_coding_gene\t/);
  assert.ok(preparationDescription(null));
});

test('normalizer preserves unrelated bytes, escapes, CRLF and final newline absence; all feature rows receive biotypes and repeat is idempotent', async t => {
  const root = await temporary(t);
  const input = [
    '##gff-version 3',
    '# protein_coding_gene ebi_biotype=untouched',
    '##sequence-region chr1 1 4',
    row('protein_coding_gene', 'ID=g;Note=protein_coding_gene;ebi_biotype=protein%5Fcoding'),
    ...['ncRNA_gene', 'pseudogene', 'mRNA', 'exon', 'CDS', 'five_prime_UTR', 'protein_coding_gene_extra'].map(type => row(type, `ID=${type};Parent=g;ebi_biotype=non%3Bcoding%2Ckind;`)),
    row('gene', 'ID=equal;ebi_biotype=protein%5Fcoding;gene_biotype=protein_coding'),
    row('gene', 'ID=missing;Note=ebi_biotype%3Dfake'),
    row('gene', '.'),
  ].join('\r\n');
  const expected = input.replace('\tprotein_coding_gene\t', '\tgene\t')
    .replace('ebi_biotype=protein%5Fcoding\r\n', 'ebi_biotype=protein%5Fcoding;gene_biotype=protein%5Fcoding\r\n')
    .replaceAll('ebi_biotype=non%3Bcoding%2Ckind;', 'ebi_biotype=non%3Bcoding%2Ckind;gene_biotype=non%3Bcoding%2Ckind');
  await writeFile(join(root, 'input.gff'), input);
  const result = await normalizeAnnotation(root, 'input.gff', 'FungiDB', annotationPolicy, signal());
  assert.equal(await readFile(join(root, 'input.gff'), 'utf8'), expected);
  assert.equal(await readFile(join(root, result.original.path), 'utf8'), input);
  assert.equal(result.original.sha256, digest(input));
  assert.equal(result.prepared_sha256, digest(expected));
  assert.equal(result.features_renamed, 1);
  assert.equal(result.gene_biotypes_added, 8);
  const repeat = join(root, 'repeat');
  await mkdir(repeat);
  await writeFile(join(repeat, 'input.gff'), expected);
  const again = await normalizeAnnotation(repeat, 'input.gff', 'FungiDB', annotationPolicy, signal());
  assert.equal(again.features_renamed, 0);
  assert.equal(again.gene_biotypes_added, 0);
  assert.equal(await readFile(join(repeat, 'input.gff'), 'utf8'), expected);
});

test('rows without biotype attributes pass unchecked, and a leading byte-order mark is preserved', async t => {
  const root = await temporary(t);
  const input = [
    '\uFEFF##gff-version 3',
    row('gene', 'ID=bare;Note'),
    row('gene', 'ID=empty;;Note=x'),
    row('protein_coding_gene', 'ID=g;ebi_biotype=protein_coding'),
    '',
  ].join('\n');
  await writeFile(join(root, 'input.gff'), input);
  const result = await normalizeAnnotation(root, 'input.gff', 'FungiDB', annotationPolicy, signal());
  const expected = input.replace('\tprotein_coding_gene\t', '\tgene\t')
    .replace('ebi_biotype=protein_coding\n', 'ebi_biotype=protein_coding;gene_biotype=protein_coding\n');
  assert.equal(await readFile(join(root, 'input.gff'), 'utf8'), expected);
  assert.equal(result.prepared_sha256, digest(expected));
  assert.equal(result.features_renamed, 1);
  assert.equal(result.gene_biotypes_added, 1);
});

test('streamed long rows and embedded FASTA retain bytes outside targeted fields; invalid UTF-8 and cancelled preparation refuse output', async t => {
  const root = await temporary(t);
  const input = `##gff-version 3\n${row('gene', `ID=long;Note=${'x'.repeat(150000)}é;ebi_biotype=a+b`)}\n##FASTA\n>protein_coding_gene\nACGT\n`;
  await writeFile(join(root, 'long.gff'), input);
  const prepared = await normalizeAnnotation(root, 'long.gff', 'FungiDB', annotationPolicy, signal());
  assert.equal(prepared.gene_biotypes_added, 1);
  assert.equal(await readFile(join(root, 'long.gff'), 'utf8'), input.replace('ebi_biotype=a+b\n', 'ebi_biotype=a+b;gene_biotype=a+b\n'));
  await writeFile(join(root, 'invalid.gff'), Buffer.from([0xff, 10]));
  await assert.rejects(normalizeAnnotation(root, 'invalid.gff', 'FungiDB', annotationPolicy, signal()), /UTF-8/);
  const controller = new AbortController();
  controller.abort(new Error('cancel-marker'));
  await writeFile(join(root, 'cancelled.gff'), raw);
  await assert.rejects(normalizeAnnotation(root, 'cancelled.gff', 'FungiDB', annotationPolicy, controller.signal), /cancel-marker/);
  assert.equal(await readFile(join(root, 'cancelled.gff'), 'utf8'), raw);
});

test('conflicting, malformed and ambiguous biotypes refuse preparation with feature or line diagnostics', async t => {
  const root = await temporary(t);
  const invalid = [
    'ID=conflict;ebi_biotype=coding;gene_biotype=other',
    'ebi_biotype=coding;ebi_biotype=coding',
    'ebi_biotype=coding;gene_biotype=coding;gene_biotype=coding',
    'ebi_biotype=', 'gene_biotype=', 'ebi_biotype',
    'ebi_biotype=bad%XX', 'gene_biotype=bad%FF',
    'ebi_biotype=one,two', 'ebi_biotype=one=two', 'ebi_biotype=one two', 'ebi_biotype=one&two',
    'ebi_biotype=%00', ' ebi_biotype=coding', '%65bi_biotype=coding',
    'ebi_biotype=protein;coding', 'ebi_biotype=coding;;Note=extra',
    'ebi_biotype=coding;=extra', 'ebi_biotype=coding;.;',
  ];
  for (const [index, attrs] of invalid.entries()) {
    const directory = join(root, String(index));
    await mkdir(directory);
    await writeFile(join(directory, 'input.gff'), `${row('gene', attrs)}\n`);
    await assert.rejects(normalizeAnnotation(directory, 'input.gff', 'FungiDB', annotationPolicy, signal()), error => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /line 1/);
      if (index === 0) {
        assert.match(error.message, /conflict/);
        assert.match(error.message, /coding/);
        assert.match(error.message, /other/);
      }
      return true;
    });
  }
});

test('whole and nuclear preparation count retained rows, share one raw source, and preserve per-artifact evidence on partial refresh/offline reuse', async t => {
  const root = await temporary(t);
  const source = `${raw}mitochondrion\tsynthetic\tprotein_coding_gene\t1\t4\t.\t+\t.\tID=mito;ebi_biotype=protein_coding\n`;
  const request = {
    reference,
    kinds: ['fasta', 'gff3'] as const,
    root,
    mode: 'refresh' as const,
  };
  for (const selectedReference of [reference, veupathdbProvider.downloadOptions![0]!.apply(reference, false)]) {
    const downloaded = await resolveGenomeCache({
      ...request,
      reference: selectedReference,
    }, context(source), registry);
    const record = JSON.parse(await readFile(join(dirname(downloaded.gff3!), 'genome.json'), 'utf8'));
    const preparation = record.facts.artifacts.gff3.annotation_preparation;
    const evidence = preparation.evidence;
    const nuclear = selectedReference.id.endsWith('__nuclear');
    assert.equal(evidence.features_renamed, nuclear ? 1 : 2);
    assert.equal(evidence.gene_biotypes_added, nuclear ? 1 : 2);
    assert.equal(evidence.original.sha256, digest(source));
    assert.equal(evidence.prepared_sha256, downloaded.gff3_sha256);
    assert.equal(await readFile(join(dirname(downloaded.gff3!), evidence.original.path), 'utf8'), source);
    assert.ok(!String(await readFile(downloaded.gff3!, 'utf8')).includes('\tprotein_coding_gene\t'));
    if (nuclear) {
      assert.equal(record.facts.artifacts.gff3.mitochondrial_filter.removed_features, 1);
      assert.equal(record.facts.artifacts.gff3.mitochondrial_filter.originals.gff3.sha256, digest(source));
    }
    await resolveGenomeCache({
      ...request,
      reference: selectedReference,
      kinds: ['fasta'],
    }, context(source), registry);
    const reused = await resolveGenomeCache({
      ...request,
      reference: selectedReference,
      mode: 'reuse',
    }, {
      signal: signal(),
      secrets: {},
      fetchImpl: async () => assert.fail('offline reuse cannot fetch'),
    }, registry);
    assert.equal(reused.downloaded, false);
    assert.ok((await recordedGenomeSummary(selectedReference, dirname(reused.gff3!), registry))?.includes('original/genomic.gff'));
    assert.equal(reused.gff3_sha256, downloaded.gff3_sha256);
    assert.deepEqual((reused.facts.artifacts as Record<string, unknown>).gff3, record.facts.artifacts.gff3);
    assert.equal((reused.facts.annotation_preparation as Record<string, unknown>).status, 'not-requested');
  }
});

test('annotation-only, FASTA-only, classification-only, and missing annotation respect artifact selection', async t => {
  const root = await temporary(t);
  for (const nuclear of [false, true]) {
    for (const kind of ['fasta', 'gff3'] as const) {
      const calls: string[] = [];
      const directory = join(root, `${nuclear}-${kind}`);
      const result = await resolveGenomeCache({
        reference: nuclear ? veupathdbProvider.downloadOptions![0]!.apply(reference, false) : reference,
        root: directory,
        kinds: [kind],
        mode: 'refresh',
      }, context(kind === 'fasta' ? raw.replace('ebi_biotype=protein_coding', 'ebi_biotype=protein_coding;gene_biotype=other') : raw, calls), registry);
      const files = await readdir(dirname(result[kind]!));
      assert.equal(files.includes(kind === 'gff3' ? 'genomic.fna' : 'genomic.gff'), false);
      if (kind === 'gff3') {
        assert.equal(result.fasta, undefined);
        assert.match(await readFile(result.gff3!, 'utf8'), /gene_biotype=protein_coding/);
      } else {
        assert.equal(result.gff3, undefined);
        assert.equal((result.facts.annotation_preparation as Record<string, unknown>).status, 'not-requested');
        assert.ok(!veupathdbProvider.downloadSummary!(result.facts)?.includes(annotationPolicy.id));
        if (!nuclear) {
          assert.equal(calls.some(url => url.endsWith('.gff')), false);
        }
      }
    }
  }
  const unavailable = await resolveGenomeCache({
    reference,
    root: join(root, 'missing'),
    kinds: ['fasta', 'gff3'],
    mode: 'refresh',
  }, context(raw, [], true), registry);
  assert.equal(unavailable.annotation, 'unavailable');
  assert.equal((unavailable.facts.annotation_preparation as Record<string, unknown>).status, 'unavailable');
});

test('conflict, transfer/write failure and cancellation preserve a verified copy; explicit retry publishes successfully', async t => {
  const root = await temporary(t);
  const request = {
    reference,
    root,
    kinds: ['gff3'] as const,
    mode: 'refresh' as const,
  };
  const before = await resolveGenomeCache(request, context(), registry);
  const recordPath = join(dirname(before.gff3!), 'genome.json');
  const oldRecord = await readFile(recordPath, 'utf8');
  const oldAnnotation = await readFile(before.gff3!, 'utf8');
  for (const failure of ['conflict', 'malformed', 'transfer', 'cancel', 'cancel-publication'] as const) {
    const ctx = context(failure === 'conflict'
      ? raw.replace('ebi_biotype=protein_coding', 'ebi_biotype=protein_coding;gene_biotype=other')
      : failure === 'malformed' ? raw.replace('ebi_biotype=protein_coding', 'ebi_biotype=protein;coding') : raw);
    const abort = new AbortController();
    if (failure === 'cancel' || failure === 'cancel-publication') {
      ctx.signal = abort.signal;
      ctx.onProgress = progress => {
        if ((failure === 'cancel' && progress.phase === 'downloading' && progress.bytes > 0) || (failure === 'cancel-publication' && progress.phase === 'publishing')) {
          abort.abort(new Error('cancel-marker'));
        }
      };
    }
    if (failure === 'transfer') {
      const fetchImpl = ctx.fetchImpl!;
      ctx.fetchImpl = async (input, init) => String(input).endsWith('.gff') ? new Response(new ReadableStream({
        start(controller) {
          controller.error(new Error('untrusted transfer body'));
        },
      })) : fetchImpl(input, init);
    }
    await assert.rejects(resolveGenomeCache(request, ctx, registry));
    assert.equal(await readFile(before.gff3!, 'utf8'), oldAnnotation);
    assert.equal(await readFile(recordPath, 'utf8'), oldRecord);
  }
  const retry = await resolveGenomeCache(request, context(), registry);
  assert.equal(retry.downloaded, true);
  assert.equal(retry.gff3_sha256, before.gff3_sha256);
  const blocked = await temporary(t);
  await mkdir(join(blocked, 'input.gff.normalization-input'));
  await writeFile(join(blocked, 'input.gff'), raw);
  await assert.rejects(normalizeAnnotation(blocked, 'input.gff', 'FungiDB', annotationPolicy, signal(), {
    path: 'original/input.gff',
    sha256: digest(raw),
  }));
  assert.equal(await readFile(join(blocked, 'input.gff'), 'utf8'), raw);
});

test('partial refresh projects retained mitochondrial facts separately from newly filtered artifacts', async t => {
  const root = await temporary(t);
  const source = `${raw}mitochondrion\tsynthetic\tgene\t1\t4\t.\t+\t.\tID=mito\n`;
  const request = {
    reference: veupathdbProvider.downloadOptions![0]!.apply(reference, false),
    root,
    kinds: ['fasta', 'gff3'] as const,
    mode: 'refresh' as const,
  };
  const initial = await resolveGenomeCache(request, context(source), registry);
  const initialFacts = initial.facts.artifacts as Record<string, Record<string, unknown>>;
  const initialAnnotation = await readFile(initial.gff3!, 'utf8');
  const annotationNotice = veupathdbProvider.downloadSummary!({
    annotation_preparation: initialFacts.gff3!.annotation_preparation,
  })!;
  const filteringNotice = veupathdbProvider.downloadSummary!({
    mitochondrial_filter: initialFacts.gff3!.mitochondrial_filter,
  })!;
  assert.ok(filteringNotice.includes('mitochondrion'));
  // A full refresh reports its current filtering only once, not again per artifact.
  assert.equal(veupathdbProvider.downloadSummary!(initial.facts)!.split(filteringNotice).length - 1, 1);
  const directory = dirname(initial.gff3!);
  await resolveGenomeCache({
    ...request,
    kinds: ['proteins'],
  }, context(), registry);
  const afterProteins = await recordedGenomeSummary(request.reference, directory, registry);
  assert.ok(afterProteins?.includes(annotationNotice));
  assert.ok(afterProteins?.includes(filteringNotice));
  assert.ok(afterProteins?.includes(veupathdbProvider.downloadSummary!(initialFacts.fasta!)!));
  const saved = JSON.parse(await readFile(join(directory, 'genome.json'), 'utf8'));
  assert.deepEqual(saved.facts.artifacts.gff3, initialFacts.gff3);
  assert.deepEqual(saved.facts.artifacts.fasta, initialFacts.fasta);

  const changedClassification = `${source}mito_other\tsynthetic\tgene\t1\t4\t.\t+\t.\tID=extra_mito\n`;
  const latest = await resolveGenomeCache({
    ...request,
    kinds: ['fasta'],
  }, context(changedClassification), registry);
  const latestNotice = veupathdbProvider.downloadSummary!({
    mitochondrial_filter: latest.facts.mitochondrial_filter,
  })!;
  assert.ok(latestNotice.includes('mito_other'));
  assert.ok(!filteringNotice.includes('mito_other'));
  const summary = await recordedGenomeSummary(request.reference, directory, registry);
  assert.ok(summary?.includes(latestNotice));
  assert.ok(summary?.includes(annotationNotice));
  assert.ok(summary?.includes(filteringNotice));
  assert.equal(await readFile(join(directory, 'genomic.gff'), 'utf8'), initialAnnotation);
});

test('provider projections expose planned rules, no-change/applied counts and independent mitochondrial notices', async t => {
  const metadata = veupathdbProvider.mapMetadata(null, reference);
  const planned = metadata.provider_attributes.find(attribute => attribute.id === 'annotation_preparation');
  assert.ok(planned);
  const root = await temporary(t);
  const result = await resolveGenomeCache({
    reference: veupathdbProvider.downloadOptions![0]!.apply(reference, false),
    root,
    kinds: ['fasta', 'gff3'],
    mode: 'refresh',
  }, context(raw), registry);
  const evidence = (result.facts.annotation_preparation as Record<string, unknown>).evidence as Record<string, unknown>;
  assert.equal(evidence.features_renamed, 1);
  assert.equal(evidence.gene_biotypes_added, 1);
  assert.ok(veupathdbProvider.downloadSummary!(result.facts)?.includes('original/genomic.gff'));
  assert.ok(veupathdbProvider.downloadSummary!(result.facts)?.includes('mitochondrion'));
  const paragraphs = veupathdbProvider.downloadSummary!(result.facts)!.split('\n\n');
  // Mitochondrial notice, annotation notice, then the annotation notice's one-line caveat.
  assert.equal(paragraphs.length, 3);
  assert.ok(paragraphs[0]!.includes('mitochondrion'));
  assert.ok(!paragraphs[0]!.includes(annotationPolicy.id));
  assert.ok(paragraphs[1]!.includes(annotationPolicy.id));
  assert.ok(paragraphs[1]!.includes('original/genomic.gff'));
  assert.ok(paragraphs.slice(0, 2).every(paragraph => paragraph.split('\n').length > 1));
  const prepared = await readFile(result.gff3!, 'utf8');
  const unchanged = await resolveGenomeCache({
    reference,
    root: join(root, 'unchanged'),
    kinds: ['gff3'],
    mode: 'refresh',
  }, context(prepared), registry);
  const noChanges = (unchanged.facts.annotation_preparation as Record<string, unknown>).evidence as Record<string, unknown>;
  assert.equal(noChanges.features_renamed, 0);
  assert.equal(noChanges.gene_biotypes_added, 0);
  assert.ok(veupathdbProvider.downloadSummary!(unchanged.facts));
  const savedRecord = await readFile(join(dirname(unchanged.gff3!), 'genome.json'), 'utf8');
  assert.equal(await recordedGenomeSummary(reference, dirname(unchanged.gff3!), registry), veupathdbProvider.downloadSummary!(unchanged.facts));
  assert.equal(await readFile(join(dirname(unchanged.gff3!), 'genome.json'), 'utf8'), savedRecord);
  await assert.rejects(recordedGenomeSummary({
    ...reference,
    id: 'FungiDB-70_Other',
    parameters: {
      ...reference.parameters,
      organism_abbreviation: 'Other',
    },
  }, dirname(unchanged.gff3!), registry));
});
