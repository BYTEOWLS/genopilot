import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ArtifactPaths } from '../artifacts.js';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export type AnnotationPolicy = {
  id: string;
  renameProteinCodingGene: boolean;
  addGeneBiotype: boolean;
};

export const annotationPolicy: AnnotationPolicy = {
  id: 'veupathdb-gff3-normalization-v1',
  renameProteinCodingGene: true,
  addGeneBiotype: true,
};

export function preparationDescription(policy: AnnotationPolicy | null): string {
  return policy
    ? `Automatic annotation compatibility preparation (${policy.id}): ${[
        ...(policy.renameProteinCodingGene ? ['rename exact protein_coding_gene features to gene'] : []),
        ...(policy.addGeneBiotype ? ['copy ebi_biotype to absent gene_biotype; conflicting values refuse publication'] : []),
      ].join('; ')}. The untouched source is retained under original/. This does not repair gene models.`
    : 'Automatic annotation compatibility preparation is disabled for this site.';
}

async function fileDigest(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, {
    signal,
  })) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

// Keep delimiters, CRLF, and a missing final newline; memory grows with a row, not the file.
async function* rows(path: string, signal: AbortSignal): AsyncGenerator<Buffer> {
  let pending: Buffer[] = [];
  for await (const chunk of createReadStream(path, {
    signal,
  })) {
    const buffer = chunk as Buffer;
    let start = 0;
    for (let end = buffer.indexOf(10); end !== -1; end = buffer.indexOf(10, start)) {
      pending.push(buffer.subarray(start, end + 1));
      yield Buffer.concat(pending);
      pending = [];
      start = end + 1;
    }
    if (start < buffer.length) {
      pending.push(buffer.subarray(start));
    }
  }
  if (pending.length) {
    yield Buffer.concat(pending);
  }
}

/** Dispatch only selected annotation; classification-only GFF3 never reaches this stage. */
export async function prepareAnnotation(
  directory: string,
  files: ArtifactPaths,
  site: string,
  policy: AnnotationPolicy | null,
  signal: AbortSignal,
  raw?: {
    path: string;
    sha256: string;
  },
) {
  const evidence = files.gff3 && policy
    ? await normalizeAnnotation(directory, files.gff3, site, policy, signal, raw)
    : undefined;
  return {
    status: evidence ? 'applied' : !files.gff3 ? 'not-applicable' : 'disabled',
    site,
    policy: policy?.id ?? null,
    ...(evidence ? {
      evidence,
    } : {}),
  };
}

/** Operates only on staging. An existing raw original belongs to mitochondrial preparation. */
export async function normalizeAnnotation(
  directory: string,
  filename: string,
  site: string,
  policy: AnnotationPolicy,
  signal: AbortSignal,
  raw?: {
    path: string;
    sha256: string;
  },
) {
  signal.throwIfAborted();
  const path = join(directory, filename);
  const input = join(directory, `${filename}.normalization-input`);
  let original = raw;
  if (!original) {
    await mkdir(join(directory, 'original'), {
      recursive: true,
    });
    original = {
      path: `original/${filename}`,
      sha256: await fileDigest(path, signal),
    };
    await rename(path, join(directory, original.path));
  } else {
    await rename(path, input);
  }
  const source = raw ? input : join(directory, original.path);
  let renamed = 0;
  let added = 0;
  async function* prepared(): AsyncGenerator<Buffer> {
    let lineNumber = 0;
    let fasta = false;
    const decoder = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    });
    for await (const bytes of rows(source, signal)) {
      signal.throwIfAborted();
      lineNumber++;
      let text: string;
      try {
        text = decoder.decode(bytes);
      } catch {
        throw new Error(`VEuPathDB annotation preparation: invalid UTF-8 at line ${lineNumber}.`);
      }
      if (text.startsWith('##FASTA')) {
        fasta = true;
      }
      if (fasta || text.startsWith('#') || !text.trim()) {
        yield bytes;
        continue;
      }
      const ending = /\r?\n$/.exec(text)?.[0] ?? '';
      const columns = text.slice(0, text.length - ending.length).split('\t');
      if (columns.length !== 9) {
        throw new Error(`VEuPathDB annotation preparation: expected nine columns at line ${lineNumber}.`);
      }
      let changed = false;
      if (policy.renameProteinCodingGene && columns[2] === 'protein_coding_gene') {
        columns[2] = 'gene';
        renamed++;
        changed = true;
      }
      if (policy.addGeneBiotype) {
        const attributes = columns[8]!.split(';');
        const id = attributes.find(attribute => attribute.startsWith('ID='))?.slice(3);
        const location = id ? `feature ${JSON.stringify(id.slice(0, 160))} (line ${lineNumber})` : `line ${lineNumber}`;
        const fail = (reason: string): never => {
          throw new Error(`VEuPathDB annotation preparation: ${reason} at ${location}. No files were published.`);
        };
        const values = new Map<string, {
          decoded: string;
          encoded: string;
        }>();
        for (const [index, attribute] of attributes.entries()) {
          if (
            (attribute === '.' && attributes.length === 1) ||
            (attribute === '' && index === attributes.length - 1 && index > 0)
          ) {
            continue;
          }
          const separator = attribute.indexOf('=');
          if (separator < 1) {
            fail('malformed GFF3 attribute structure');
          }
          const name = separator < 0 ? attribute : attribute.slice(0, separator);
          if (name !== 'ebi_biotype' && name !== 'gene_biotype') {
            let decodedName = name;
            try {
              decodedName = decodeURIComponent(name).trim();
            } catch {
              // Unrelated attributes are preserved, not repaired.
            }
            if (decodedName === 'ebi_biotype' || decodedName === 'gene_biotype') {
              fail('malformed or ambiguous biotype attribute name');
            }
            continue;
          }
          const encoded = attribute.slice(separator + 1);
          if (separator < 0 || !encoded || /[,=&\s]/.test(encoded) || values.has(name)) {
            fail(`malformed or ambiguous ${name}`);
          }
          let decoded = '';
          try {
            decoded = decodeURIComponent(encoded);
          } catch {
            fail(`malformed escaping in ${name}`);
          }
          if (!decoded || /[\u0000-\u001f\u007f]/.test(decoded)) {
            fail(`malformed ${name}`);
          }
          values.set(name, {
            decoded,
            encoded,
          });
        }
        const ebi = values.get('ebi_biotype');
        const gene = values.get('gene_biotype');
        if (ebi && gene && ebi.decoded !== gene.decoded) {
          fail(`conflicting ebi_biotype=${JSON.stringify(ebi.decoded)} and gene_biotype=${JSON.stringify(gene.decoded)}`);
        }
        if (ebi && !gene) {
          columns[8] += `${columns[8]!.endsWith(';') ? '' : ';'}gene_biotype=${ebi.encoded}`;
          added++;
          changed = true;
        }
      }
      yield changed ? Buffer.from(`${columns.join('\t')}${ending}`) : bytes;
    }
  }
  await pipeline(Readable.from(prepared()), createWriteStream(path, {
    flags: 'wx',
    mode: 0o600,
  }), {
    signal,
  });
  signal.throwIfAborted();
  if (raw) {
    await rm(input);
  }
  return {
    policy: policy.id,
    site,
    rules: {
      rename_protein_coding_gene: policy.renameProteinCodingGene,
      add_gene_biotype: policy.addGeneBiotype,
    },
    features_renamed: renamed,
    gene_biotypes_added: added,
    original,
    prepared_sha256: await fileDigest(path, signal),
  };
}
