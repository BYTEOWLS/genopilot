import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {saveSequenceInspection} from '../../../src/workflows/annotation-transfer/sequences.js';
import {join} from 'node:path';

export function comparisonFixture(protein = false) {
  const left = protein ? 'MAV*' : 'ACGTRN'.repeat(30);
  const right = protein ? 'MAA*' : 'ACCTAN'.repeat(30);
  return {
    status: 'ready',
    reference: {
      status: 'ready',
      sequence: left,
      start: protein ? 1 : 5000,
      step: protein ? 1 : -1,
      ...(protein ? {} : {
        seqid: 'ref-marker',
      }),
    },
    target: {
      status: 'ready',
      sequence: right,
      start: protein ? 1 : 100,
      step: 1,
      ...(protein ? {} : {
        seqid: 'target-marker',
      }),
    },
    aligned_reference: left,
    aligned_target: right,
    markers: protein ? '||.|' : '||.|::'.repeat(30),
    identity: protein ? 0.75 : 0.5,
    paired_fraction: 1,
    reference_length: protein ? 3 : left.length,
    target_length: protein ? 3 : right.length,
  };
}

export async function sequenceFixture(directory: string): Promise<void> {
  const root = join(directory, 'results/sequences');
  await mkdir(join(root, 'genes'), {
    recursive: true,
  });
  await writeFile(join(root, 'index.json'), JSON.stringify({
    schema_version: 1,
    status: 'ready',
    genes: [
      {
        reference_id: 'gene-marker',
        path: 'genes/marker.json',
      },
    ],
    target_contigs: [
      {
        id: 'target-marker',
        length: 6000,
        aliases: ['1'],
      },
      {
        id: 'alternate-marker',
        length: 2000,
        aliases: [],
      },
    ],
  }));
  const diagnostic = {
    has_cds: true,
    starting_phase: '0',
    annotated_cds_length: 180,
    exported_cds_length: 180,
    start: 'present',
    stop: 'present',
    internal_stops: 0,
    unsupported_translation: false,
  };
  await writeFile(join(root, 'genes/marker.json'), JSON.stringify({
    reference_id: 'gene-marker',
    reference_span: {
      seqid: 'ref-marker',
      start: 4821,
      end: 5000,
      strand: '-',
    },
    contig_suggestions: [],
    options: [
      {
        reference_transcript: 'transcript-marker',
        target_transcript: 'target-transcript-marker',
        target_id: 'target-gene-marker',
        copy_number: 0,
        transcript_lengths: {
          reference: 180,
          target: 180,
        },
        diagnostics: {
          reference: diagnostic,
          target: diagnostic,
        },
        comparisons: {
          genomic: comparisonFixture(),
          cds: comparisonFixture(),
          protein: comparisonFixture(true),
        },
      },
    ],
  }));
}

/** A completed synthetic inspection, including the completion checksum its reader requires. */
export async function inspectionFixture(directory: string) {
  const choice = await saveSequenceInspection({
    runDirectory: directory,
    referenceId: 'gene-marker',
    targetContig: 'target-marker',
    origin: 'inspection-origin-marker',
  });
  const decisionRelative = `decisions/sequence-inspections/${choice.id}.yaml`;
  const comparisonRelative = `results/sequence-inspections/${choice.id}/comparison.json`;
  const decisionPath = join(directory, decisionRelative);
  const artifactPath = join(directory, comparisonRelative);
  const provenancePath = join(directory, 'results/sequence-inspections', choice.id, 'provenance.json');
  const decision = JSON.parse(await readFile(decisionPath, 'utf8'));
  const content = JSON.stringify({
    schema_version: 1,
    evidence: 'same-coordinate-unverified',
    decision,
    comparison: comparisonFixture(),
  });
  await mkdir(join(directory, 'results/sequence-inspections', choice.id), {
    recursive: true,
  });
  await writeFile(artifactPath, content);
  await writeFile(provenancePath, JSON.stringify({
    schema_version: 1,
    origin: 'generated',
    decision: decisionRelative,
    artifact: {
      path: comparisonRelative,
      sha256: createHash('sha256').update(content).digest('hex'),
    },
    sources: [],
    commands: [],
    tool_versions: {},
  }));
  return {
    choice,
    decisionPath,
    artifactPath,
    provenancePath,
  };
}
