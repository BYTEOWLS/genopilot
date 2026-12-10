export const artifactFiles = {
  fasta: 'genomic.fna',
  gff3: 'genomic.gff',
  proteins: 'proteins.faa',
  transcripts: 'transcripts.fna',
  cds: 'cds.fna',
} as const;
export const fileKinds = Object.keys(artifactFiles) as FileKind[];

/** Ticked in a new download review: the files workflows and the genome view use. */
export const defaultFileKinds: readonly FileKind[] = ['fasta', 'gff3'];

/** Downloadable artifact role; only genomic FASTA satisfies a genome requirement. */
export type FileKind = keyof typeof artifactFiles;

/** Paths to the selected artifacts; unrequested or unavailable files are absent. */
export type ArtifactPaths = Partial<Record<FileKind, string>>;

/** Independently verified SHA-256 digests for recorded artifacts. */
export type ArtifactDigests = Partial<Record<`${FileKind}_sha256`, string>>;

/** Provider-declared file kind and its label in the download review. */
export type GenomeArtifact = {
  kind: FileKind;
  label: string;
};
