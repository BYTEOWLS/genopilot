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

type OriginalFile = {
  path: string;
  sha256: string;
};

export type NormalizationEvidence = {
  policy: string;
  site: string;
  rules: {
    rename_protein_coding_gene: boolean;
    add_gene_biotype: boolean;
  };
  features_renamed: number;
  gene_biotypes_added: number;
  original: OriginalFile;
  prepared_sha256: string;
};

export type AnnotationPreparation = {
  status: 'applied' | 'disabled' | 'unavailable' | 'not-requested';
  site: string;
  policy: string | null;
  evidence?: NormalizationEvidence;
};

const biotypeNames = ['ebi_biotype', 'gene_biotype'];

export function preparationDescription(policy: AnnotationPolicy | null): string {
  if (!policy) {
    return 'Automatic annotation compatibility preparation is disabled for this site.';
  }
  const rules: string[] = [];
  if (policy.renameProteinCodingGene) {
    rules.push('rename exact protein_coding_gene features to gene');
  }
  if (policy.addGeneBiotype) {
    rules.push('copy ebi_biotype to absent gene_biotype; conflicting values refuse publication');
  }
  return `Automatic annotation compatibility preparation (${policy.id}): ${rules.join('; ')}. The untouched source is retained under original/. This does not repair gene models.`;
}

/** Prepare the selected annotation in staging; classification-only GFF3 never reaches this stage. */
export async function prepareAnnotation(options: {
  directory: string;
  files: ArtifactPaths;
  requested: boolean;
  site: string;
  policy: AnnotationPolicy | null;
  signal: AbortSignal;
  raw?: OriginalFile;
}): Promise<AnnotationPreparation> {
  const { directory, files, requested, site, policy, signal, raw } = options;
  const preparation: AnnotationPreparation = {
    status: 'applied',
    site,
    policy: policy?.id ?? null,
  };
  if (!files.gff3) {
    if (requested) {
      preparation.status = 'unavailable';
    } else {
      preparation.status = 'not-requested';
    }
    return preparation;
  }
  if (!policy) {
    preparation.status = 'disabled';
    return preparation;
  }
  preparation.evidence = await normalizeAnnotation(directory, files.gff3, site, policy, signal, raw);
  return preparation;
}

/**
 * Normalize one staged GFF3 file in place.
 *
 * `raw` is the original that mitochondrial exclusion already retained; the staged file is then
 * its filtered output. Without it, the staged file is the untouched download and becomes the
 * original here.
 */
export async function normalizeAnnotation(
  directory: string,
  filename: string,
  site: string,
  policy: AnnotationPolicy,
  signal: AbortSignal,
  raw?: OriginalFile,
): Promise<NormalizationEvidence> {
  signal.throwIfAborted();
  const path = join(directory, filename);
  let original: OriginalFile;
  let source: string;
  if (raw) {
    original = raw;
    source = join(directory, `${filename}.normalization-input`);
    await rename(path, source);
  } else {
    original = {
      path: `original/${filename}`,
      sha256: await fileDigest(path, signal),
    };
    source = join(directory, original.path);
    await mkdir(join(directory, 'original'), {
      recursive: true,
    });
    await rename(path, source);
  }

  let renamed = 0;
  let added = 0;
  const prepared = createHash('sha256');
  async function* preparedRows(): AsyncGenerator<Buffer> {
    let lineNumber = 0;
    let inFastaSection = false;
    // Rows are split at '\n', so each one is complete UTF-8; `fatal` rejects invalid bytes.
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
      // A byte-order mark may precede the first line; it stays in the output but must not hide a directive.
      let content = text;
      if (lineNumber === 1) {
        content = text.replace(/^﻿/, '');
      }
      if (content.startsWith('##FASTA')) {
        inFastaSection = true;
      }
      let output = bytes;
      if (!inFastaSection && !content.startsWith('#') && content.trim()) {
        const change = prepareFeatureRow(text, lineNumber, policy);
        if (change) {
          output = Buffer.from(change.text);
          if (change.renamed) {
            renamed++;
          }
          if (change.biotypeAdded) {
            added++;
          }
        }
      }
      prepared.update(output);
      yield output;
    }
  }
  await pipeline(Readable.from(preparedRows()), createWriteStream(path, {
    flags: 'wx',
    mode: 0o600,
  }), {
    signal,
  });
  signal.throwIfAborted();
  if (raw) {
    await rm(source);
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
    prepared_sha256: prepared.digest('hex'),
  };
}

