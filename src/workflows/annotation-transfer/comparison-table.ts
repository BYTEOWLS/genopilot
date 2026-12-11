import type {ComparableRun, ComparisonRow, MetricGroup} from './run-comparison.js';
import {workbook} from './workbook.js';

export type TableFormat = 'tsv' | 'csv' | 'xlsx';

type Cell = string | number | null;

type ComparisonTable = {
  header: string[];
  rows: Cell[][];
};

type GroupTitles = Record<MetricGroup, string>;

/** A value in the unit a spreadsheet reads plainly: percent, seconds, bytes, or as recorded. */
function plainValue(value: number | string | undefined, unit: ComparisonRow['unit']): Cell {
  if (value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    return value;
  }
  switch (unit) {
    case 'fraction':
      return value * 100;
    case 'duration':
      return value / 1000;
    default:
      return value;
  }
}

function plainUnit(unit: ComparisonRow['unit']): string {
  switch (unit) {
    case 'fraction':
      return 'percent';
    case 'duration':
      return 'seconds';
    default:
      return unit;
  }
}

/** A difference without floating-point noise, such as 0.1 instead of 0.10000000000000009. */
function difference(value: Cell, baseline: Cell): Cell {
  if (typeof value !== 'number' || typeof baseline !== 'number') {
    return null;
  }
  return Number((value - baseline).toPrecision(12));
}

/** Each run's column title: its name, with its ID where another run has the same name. */
function runTitles(runs: readonly ComparableRun[]): string[] {
  const labels = runs.map(run => run.name ?? run.id);
  return labels.map((label, index) =>
    labels.indexOf(label) === labels.lastIndexOf(label) ? label : `${label} (${runs[index]!.id})`);
}

/**
 * The rows as plain values: group, metric ID and label, unit, each run's value, then each other
 * run's difference from the baseline, the first run. A value a run did not record is empty.
 */
export function comparisonTable(runs: readonly ComparableRun[], rows: readonly ComparisonRow[], groupTitles: GroupTitles): ComparisonTable {
  const titles = runTitles(runs);
  return {
    header: [
      'group',
      'metric_id',
      'metric',
      'unit',
      ...titles,
      ...titles.slice(1).map(title => `${title} − ${titles[0]!}`),
    ],
    rows: rows.map(row => {
      const values = row.values.map(value => plainValue(value, row.unit));
      return [
        groupTitles[row.group],
        row.id,
        row.label,
        plainUnit(row.unit),
        ...values,
        ...values.slice(1).map(value => difference(value, values[0]!)),
      ];
    }),
  };
}

function csvField(cell: Cell): string {
  const text = cell === null ? '' : String(cell);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** TSV has no quoting, so a tab or line break inside a value becomes a space. */
function tsvField(cell: Cell): string {
  return cell === null ? '' : String(cell).replaceAll(/[\t\r\n]/g, ' ');
}

/** The table's file content in a format: CSV with quoted fields, TSV, or an Excel workbook. */
export function tableContent(table: ComparisonTable, format: TableFormat): string | Uint8Array {
  if (format === 'xlsx') {
    return workbook('Comparison', table.header, table.rows);
  }
  const field = format === 'csv' ? csvField : tsvField;
  const separator = format === 'csv' ? ',' : '\t';
  return [table.header, ...table.rows].map(row => `${row.map(field).join(separator)}\n`).join('');
}
