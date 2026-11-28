import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { ncbiDatasetsApiBaseUrl, parseAssemblyReport } from './metadata-fetch.js';
import { validateReference } from './reference.js';
import { extractZipMember, zipMembers, type NcbiPackageZipMember } from './zip.js';
import type { DownloadFacts } from '../download.js';
import type { FileKind } from '../artifacts.js';
import type { AccessionReference } from '../reference.js';
import type { ProviderContext } from '../provider-model.js';

function uniqueMember(
  members: NcbiPackageZipMember[],
  description: string,
  required: boolean,
): NcbiPackageZipMember | undefined {
  if (members.length > 1 || (required && members.length !== 1)) {
    throw new Error(`NCBI package has missing or ambiguous ${description}.`);
  }
  return members[0];
}

export async function download(
  reference: AccessionReference,
  kinds: readonly FileKind[],
  staging: string,
  context: ProviderContext,
): Promise<DownloadFacts> {
  validateReference(reference.id, reference.parameters);
  context.signal.throwIfAborted();
  const url = new URL(
    `${ncbiDatasetsApiBaseUrl}/genome/accession/${encodeURIComponent(reference.id)}/download`,
  );
  if (kinds.includes('fasta')) {
    url.searchParams.append('include_annotation_type', 'GENOME_FASTA');
  }
  if (kinds.includes('gff3')) {
    url.searchParams.append('include_annotation_type', 'GENOME_GFF');
  }
  if (kinds.includes('proteins')) {
    url.searchParams.append('include_annotation_type', 'PROT_FASTA');
  }
  context.onProgress?.({ phase: 'requesting' });
  context.signal.throwIfAborted();
  let response: Response;
  try {
    response = await (context.fetchImpl ?? fetch)(url, {
      headers: {
        accept: 'application/zip',
        ...(context.secrets['api-key'] ? { 'api-key': context.secrets['api-key'] } : {}),
      },
      signal: context.signal,
    });
  } catch {
    context.signal.throwIfAborted();
    throw new Error('NCBI could not be reached. Check the network connection and retry.');
  }
  if (!response.ok || !response.body) {
    throw new Error(`NCBI genome request failed (HTTP ${String(response.status)}).`);
  }
  const archive = join(staging, 'dataset.zip');
  try {
    const length = Number(response.headers.get('content-length'));
    const total =
      Number.isSafeInteger(length) && length > 0 && !response.headers.get('content-encoding')
        ? length
        : undefined;
    let bytes = 0;
    let reported = 0;
    context.onProgress?.({ phase: 'downloading', bytes, ...(total ? { total } : {}) });
    const count = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        // Bound UI updates by bytes, without timers or guessing a missing transfer length.
        if (reported === 0 || bytes - reported >= 1024 * 1024) {
          context.onProgress?.({ phase: 'downloading', bytes, ...(total ? { total } : {}) });
          reported = bytes;
        }
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>),
      count,
      createWriteStream(archive, { flags: 'wx', mode: 0o600 }),
      { signal: context.signal },
    );
    context.signal.throwIfAborted();
    context.onProgress?.({ phase: 'downloading', bytes, ...(total ? { total } : {}) });
    context.signal.throwIfAborted();
    context.onProgress?.({ phase: 'extracting' });
    const members = await zipMembers(archive);
    const prefix = `ncbi_dataset/data/${reference.id}/`;
    const fasta = kinds.includes('fasta')
      ? uniqueMember(
          members.filter(
            member =>
              member.name.startsWith(prefix) &&
              !member.name.slice(prefix.length).includes('/') &&
              member.name.endsWith('_genomic.fna'),
          ),
          'genome FASTA',
          true,
        )!
      : undefined;
    const gff3 = kinds.includes('gff3')
      ? uniqueMember(
          members.filter(member => member.name === `${prefix}genomic.gff`),
          'genome GFF3',
          false,
        )
      : undefined;
    const proteins = kinds.includes('proteins')
      ? uniqueMember(
          members.filter(member => member.name === `${prefix}protein.faa`),
          'protein FASTA',
          false,
        )
      : undefined;
    if (kinds.includes('proteins') && !proteins) {
      throw new Error(
        'NCBI supplied no protein FASTA for this assembly. Deselect annotated proteins in download review to download its other available artifacts.',
      );
    }
    const report = uniqueMember(
      members.filter(member => member.name === 'ncbi_dataset/data/assembly_data_report.jsonl'),
      'assembly report',
      true,
    )!;
    if (report.size > 16 * 1024 * 1024) {
      throw new Error('NCBI assembly report is too large.');
    }
    const reportDirectory = join(staging, 'ncbi_dataset', 'data');
    await mkdir(reportDirectory, { recursive: true });
    const reportPath = join(reportDirectory, 'assembly_data_report.jsonl');
    await extractZipMember(archive, report, reportPath, context.signal);
    let reports: unknown[];
    try {
      reports = (await readFile(reportPath, 'utf8'))
        .split('\n')
        .filter(line => line.trim())
        .map(line => JSON.parse(line) as unknown);
    } catch {
      throw new Error('NCBI package contains an unreadable assembly report.');
    }
    const matching = reports
      .map(value =>
        parseAssemblyReport(
          value,
          reference.id,
          'cached-download-report',
          new Date().toISOString(),
        ),
      )
      .filter(value => value !== undefined);
    if (matching.length !== 1 || reports.length !== 1) {
      throw new Error('NCBI package does not contain exactly one matching assembly report.');
    }
    if (fasta) {
      await extractZipMember(archive, fasta, join(staging, 'genomic.fna'), context.signal);
    }
    if (gff3) {
      await extractZipMember(archive, gff3, join(staging, 'genomic.gff'), context.signal);
    }
    if (proteins) {
      await extractZipMember(archive, proteins, join(staging, 'proteins.faa'), context.signal);
    }
    return {
      files: {
        ...(fasta ? { fasta: 'genomic.fna' } : {}),
        ...(gff3 ? { gff3: 'genomic.gff' } : {}),
        ...(proteins ? { proteins: 'proteins.faa' } : {}),
      },
      metadata: matching[0],
      facts: { source: 'ncbi', id: reference.id, api: 'datasets-v2-rest' },
      annotation: kinds.includes('gff3') ? (gff3 ? 'available' : 'unavailable') : 'not-requested',
    };
  } finally {
    await rm(archive, { force: true });
  }
}