/** Returns the prepared row, or undefined when the row stays byte-identical. */
function prepareFeatureRow(text: string, lineNumber: number, policy: AnnotationPolicy): {
  text: string;
  renamed: boolean;
  biotypeAdded: boolean;
} | undefined {
  const ending = /\r?\n$/.exec(text)?.[0] ?? '';
  const columns = text.slice(0, text.length - ending.length).split('\t');
  if (columns.length !== 9) {
    throw new Error(`VEuPathDB annotation preparation: expected nine columns at line ${lineNumber}.`);
  }
  let renamed = false;
  if (policy.renameProteinCodingGene && columns[2] === 'protein_coding_gene') {
    columns[2] = 'gene';
    renamed = true;
  }
  let biotypeAdded = false;
  if (policy.addGeneBiotype) {
    const biotype = biotypeToCopy(columns[8]!, lineNumber);
    if (biotype !== undefined) {
      let separator = ';';
      if (columns[8]!.endsWith(';')) {
        separator = '';
      }
      columns[8] += `${separator}gene_biotype=${biotype}`;
      biotypeAdded = true;
    }
  }
  if (!renamed && !biotypeAdded) {
    return undefined;
  }
  return {
    text: `${columns.join('\t')}${ending}`,
    renamed,
    biotypeAdded,
  };
}

/**
 * Returns the encoded ebi_biotype value to copy into an absent gene_biotype, or undefined.
 *
 * Rows without either biotype attribute are left alone, even if an unrelated attribute is malformed.
 * Rows with one are checked strictly: a bare or empty token there may be a value cut at an unescaped
 * `;` (`ebi_biotype=protein;coding`), so it refuses publication rather than guessing.
 */
function biotypeToCopy(column: string, lineNumber: number): string | undefined {
  const tokens = column.split(';');
  if (!tokens.some(token => biotypeNames.includes(decodedName(token)))) {
    return undefined;
  }
  const refuse = (reason: string) => preparationError(reason, tokens, lineNumber);
  const values = new Map<string, {
    decoded: string;
    encoded: string;
  }>();
  for (const [index, token] of tokens.entries()) {
    // GFF3 allows a trailing ';', which leaves an empty last token.
    if (token === '' && index === tokens.length - 1 && index > 0) {
      continue;
    }
    const separator = token.indexOf('=');
    if (separator < 1) {
      throw refuse('malformed GFF3 attribute structure');
    }
    const name = token.slice(0, separator);
    if (!biotypeNames.includes(name)) {
      // An escaped or padded biotype name, such as `%65bi_biotype`, is ambiguous.
      if (biotypeNames.includes(decodedName(token))) {
        throw refuse('malformed or ambiguous biotype attribute name');
      }
      continue;
    }
    if (values.has(name)) {
      throw refuse(`duplicate ${name}`);
    }
    const encoded = token.slice(separator + 1);
    // Commas separate multiple values; '=', '&' and whitespace point to a broken value.
    if (!encoded || /[,=&\s]/.test(encoded)) {
      throw refuse(`malformed or ambiguous ${name}`);
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(encoded);
    } catch {
      throw refuse(`malformed escaping in ${name}`);
    }
    if (!decoded || /[\u0000-\u001f\u007f]/.test(decoded)) {
      throw refuse(`malformed ${name}`);
    }
    values.set(name, {
      decoded,
      encoded,
    });
  }

  const ebi = values.get('ebi_biotype');
  const gene = values.get('gene_biotype');
  if (!ebi) {
    return undefined;
  }
  if (!gene) {
    // Copy the encoded value so the original escaping is kept.
    return ebi.encoded;
  }
  // Compare decoded values: `protein%5Fcoding` matches `protein_coding`.
  if (ebi.decoded !== gene.decoded) {
    throw refuse(`conflicting ebi_biotype=${JSON.stringify(ebi.decoded)} and gene_biotype=${JSON.stringify(gene.decoded)}`);
  }
  return undefined;
}

/** The attribute name of a token, unescaped and trimmed; the whole token when it has no '='. */
function decodedName(token: string): string {
  let name = token;
  const separator = token.indexOf('=');
  if (separator >= 0) {
    name = token.slice(0, separator);
  }
  try {
    return decodeURIComponent(name).trim();
  } catch {
    return name.trim();
  }
}

function preparationError(reason: string, tokens: string[], lineNumber: number): Error {
  let location = `line ${lineNumber}`;
  const id = tokens.find(token => token.startsWith('ID='))?.slice(3);
  if (id) {
    location = `feature ${JSON.stringify(id.slice(0, 160))} (line ${lineNumber})`;
  }
  return new Error(`VEuPathDB annotation preparation: ${reason} at ${location}. No files were published.`);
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

/** Yield each row with its own line ending, and a last row without one; memory grows with a row, not the file. */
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
