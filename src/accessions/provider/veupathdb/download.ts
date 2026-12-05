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

function mitochondrialSummary(facts: Record<string, unknown>): string | undefined {
  const filter = facts.mitochondrial_filter;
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
  const names =
    sequences
      .slice(0, 3)
      .map(
        sequence =>
          `${sequence.id}${typeof sequence.bases === 'number' ? ` (${sequence.bases} bp)` : ''}`,
      )
      .join(', ') + (sequences.length > 3 ? `; ${sequences.length - 3} more in genome.json` : '');
  return `Mitochondrial exclusion\n• Excluded sequences: ${names}.${filter.originals.gff3 && typeof filter.removed_features === 'number' ? `\n• Removed ${filter.removed_features} GFF3 features because they belong to the excluded mitochondrial sequences.` : ''}`;
}

export function downloadSummary(facts: Record<string, unknown>): string | undefined {
  const latest = facts.annotation_preparation;
  const artifacts = isRecord(facts.artifacts) ? facts.artifacts : undefined;
  const mitochondrial = [mitochondrialSummary(facts)];
  const latestFilter = isRecord(facts.mitochondrial_filter) ? facts.mitochondrial_filter : undefined;
  const latestOriginals = latestFilter && isRecord(latestFilter.originals) ? latestFilter.originals : {};
  for (const kind of ['fasta', 'gff3'] as const) {
    const artifact = artifacts?.[kind];
    if (!latestOriginals[kind] && isRecord(artifact)) {
      const summary = mitochondrialSummary(artifact);
      if (summary) {
        mitochondrial.push(`Retained ${kind} (recorded, not reapplied)\n${summary}`);
      }
    }
  }
  const annotation = artifacts && isRecord(artifacts.gff3) ? artifacts.gff3 : undefined;
  const saved = annotation?.annotation_preparation;
  const preparation = isRecord(saved) ? saved : latest;
  const retained = isRecord(saved) && isRecord(latest) && latest.status !== saved.status
    ? `Latest request annotation preparation: ${latest.status}.\nRetained annotation (recorded, not reapplied)\n`
    : '';
  const normalization = isRecord(preparation)
    ? preparation.status === 'applied' && isRecord(preparation.evidence)
      ? [
          `Annotation compatibility preparation — ${preparation.evidence.site}`,
          `• Renamed ${preparation.evidence.features_renamed} exact protein_coding_gene features to gene.`,
          `• Added ${preparation.evidence.gene_biotypes_added} gene_biotype attributes from ebi_biotype.`,
          ...(preparation.evidence.features_renamed === 0 && preparation.evidence.gene_biotypes_added === 0
            ? ['• Applied; no changes needed.'] : []),
          `• Untouched provider GFF3: ${isRecord(preparation.evidence.original) ? preparation.evidence.original.path : 'see genome.json'}.`,
          `• Policy: ${preparation.evidence.policy}.`,
          '• Source/final SHA-256 and full preparation evidence: genome.json.',
          'Compatibility preparation only; no gene-model repair.',
        ].join('\n')
      : `Annotation compatibility preparation — ${preparation.site}\n• Status: ${preparation.status}; policy: ${preparation.policy ?? 'no enabled policy'}.\n• Per-artifact evidence, including retained files: genome.json.`
    : undefined;
  return [...mitochondrial, normalization ? `${retained}${normalization}` : undefined].filter(Boolean).join('\n\n') || undefined;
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
  const policy = siteFor(params.site).annotationPolicy;
  const preparation = await prepareAnnotation(
    staging, files, params.site, policy, context.signal, filtering?.originals.gff3,
  );
  if (!files.gff3) {
    preparation.status = kinds.includes('gff3') ? 'unavailable' : 'not-requested';
  }
  const evidence = preparation.evidence;
  const originals = {
    ...Object.fromEntries(Object.entries(filtering?.originals ?? {}).map(([kind, original]) => [kind, original.path])),
    ...(evidence ? {
      gff3: evidence.original.path,
    } : {}),
  };
  const artifacts: Record<string, unknown> = Object.fromEntries(
    Object.entries(filtering?.originals ?? {}).map(([kind, original]) => [
      kind,
      {
        mitochondrial_filter: {
          ...filtering,
          originals: {
            [kind]: original,
          },
        },
      },
    ]),
  );
  if (files.gff3) {
    artifacts.gff3 = {
      ...(isRecord(artifacts.gff3) ? artifacts.gff3 : {}),
      annotation_preparation: preparation,
    };
  }
  if (!kinds.includes('gff3')) {
    annotation = 'not-requested';
  }
  return {
    files,
    ...(Object.keys(originals).length ? {
      originals,
    } : {}),
    metadata: details,
    facts: {
      source: 'veupathdb',
      ...params,
      api: 'wdk-raw-files',
      urls,
      ...(filtering ? {
        mitochondrial_filter: filtering,
      } : {}),
      annotation_preparation: preparation,
      ...(Object.keys(artifacts).length ? {
        artifacts,
      } : {}),
    },
    annotation,
  };
}
