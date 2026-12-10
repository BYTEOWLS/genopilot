import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { prepareAnnotation } from './normalization.js';
import { filterMitochondria } from './mitochondria.js';
import { artifactFiles, fileKinds, type ArtifactPaths, type FileKind } from '../artifacts.js';
import type { DownloadFacts } from '../download.js';
import type { AccessionReference } from '../reference.js';
import type { ProviderContext } from '../provider-model.js';
import {
  type VeupathdbGenomeDownloadParameters,
  parameters,
  validateReference,
} from './reference.js';
import { siteFor } from './sites.js';
import { lookupMetadata } from './discovery.js';
import { request } from './request.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const suffixes: Record<FileKind, string> = {
  fasta: '_Genome.fasta',
  gff3: '.gff',
  proteins: '_AnnotatedProteins.fasta',
  transcripts: '_AnnotatedTranscripts.fasta',
  cds: '_AnnotatedCDSs.fasta',
};
function fileUrl(params: VeupathdbGenomeDownloadParameters, kind: FileKind): string {
  const site = siteFor(params.site);
  const filename = `${site.id}-${params.release}_${params.organism_abbreviation}${suffixes[kind]}`;
  return `https://${site.host}/a/service/raw-files/release-${params.release}/${params.organism_abbreviation}/${kind === 'gff3' ? 'gff' : 'fasta'}/data/${filename}`;
}

/** The exclusion notice of one mitochondrial filter record, or undefined when nothing was filtered. */
function mitochondrialSummary(filter: unknown): string | undefined {
  if (
    !isRecord(filter) ||
    !isRecord(filter.originals) ||
    !Object.keys(filter.originals).length ||
    !Array.isArray(filter.excluded_sequences)
  ) {
    return undefined;
  }
  const sequences = filter.excluded_sequences
    .filter(isRecord)
    .filter(sequence => typeof sequence.id === 'string');
  if (!sequences.length) {
    return 'Mitochondrial exclusion\n• No explicitly labeled mitochondrial sequences found; unclassified sequences were retained.';
  }
  const names = sequences.slice(0, 3).map(sequence => {
    if (typeof sequence.bases === 'number') {
      return `${sequence.id} (${sequence.bases} bp)`;
    }
    return String(sequence.id);
  });
  let excluded = names.join(', ');
  if (sequences.length > 3) {
    excluded += `; ${sequences.length - 3} more in genome.json`;
  }
  const lines = ['Preparations', '', 'Mitochondrial exclusion', `• Excluded sequences: ${excluded}.`];
  if (filter.originals.gff3 && typeof filter.removed_features === 'number') {
    lines.push(`• Removed ${filter.removed_features} GFF3 features because they belong to the excluded mitochondrial sequences.`);
  }
  return lines.join('\n');
}

/** Exclusion notices of genomic files kept from an earlier request; the latest request's notice covers the rest. */
function retainedExclusionSummaries(facts: Record<string, unknown>): string[] {
  const artifacts = isRecord(facts.artifacts) ? facts.artifacts : {};
  let latestOriginals: Record<string, unknown> = {};
  if (isRecord(facts.mitochondrial_filter) && isRecord(facts.mitochondrial_filter.originals)) {
    latestOriginals = facts.mitochondrial_filter.originals;
  }
  const summaries: string[] = [];
  for (const kind of ['fasta', 'gff3'] as const) {
    const artifact = artifacts[kind];
    if (latestOriginals[kind] || !isRecord(artifact)) {
      continue;
    }
    const summary = mitochondrialSummary(artifact.mitochondrial_filter);
    if (summary) {
      summaries.push(`Retained ${kind} (recorded, not reapplied)\n${summary}`);
    }
  }
  return summaries;
}

