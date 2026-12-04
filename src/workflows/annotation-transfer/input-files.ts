import {resolve} from 'node:path';
import type {AnnotationTransferConfiguration} from './configuration.js';
import type {ResultPath} from './results.js';

type InputFile = {
  runCopy: ResultPath;
  source?: ResultPath;
};

export type AnnotationTransferInputFiles = Record<'reference_fasta' | 'reference_gff3' | 'target_fasta', InputFile>;

/** Packaged workflow input locations, alongside original local sources when recorded. */
export function annotationTransferInputFiles(
  inputs: AnnotationTransferConfiguration['inputs'],
  runDirectory: string,
  pathExists: (path: string) => boolean,
): AnnotationTransferInputFiles {
  const file = (runPath: string, sourcePath?: string): InputFile => {
    const absolutePath = resolve(runDirectory, runPath);
    return {
      runCopy: {
        path: runPath,
        absolutePath,
        available: pathExists(absolutePath),
      },
      ...(sourcePath ? {
        source: {
          path: sourcePath,
          absolutePath: sourcePath,
          available: pathExists(sourcePath),
        },
      } : {}),
    };
  };
  const {reference, target} = inputs;
  return {
    reference_fasta: file('resolved/reference.fasta', reference.source === 'local' ? reference.fasta : undefined),
    reference_gff3: file('resolved/reference.gff3', reference.source === 'local' ? reference.gff3 : undefined),
    target_fasta: file('resolved/target.fasta', target.source === 'local' ? target.fasta : undefined),
  };
}
