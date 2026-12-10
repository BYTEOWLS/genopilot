import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { accessionDisplayName, recordedCacheState, type AccessionEntry } from './catalog.js';
import { artifactFiles } from './provider/artifacts.js';
import { verifyFileChecksum as verify } from '../browser/verified-file.js';
import { viewTitle, type GenomeTrack, type GenomeView, type ViewProvenance } from '../browser/contract.js';

/** Digests of the untouched provider files a copy's `genome.json` records under `original/`. */
async function recordedOriginals(directory: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const record = JSON.parse(await readFile(join(directory, 'genome.json'), { encoding: 'utf8', signal })) as {
    originals?: Record<string, unknown>;
  };
  return record.originals ?? {};
}

/** The untouched digest of one artifact, when it differs from the published file. */
function changedOriginal(originals: Record<string, unknown>, kind: 'fasta' | 'gff3', published: string): string | undefined {
  const digest = originals[kind];
  if (typeof digest !== 'string' || digest === published) {
    return undefined;
  }
  return digest;
}

/**
 * Open every recorded, verified artifact IGV can draw: the genomic FASTA, its annotation, and the
 * untouched provider annotation kept under `original/`. Mitochondrial exclusion only drops whole records,
 * so the untouched FASTA, when kept, is the reference: both annotations fit it.
 * Browsing never downloads, converts, or writes them.
 */
export async function accessionGenomeView(
  entry: AccessionEntry,
  application: { name: string; version: string },
  signal?: AbortSignal,
): Promise<GenomeView> {
  signal?.throwIfAborted();
  if (recordedCacheState(entry) !== 'cached') {
    throw new Error('A verified, non-conflicting cached copy is required to view this accession.');
  }
  const copy = entry.cached_copies.find(copy => copy.fasta_sha256);
  if (!copy?.fasta_sha256) {
    throw new Error('A verified genome FASTA is required to view this entry.');
  }
  const originalFasta = changedOriginal(await recordedOriginals(copy.path, signal), 'fasta', copy.fasta_sha256);
  const fasta = originalFasta ? join(copy.path, 'original', artifactFiles.fasta) : join(copy.path, artifactFiles.fasta);
  const fastaDigest = originalFasta ?? copy.fasta_sha256;
  const referenceSnapshot = await verify(fasta, fastaDigest, signal);
  const sources: ViewProvenance['sources'] = [
    {
      label: originalFasta ? 'Verified untouched provider reference, including excluded sequences' : 'Verified imported reference',
      path: fasta,
      sha256: fastaDigest,
    },
  ];
  const tracks: GenomeTrack[] = [];
  // Copies never disagree on a digest, so the annotation may come from any copy that holds one.
  const annotated = [copy, ...entry.cached_copies].find(candidate => candidate.gff3_sha256);
  let original: string | undefined;
  if (annotated?.gff3_sha256) {
    original = changedOriginal(await recordedOriginals(annotated.path, signal), 'gff3', annotated.gff3_sha256);
    const annotation = join(annotated.path, artifactFiles.gff3);
    const track: GenomeTrack = {
      id: 'annotation',
      name: 'Annotation',
      kind: 'annotation',
      format: 'gff3',
      file: annotation,
      snapshot: await verify(annotation, annotated.gff3_sha256, signal),
      shown: true,
    };
    if (original) {
      track.name = 'Prepared annotation (used by workflows)';
      track.description = 'The GFF3 that workflows use, after the preparation (e.g. mitochondrial DNA removal or feature renaming) listed in the accession details.';
    }
    tracks.push(track);
    sources.push({ label: 'Verified imported annotation', path: annotation, sha256: annotated.gff3_sha256 });
    if (original) {
      const file = join(annotated.path, 'original', artifactFiles.gff3);
      tracks.push({
        id: 'original-annotation',
        name: 'Untouched provider annotation',
        description: 'The GFF3 exactly as the provider supplied it, kept under original/ for comparison.',
        kind: 'annotation',
        format: 'gff3',
        file,
        snapshot: await verify(file, original, signal),
        shown: true,
      });
      sources.push({ label: 'Verified untouched provider annotation', path: file, sha256: original });
    }
  }
  signal?.throwIfAborted();
  return {
    id: createHash('sha256')
      .update(JSON.stringify([entry.source, entry.id, copy.path, annotated?.path, fastaDigest, annotated?.gff3_sha256, original]))
      .digest('hex'),
    title: viewTitle('Accession catalog', `${accessionDisplayName(entry)} · ${entry.id}`),
    provenance: {
      application,
      sources,
    },
    content: {
      kind: 'genome',
      reference: { name: originalFasta ? `${entry.id} (untouched provider FASTA)` : entry.id, fasta, snapshot: referenceSnapshot },
      tracks,
    },
  };
}
