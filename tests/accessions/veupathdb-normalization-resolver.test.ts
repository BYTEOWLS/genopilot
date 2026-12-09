import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { build } from 'esbuild';
import { providerSettings } from '../../src/tooling/provider-settings.js';
import { resolveToolingPaths } from '../../src/tooling/paths.js';
import { veupathdbProvider } from '../../src/accessions/provider/veupathdb/index.js';

const execute = promisify(execFile);

test('packaged resolver consumes prepared VEuPathDB annotation with per-artifact evidence, including credential-free offline reuse', async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'genopilot-normalized-resolver-'));
  t.after(() => rm(temporary, {
    recursive: true,
    force: true,
  }));
  const packaged = join(temporary, 'package');
  const scripts = join(packaged, 'workflows/shared/scripts');
  await mkdir(scripts, {
    recursive: true,
  });
  await copyFile(resolve('package.json'), join(packaged, 'package.json'));
  await mkdir(join(packaged, 'runtime'));
  for (const file of ['pixi.toml', 'pixi.lock']) {
    await copyFile(resolve('runtime', file), join(packaged, 'runtime', file));
  }
  for (const file of ['resolve_input.py', 'genome_source.py', 'provenance.py']) {
    await copyFile(resolve('workflows/shared/scripts', file), join(scripts, file));
  }
  const gff = '##gff-version 3\nchr1\tsynthetic\tprotein_coding_gene\t1\t4\t.\t+\t.\tID=g;ebi_biotype=protein_coding\n';
  // Only transport is synthetic; the packaged registry, preparation, cache, and bridge are real.
  await build({
    stdin: {
      contents: `
        import {appendFile} from 'node:fs/promises';
        globalThis.fetch = async (input) => {
          const url = String(input);
          await appendFile(${JSON.stringify(join(temporary, 'calls'))}, url + '\\n');
          if (url.endsWith('/a/service')) {
            return Response.json({
              projectId: 'FungiDB',
              buildNumber: '71',
            });
          }
          if (url.includes('/reports/standard')) {
            return Response.json({
              records: [],
              meta: {
                totalCount: 0,
                responseCount: 0,
              },
            });
          }
          return new Response(url.endsWith('.gff') ? ${JSON.stringify(gff)} : '>chr1\\nACGT\\n');
        };
        await import('./src/accessions/entry.ts');
      `,
      resolveDir: process.cwd(),
    },
    outfile: join(packaged, 'dist/genome-source.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
  });
  const home = join(temporary, 'home');
  const settings = providerSettings(resolveToolingPaths({
    homeDirectory: home,
  }).secretsDirectory);
  await settings.save(veupathdbProvider, 'api-key', 'synthetic');
  const reference = {
    source: 'veupathdb',
    id: 'FungiDB-70_Synthetic',
    parameters: {
      site: 'FungiDB',
      release: 70,
      organism_abbreviation: 'Synthetic',
    },
  };
  async function consume(name: string) {
    const destination = join(temporary, name);
    await execute('python3', [join(scripts, 'resolve_input.py'), '--role', 'reference',
      '--input-json', JSON.stringify({
        source: 'remote',
        reference,
        cache_mode: 'reuse',
      }), '--output-root', temporary,
      '--fasta-destination', `${destination}.fasta`, '--fasta-provenance', `${destination}.fasta.json`,
      '--gff3-destination', `${destination}.gff3`, '--gff3-provenance', `${destination}.gff3.json`,
    ], {
      cwd: temporary,
      env: {
        ...process.env,
        HOME: home,
        GENOPILOT_NODE_EXECUTABLE: process.execPath,
      },
    });
    return {
      text: await readFile(`${destination}.gff3`, 'utf8'),
      provenance: JSON.parse(await readFile(`${destination}.gff3.json`, 'utf8')),
    };
  }
  const downloaded = await consume('downloaded');
  assert.equal(downloaded.text, gff.replace('\tprotein_coding_gene\t', '\tgene\t').replace('ebi_biotype=protein_coding\n', 'ebi_biotype=protein_coding;gene_biotype=protein_coding\n'));
  assert.equal(downloaded.provenance.origin, 'imported');
  assert.equal(downloaded.provenance.downloaded, true);
  const facts = downloaded.provenance.provider_facts;
  const evidence = facts.artifacts.gff3.annotation_preparation.evidence;
  assert.equal(evidence.features_renamed, 1);
  assert.equal(evidence.gene_biotypes_added, 1);
  assert.equal(evidence.prepared_sha256, downloaded.provenance.checksum.value);
  assert.equal(await readFile(join(temporary, veupathdbProvider.cacheDirectory, reference.id, evidence.original.path), 'utf8'), gff);
  const calls = await readFile(join(temporary, 'calls'), 'utf8');
  await settings.clear(veupathdbProvider, 'api-key');
  const reused = await consume('reused');
  assert.equal(reused.text, downloaded.text);
  assert.equal(reused.provenance.origin, 'imported');
  assert.equal(reused.provenance.downloaded, false);
  assert.deepEqual(reused.provenance.provider_facts, facts);
  assert.equal(await readFile(join(temporary, 'calls'), 'utf8'), calls);
});