/** The notice of one annotation preparation record. */
function preparationSummary(preparation: Record<string, unknown>): string {
  const evidence = preparation.evidence;
  if (preparation.status !== 'applied' || !isRecord(evidence)) {
    return [
      `Annotation compatibility preparation — ${preparation.site}`,
      `• Status: ${preparation.status}; policy: ${preparation.policy ?? 'no enabled policy'}.`,
      '• Per-artifact evidence, including retained files: genome.json.',
    ].join('\n');
  }
  const lines = [
    `Annotation compatibility preparation — ${evidence.site}`,
    `• Renamed ${evidence.features_renamed} exact protein_coding_gene features to gene.`,
    `• Added ${evidence.gene_biotypes_added} gene_biotype attributes from ebi_biotype.`,
  ];
  if (evidence.features_renamed === 0 && evidence.gene_biotypes_added === 0) {
    lines.push('• Applied; no changes needed.');
  }
  let original = 'see genome.json';
  if (isRecord(evidence.original)) {
    original = String(evidence.original.path);
  }
  lines.push(
    `• Untouched provider GFF3: ${original}.`,
    `• Policy: ${evidence.policy}.`,
    '• Source/final SHA-256 and full preparation evidence: genome.json.',
    '',
    'Compatibility preparation only; no gene-model repair.',
  );
  return lines.join('\n');
}

/**
 * The annotation notice. The copy's GFF3 may come from an earlier request than the latest one,
 * so describe the preparation recorded with that file, and say when it was not reapplied.
 */
function annotationSummary(facts: Record<string, unknown>): string | undefined {
  const latest = facts.annotation_preparation;
  let retained: unknown;
  if (isRecord(facts.artifacts) && isRecord(facts.artifacts.gff3)) {
    retained = facts.artifacts.gff3.annotation_preparation;
  }
  if (!isRecord(retained)) {
    // A request without annotation has nothing to report.
    if (!isRecord(latest) || latest.status === 'not-requested') {
      return undefined;
    }
    return preparationSummary(latest);
  }
  if (!isRecord(latest) || latest.status === retained.status) {
    return preparationSummary(retained);
  }
  const lines = ['Retained annotation (recorded, not reapplied)', preparationSummary(retained)];
  if (latest.status !== 'not-requested') {
    lines.unshift(`Latest request annotation preparation: ${latest.status}.`);
  }
  return lines.join('\n');
}

/**
 * The completion and saved-details notice, one paragraph per preparation step. Top-level facts
 * describe the latest request; `facts.artifacts` keeps each retained file's own evidence.
 */
export function downloadSummary(facts: Record<string, unknown>): string | undefined {
  const paragraphs: string[] = [];
  const latestExclusion = mitochondrialSummary(facts.mitochondrial_filter);
  if (latestExclusion) {
    paragraphs.push(latestExclusion);
  }
  paragraphs.push(...retainedExclusionSummaries(facts));
  const annotation = annotationSummary(facts);
  if (annotation) {
    paragraphs.push(annotation);
  }
  if (!paragraphs.length) {
    return undefined;
  }
  return paragraphs.join('\n\n');
}

