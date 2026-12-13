import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {ExecutionRecord} from '../../../src/workflows/run-timing.js';
import {validConfiguration, validSummary} from './result-fixture.js';

export function hex(seed: string): string {
  return createHash('sha256').update(seed).digest('hex');
}

export type RunOptions = {
  id?: string;
  reference?: string;
  annotation?: string;
  target?: string;
  species?: {
    organism?: string;
    tax_id?: number;
  } | null;
  /** The executions of the run's `timing.yaml`; without them the run has no such file. */
  executions?: ExecutionRecord[];
  edit?: (parts: {
    configuration: Record<string, unknown>;
    summary: Record<string, unknown>;
    provenance: Record<string, unknown>;
  }) => void;
};

/** A synthetic saved run with the files a comparison reads. */
export async function savedRun(options: RunOptions = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'genopilot-comparison-'));
  const directory = join(root, 'annotation-transfer', options.id ?? 'run');
  await mkdir(join(directory, 'results'), {recursive: true});
  await mkdir(join(directory, 'provenance'), {recursive: true});
  const configuration = validConfiguration(directory);
  (configuration.run as Record<string, unknown>).id = options.id ?? 'run';
  (configuration.run as Record<string, unknown>).name = `Run ${options.id ?? 'run'}`;
  const summary = validSummary();
  const provenance: Record<string, unknown> = {
    workflow: {
      id: 'annotation-transfer',
      version: 1,
    },
    tool_versions: {
      observed: {
        lifton: {
          version: '1.0.0',
          source: 'installed-package',
        },
      },
    },
    assessment: {
      implementation_checksums: {
        'protein_assessment.py': hex('assessment'),
      },
    },
  };
  options.edit?.({configuration, summary, provenance});
  const artifact = (path: string, seed: string) => ({
    path,
    origin: 'imported',
    checksum: {
      algorithm: 'sha256',
      value: hex(seed),
    },
  });
  await writeFile(join(directory, 'config.yaml'), JSON.stringify(configuration));
  await writeFile(join(directory, 'results/summary.json'), JSON.stringify(summary));
  await writeFile(join(directory, 'provenance/run.json'), JSON.stringify(provenance));
  await writeFile(join(directory, 'artifacts.yaml'), JSON.stringify({
    schema_version: 1,
    artifacts: [
      artifact('resolved/reference.fasta', options.reference ?? 'reference'),
      artifact('resolved/reference.gff3', options.annotation ?? 'annotation'),
      artifact('resolved/target.fasta', options.target ?? 'target'),
    ],
  }));
  const species = options.species === undefined ? {organism: 'Example species', tax_id: 42} : options.species;
  await writeFile(join(directory, 'provenance/reference.fasta.json'), JSON.stringify(species ? {metadata: {assembly: species}} : {source: 'local'}));
  if (options.executions) {
    // JSON is YAML, so the timing file needs no YAML writer here.
    await writeFile(join(directory, 'timing.yaml'), JSON.stringify({executions: options.executions}));
  }
  return directory;
}

/** One recorded execution of `seconds`, with one stage; by default the run's own, not a refresh. */
export function execution(seconds: number, options: {
  peakMemoryBytes?: number;
  command?: string;
} = {}): ExecutionRecord {
  const record: ExecutionRecord = {
    started_at: '2026-09-05T20:00:00.000Z',
    finished_at: new Date(Date.parse('2026-09-05T20:00:00.000Z') + seconds * 1000).toISOString(),
    duration_seconds: seconds,
    exit_code: 0,
    command: options.command ?? 'snakemake --snakefile Snakefile',
    stages: {
      transfer: seconds,
    },
  };
  if (options.peakMemoryBytes !== undefined) {
    record.peak_memory_bytes = options.peakMemoryBytes;
  }
  return record;
}
