import assert from 'node:assert/strict';
import test from 'node:test';
import {annotationTransferInputFiles} from '../../../src/workflows/annotation-transfer/input-files.js';

test('resolves run copies and original local sources with independent availability', () => {
  const files = annotationTransferInputFiles({
    reference: {
      source: 'local',
      fasta: '/original/reference.fa',
      gff3: '/original/reference.gff3',
    },
    target: {
      source: 'local',
      fasta: '/original/target.fa',
    },
  }, '/runs/example', path => path !== '/original/reference.fa');
  assert.deepEqual(files.reference_fasta.runCopy, {
    path: 'resolved/reference.fasta',
    absolutePath: '/runs/example/resolved/reference.fasta',
    available: true,
  });
  assert.deepEqual(files.reference_fasta.source, {
    path: '/original/reference.fa',
    absolutePath: '/original/reference.fa',
    available: false,
  });
  assert.equal(files.reference_gff3.runCopy.absolutePath, '/runs/example/resolved/reference.gff3');
  assert.equal(files.reference_gff3.source?.absolutePath, '/original/reference.gff3');
  assert.equal(files.target_fasta.runCopy.absolutePath, '/runs/example/resolved/target.fasta');
  assert.equal(files.target_fasta.source?.absolutePath, '/original/target.fa');
});

test('remote references use the same run copies and retain missing-file availability', () => {
  const reference = {
    source: 'ncbi',
    id: 'GCF_000000001.1',
    parameters: {},
  };
  const files = annotationTransferInputFiles({
    reference: {
      source: 'remote',
      reference,
      cache_mode: 'reuse',
    },
    target: {
      source: 'remote',
      reference,
      cache_mode: 'reuse',
    },
  }, '/runs/example', path => path !== '/runs/example/resolved/target.fasta');
  assert.equal(files.reference_fasta.runCopy.available, true);
  assert.equal(files.reference_gff3.runCopy.available, true);
  assert.equal(files.target_fasta.runCopy.absolutePath, '/runs/example/resolved/target.fasta');
  assert.equal(files.target_fasta.runCopy.available, false);
});