export async function download(
  reference: AccessionReference,
  kinds: readonly FileKind[],
  staging: string,
  context: ProviderContext,
): Promise<DownloadFacts> {
  const params = parameters(validateReference(reference.id, reference.parameters).parameters);
  if (
    !kinds.length ||
    kinds.some(kind => !fileKinds.includes(kind)) ||
    new Set(kinds).size !== kinds.length
  ) {
    throw new Error('Invalid VEuPathDB artifact selection.');
  }
  const details = await lookupMetadata(reference, context);
  const files: ArtifactPaths = {};
  const urls: Partial<Record<FileKind, string>> = {};
  let bytes = 0;
  let annotation: 'available' | 'unavailable' | 'not-requested' = 'not-requested';
  // Classification uses the same genomic pair even for a single-artifact request.
  const downloadKinds =
    params.exclude_mitochondrial && kinds.some(kind => kind === 'fasta' || kind === 'gff3')
      ? [...new Set([...kinds, 'fasta' as const, 'gff3' as const])]
      : kinds;
  for (const kind of fileKinds.filter(kind => downloadKinds.includes(kind))) {
    context.onProgress?.({ phase: 'requesting' });
    const url = fileUrl(params, kind);
    const response = await request(url, context);
    if (response.status === 404 && kind === 'gff3') {
      await response.body?.cancel();
      const genome = await request(fileUrl(params, 'fasta'), context, 'HEAD');
      await genome.body?.cancel();
      if (genome.ok) {
        annotation = 'unavailable';
        continue;
      }
      throw new Error(
        'The pinned VEuPathDB release or organism files are unavailable; no current-release fallback was used.',
      );
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(
        response.status === 404
          ? `The pinned VEuPathDB ${kind} file is unavailable; check the release and organism.`
          : `VEuPathDB file request failed (HTTP ${response.status}). Retry the download.`,
      );
    }
    urls[kind] = url;
    let reported = bytes;
    context.onProgress?.({ phase: 'downloading', bytes });
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes - reported >= 1024 * 1024) {
          context.onProgress?.({ phase: 'downloading', bytes });
          reported = bytes;
        }
        callback(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>),
        counter,
        createWriteStream(join(staging, artifactFiles[kind]), { flags: 'wx', mode: 0o600 }),
        { signal: context.signal },
      );
    } catch {
      context.signal.throwIfAborted();
      throw new Error(
        'VEuPathDB transfer or local file writing failed. Retry; the previous verified copy is unchanged.',
      );
    }
    context.signal.throwIfAborted();
    context.onProgress?.({ phase: 'downloading', bytes });
    files[kind] = artifactFiles[kind];
    if (kind === 'gff3') {
      annotation = 'available';
    }
  }
  const derived = params.exclude_mitochondrial
    ? await filterMitochondria(staging, files, context.signal)
    : undefined;
  const filtering = derived
    ? {
        ...derived,
        classification_inputs: Object.fromEntries(
          Object.entries(derived.originals).map(([kind, original]) => [kind, original.sha256]),
        ),
      }
    : undefined;
  if (filtering) {
    for (const kind of ['fasta', 'gff3'] as const) {
      if (!kinds.includes(kind) && files[kind]) {
        await rm(join(staging, files[kind]!));
        await rm(join(staging, 'original', files[kind]!));
        delete files[kind];
        delete filtering.originals[kind];
      }
    }
  }
  const preparation = await prepareAnnotation({
    directory: staging,
    files,
    requested: kinds.includes('gff3'),
    site: params.site,
    policy: siteFor(params.site).annotationPolicy,
    signal: context.signal,
    raw: filtering?.originals.gff3,
  });

  // Each published file keeps its own evidence, so a later partial refresh can retain it.
  const originals: Partial<Record<FileKind, string>> = {};
  const artifacts: Record<string, Record<string, unknown>> = {};
  for (const [kind, original] of Object.entries(filtering?.originals ?? {})) {
    originals[kind as FileKind] = original.path;
    artifacts[kind] = {
      mitochondrial_filter: {
        ...filtering,
        originals: {
          [kind]: original,
        },
      },
    };
  }
  if (files.gff3) {
    artifacts.gff3 = {
      ...artifacts.gff3,
      annotation_preparation: preparation,
    };
  }
  if (preparation.evidence) {
    // The same path as the mitochondrial original when exclusion ran.
    originals.gff3 = preparation.evidence.original.path;
  }

  const facts: Record<string, unknown> = {
    source: 'veupathdb',
    ...params,
    api: 'wdk-raw-files',
    urls,
  };
  if (filtering) {
    facts.mitochondrial_filter = filtering;
  }
  facts.annotation_preparation = preparation;
  if (Object.keys(artifacts).length) {
    facts.artifacts = artifacts;
  }
  if (!kinds.includes('gff3')) {
    annotation = 'not-requested';
  }
  const result: DownloadFacts = {
    files,
    metadata: details,
    facts,
    annotation,
  };
  if (Object.keys(originals).length) {
    result.originals = originals;
  }
  return result;
}
