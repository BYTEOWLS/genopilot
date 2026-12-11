import assert from 'node:assert/strict';
import test from 'node:test';
import {crc32, inflateRawSync} from 'node:zlib';
import {comparisonTable, tableContent} from '../../../src/workflows/annotation-transfer/comparison-table.js';
import {
  compareRuns,
  comparisonRows,
  loadComparableRun,
  metricGroupTitles,
  type ComparableRun,
  type RunComparison,
} from '../../../src/workflows/annotation-transfer/run-comparison.js';
import {execution, savedRun, type RunOptions} from './comparison-fixture.js';

/** The files of a ZIP archive, read through its local headers, each checked against its CRC-32. */
function unzip(archive: Uint8Array): Map<string, string> {
  const bytes = Buffer.from(archive);
  const files = new Map<string, string>();
  for (let offset = 0; bytes.readUInt32LE(offset) === 0x04034b50;) {
    const size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + bytes.readUInt16LE(offset + 28);
    const content = inflateRawSync(bytes.subarray(start, start + size));
    assert.equal(crc32(content), bytes.readUInt32LE(offset + 14));
    files.set(bytes.toString('utf8', offset + 30, offset + 30 + nameLength), content.toString('utf8'));
    offset = start + size;
  }
  return files;
}

async function comparable(options: RunOptions): Promise<ComparableRun> {
  const load = await loadComparableRun(await savedRun(options));
  assert.equal(load.kind, 'comparable');
  return (load as {run: ComparableRun}).run;
}

async function comparison(): Promise<RunComparison> {
  const result = compareRuns([
    await comparable({id: 'first', executions: [execution(90)]}),
    await comparable({id: 'second', edit: ({configuration}) => {
      (configuration.run as {name: string}).name = 'Run, "second"';
    }}),
  ]);
  assert.equal(result.kind, 'compared');
  return (result as {comparison: RunComparison}).comparison;
}

test('lists the run details in the run group: times first, the machine last', async () => {
  const rows = comparisonRows(await comparison(), []);
  const runGroup = rows.filter(row => row.group === 'run').map(row => row.id);
  assert.deepEqual(runGroup.slice(0, 3), ['started', 'finished', 'duration']);
  assert.equal(runGroup.at(-1), 'machine');
  assert.deepEqual([...new Set(rows.map(row => row.group))], ['transfer', 'evidence', 'proteins', 'validation', 'run']);
});

test('tables plain values in plain units, with differences from the baseline and gaps for missing values', async () => {
  const compared = await comparison();
  const rows = comparisonRows(compared, []).filter(row => ['mapping_fraction', 'duration', 'started', 'unresolved_bases.n'].includes(row.id));
  const table = comparisonTable(compared.runs, rows, metricGroupTitles);
  assert.equal(table.header.length, 4 + 2 + 1);
  const byId = new Map(table.rows.map(row => [row[1], row]));
  assert.deepEqual(byId.get('mapping_fraction')!.slice(3), ['percent', 2 / 3 * 100, 2 / 3 * 100, 0]);
  // The second run has no timing: its value and difference are empty.
  assert.deepEqual(byId.get('duration')!.slice(3), ['seconds', 90, null, null]);
  assert.deepEqual(byId.get('started')!.slice(3), ['timestamp', '2026-09-05T20:00:00.000Z', null, null]);
  assert.deepEqual(byId.get('unresolved_bases.n')!.slice(3), ['count', 5, 5, 0]);
});

test('writes CSV with quoted fields, TSV without tabs in values, and an Excel workbook with numbers', async () => {
  const table = {
    header: ['metric', 'Run, "second"'],
    rows: [['a\tb', 1.5], ['line\nbreak', null]],
  };
  assert.equal(tableContent(table, 'csv'), 'metric,"Run, ""second"""\na\tb,1.5\n"line\nbreak",\n');
  assert.equal(tableContent(table, 'tsv'), 'metric\tRun, "second"\na b\t1.5\nline break\t\n');

  const files = unzip(tableContent(table, 'xlsx') as Uint8Array);
  assert.deepEqual([...files.keys()].sort(), [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/workbook.xml',
    'xl/worksheets/sheet1.xml',
  ]);
  const sheet = files.get('xl/worksheets/sheet1.xml')!;
  // The header is bold text, a number stays a number, and an empty value has no cell.
  assert.match(sheet, /<c r="B1" s="1" t="inlineStr"><is><t xml:space="preserve">Run, &quot;second&quot;<\/t><\/is><\/c>/);
  assert.match(sheet, /<c r="B2"><v>1.5<\/v><\/c>/);
  assert.doesNotMatch(sheet, /r="B3"/);
  assert.match(sheet, /state="frozen"/);
});
