import {basename} from 'node:path';
import React, {useCallback, useLayoutEffect, useRef, useState} from 'react';
import {Alert} from '@inkjs/ui';
import {Box, measureElement, Text, useInput, useWindowSize, type DOMElement} from 'ink';
import type {TableFormat} from '../../workflows/annotation-transfer/comparison-table.js';
import {
  comparisonRows,
  metricGroupTitles,
  type ComparisonRow,
  type ComparisonTables,
  type ComparisonSource,
  type MetricUnit,
  type RunComparison,
} from '../../workflows/annotation-transfer/run-comparison.js';
import type {WorkflowManifest} from '../../workflows/manifest.js';
import {formatDuration} from '../../workflows/run-timing.js';
import {formatMemory} from '../../workflows/systems-check.js';
import {ParameterList, parameterLabelWidth, type ParameterRow} from '../components/parameter-list.js';
import {Page} from '../components/page.js';
import {Section} from '../components/section.js';
import {stepSelection} from '../components/selectable-list.js';
import {Table, type TableCell} from '../components/table.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {mutedColor} from '../theme.js';
import {formatPercent, PERCENT_DECIMALS} from '../../percent.js';

export type ExportState =
  | {state: 'exporting'}
  | {state: 'exported'; directory: string; files: readonly string[]}
  | {state: 'failed'; message: string};

/** Names in prose: `a`, `a and b`, or `a, b, and c`. */
function listText(names: readonly string[]): string {
  if (names.length <= 2) {
    return names.join(' and ');
  }
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)!}`;
}

export function runLabel(run: {id: string; name?: string}): string {
  return run.name ?? run.id;
}

function shortChecksum(value: string): string {
  return value.slice(0, 8);
}

function sourceText(source: ComparisonSource): string {
  if (source.kind === 'local') {
    return `local ${source.paths.map(path => basename(path)).join(', ')}`;
  }
  const parameters = Object.entries(source.parameters).map(([key, value]) => `${key} ${String(value)}`);
  return [`${source.provider} ${source.id}`, ...parameters].join(' · ');
}

function metricValue(value: number, unit: MetricUnit): string {
  switch (unit) {
    case 'fraction':
      return formatPercent(value);
    case 'duration':
      return formatDuration(value);
    case 'bytes':
      return formatMemory(value);
    default:
      return value.toLocaleString('en-US');
  }
}

/** A value in the steps it is shown in, so a difference too small to show counts as none. */
function shownSteps(value: number, unit: MetricUnit): number {
  switch (unit) {
    case 'fraction':
      return Math.round(value * 100 * 10 ** PERCENT_DECIMALS);
    case 'duration':
      return Math.round(value / 1000);
    case 'bytes':
      return Math.round(value / 2 ** 30 * 10);
    default:
      return value;
  }
}

function differenceText(steps: number, unit: MetricUnit): string {
  switch (unit) {
    case 'fraction':
      return `${(steps / 10 ** PERCENT_DECIMALS).toFixed(PERCENT_DECIMALS)} pp`;
    case 'duration':
      return formatDuration(steps * 1000);
    case 'bytes':
      return `${(steps / 10).toFixed(1)} GB`;
    default:
      return steps.toLocaleString('en-US');
  }
}

/** A run's value with its difference from the baseline; a missing value has no difference. */
function metricCell(value: number | undefined, baseline: number | undefined, unit: MetricUnit, isBaseline: boolean): string {
  if (value === undefined) {
    return 'not recorded';
  }
  const text = metricValue(value, unit);
  if (isBaseline || baseline === undefined) {
    return text;
  }
  const difference = shownSteps(value, unit) - shownSteps(baseline, unit);
  if (difference === 0) {
    return `${text} (=)`;
  }
  return `${text} (${difference > 0 ? '+' : '−'}${differenceText(Math.abs(difference), unit)})`;
}

/** Each run's cell of a row: a metric with its difference, a time, or text. */
function valueCells(row: ComparisonRow, formatDateTime: (value: string) => string): string[] {
  return row.values.map((value, index) => {
    if (value === undefined) {
      return 'not recorded';
    }
    if (typeof value === 'string') {
      return row.unit === 'timestamp' ? formatDateTime(value) : value;
    }
    const baseline = row.values[0];
    return metricCell(value, typeof baseline === 'number' ? baseline : undefined, row.unit as MetricUnit, index === 0);
  });
}

function boldCells(cells: readonly string[]): TableCell[] {
  return cells.map(cell => [{
    kind: 'bold',
    text: cell,
  }]);
}

function inputNotes(comparison: RunComparison, index: number): string {
  const marks = comparison.marks[index]!;
  const notes: string[] = [];
  if (marks.referenceDiffers) {
    notes.push('different reference');
  }
  if (marks.targetDiffers) {
    notes.push('different target');
  }
  if (marks.duplicates.length > 0) {
    notes.push(`duplicate of ${marks.duplicates.map(other => runLabel(comparison.runs[other]!)).join(', ')}`);
  }
  return notes.join(' · ');
}

function inputRows(comparison: RunComparison, index: number): ParameterRow[] {
  const run = comparison.runs[index]!;
  const {organism, taxId} = run.species;
  const rows: ParameterRow[] = [
    {
      id: 'reference',
      label: 'Reference',
      value: sourceText(run.reference.source),
    },
    {
      id: 'organism',
      label: 'Reference organism',
      value: organism === undefined ? 'not recorded' : `${organism}${taxId === undefined ? '' : ` (taxon ${String(taxId)})`}`,
      muted: organism === undefined,
    },
    {
      id: 'reference_checksums',
      label: 'Reference checksums',
      value: `FASTA ${shortChecksum(run.reference.fastaSha256)} · GFF3 ${shortChecksum(run.reference.gff3Sha256)}`,
    },
    {
      id: 'target',
      label: 'Target',
      value: sourceText(run.target.source),
    },
    {
      id: 'target_checksum',
      label: 'Target checksum',
      value: `FASTA ${shortChecksum(run.target.fastaSha256)}`,
    },
  ];
  const notes = inputNotes(comparison, index);
  if (notes) {
    // Yellow, as a difference or duplicate to keep in mind when reading the metrics.
    rows.push({
      id: 'notes',
      label: 'Notes',
      value: notes,
      color: 'yellow',
    });
  }
  return rows;
}

/** Lines above a group's first row: its heading, the gap, and the table header with its rule. */
const groupHeadLines = 4;

/**
 * The measured, clipped region of a page that scrolls: the content's and status's heights, the
 * page chrome, and the rows left for the content.
 */
function useViewport(dependencies: readonly unknown[]) {
  const {columns, rows} = useWindowSize();
  const contentRef = useRef<DOMElement>(null);
  const statusRef = useRef<DOMElement>(null);
  const [contentHeight, setContentHeight] = useState(0);
  const [statusHeight, setStatusHeight] = useState(0);
  const [chrome, setChrome] = useState({
    page: 0,
    surrounding: 0,
  });
  const [offset, setOffset] = useState(0);
  const onChromeHeight = useCallback((page: number, surrounding: number): void => {
    setChrome(current => current.page === page && current.surrounding === surrounding ? current : {
      page,
      surrounding,
    });
  }, []);
  useLayoutEffect(() => {
    if (contentRef.current) {
      setContentHeight(measureElement(contentRef.current).height);
    }
    // The status box's bottom margin is not part of its measured height.
    setStatusHeight(statusRef.current ? measureElement(statusRef.current).height + 1 : 0);
  }, [columns, rows, ...dependencies]);
  const visibleRows = Math.max(3, rows - chrome.surrounding - chrome.page - statusHeight);
  const maximumOffset = Math.max(0, contentHeight - visibleRows);
  return {
    contentRef,
    statusRef,
    onChromeHeight,
    contentHeight,
    visibleRows,
    maximumOffset,
    offset: Math.min(offset, maximumOffset),
    setOffset,
    columns,
  };
}

function StatusBox({statusRef, exportState}: {
  statusRef: React.RefObject<DOMElement | null>;
  exportState?: ExportState;
}): React.JSX.Element | null {
  if (!exportState) {
    return null;
  }
  return (
    <Box ref={statusRef} flexDirection="column" marginBottom={1}>
      {exportState.state === 'exporting' ? <Text>Exporting the comparison…</Text> : null}
      {exportState.state === 'exported' ? (
        <Alert variant="success">Exported {listText(exportState.files)} to {sanitizeTerminalText(exportState.directory)}</Alert>
      ) : null}
      {exportState.state === 'failed' ? (
        <Alert variant="error">Not exported: {sanitizeTerminalText(exportState.message)}</Alert>
      ) : null}
    </Box>
  );
}

function Viewport({viewport, children}: {
  viewport: ReturnType<typeof useViewport>;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Box
      height={viewport.contentHeight === 0 ? undefined : viewport.visibleRows}
      overflow={viewport.contentHeight === 0 ? 'visible' : 'hidden'}
      flexDirection="column"
    >
      <Box ref={viewport.contentRef} marginTop={-viewport.offset} flexDirection="column" flexShrink={0}>
        {children}
      </Box>
    </Box>
  );
}

const tableFormats: readonly {key: string; format: TableFormat; label: string}[] = [
  {
    key: 't',
    format: 'tsv',
    label: 'TSV',
  },
  {
    key: 'c',
    format: 'csv',
    label: 'CSV',
  },
  {
    key: 'x',
    format: 'xlsx',
    label: 'Excel',
  },
];

/**
 * The compared runs: their inputs, one block per run, and their metrics side by side, grouped as on
 * a result page. Every row has a checkbox; Enter or Space highlights the selected row, and the
 * highlighted rows open as one table that can be exported.
 */
export function ComparedPage({
  comparison,
  exportState,
  stages,
  formatDateTime,
  highlighted,
  onHighlight,
  inputActive,
  onBack,
  onExport,
}: {
  comparison: RunComparison;
  exportState?: ExportState;
  stages: WorkflowManifest['stages'];
  formatDateTime: (value: string) => string;
  /** IDs of the highlighted rows. */
  highlighted: ReadonlySet<string>;
  onHighlight: (highlighted: ReadonlySet<string>) => void;
  inputActive: boolean;
  onBack: () => void;
  /** Exports `comparison.json` with the given rows as table files. */
  onExport: (tables: ComparisonTables) => void;
}): React.JSX.Element {
  const [showSelected, setShowSelected] = useState(false);
  const rows = comparisonRows(comparison, stages);
  const selectedRows = rows.filter(row => highlighted.has(row.id));
  if (showSelected && selectedRows.length > 0) {
    return (
      <SelectedRowsPage
        comparison={comparison}
        rows={selectedRows}
        exportState={exportState}
        formatDateTime={formatDateTime}
        inputActive={inputActive}
        onBack={() => setShowSelected(false)}
        onExport={format => onExport({
          stem: 'selected-rows',
          rows: selectedRows,
          formats: [format],
        })}
      />
    );
  }
  return (
    <AllRowsPage
      comparison={comparison}
      rows={rows}
      exportState={exportState}
      formatDateTime={formatDateTime}
      highlighted={highlighted}
      onHighlight={onHighlight}
      inputActive={inputActive}
      onBack={onBack}
      onShowSelected={() => setShowSelected(true)}
      onExport={() => onExport({
        stem: 'comparison',
        rows,
        formats: ['tsv', 'csv'],
      })}
    />
  );
}

function AllRowsPage({
  comparison,
  rows,
  exportState,
  formatDateTime,
  highlighted,
  onHighlight,
  inputActive,
  onBack,
  onShowSelected,
  onExport,
}: {
  comparison: RunComparison;
  rows: readonly ComparisonRow[];
  exportState?: ExportState;
  formatDateTime: (value: string) => string;
  highlighted: ReadonlySet<string>;
  onHighlight: (highlighted: ReadonlySet<string>) => void;
  inputActive: boolean;
  onBack: () => void;
  onShowSelected: () => void;
  onExport: () => void;
}): React.JSX.Element {
  const [cursor, setCursor] = useState(0);
  const cursorRef = useRef<DOMElement>(null);
  const viewport = useViewport([comparison, exportState, highlighted]);
  const index = Math.min(cursor, rows.length - 1);
  const exporting = exportState?.state === 'exporting';
  const firstOfGroup = index === 0 || rows[index - 1]!.group !== rows[index]!.group;

  // Keeps the cursor row in view: with its group's heading above its first row, and the inputs
  // above the first row of all.
  const {contentRef, setOffset, visibleRows, offset} = viewport;
  useLayoutEffect(() => {
    if (!cursorRef.current || !contentRef.current) {
      return;
    }
    const row = measureElement(cursorRef.current);
    const top = row.y - measureElement(contentRef.current).y;
    const bottom = top + row.height;
    const context = index === 0 ? 0 : Math.max(0, top - (firstOfGroup ? groupHeadLines : 0));
    // The least scrolling that shows the row; then its context above, where both fit.
    let next = offset;
    if (bottom > next + visibleRows) {
      next = bottom - visibleRows;
    }
    if (top < next) {
      next = top;
    }
    if (context < next && bottom - context <= visibleRows) {
      next = context;
    }
    if (next !== offset) {
      setOffset(next);
    }
  }, [index, firstOfGroup, offset, visibleRows, viewport.contentHeight, viewport.columns, contentRef, setOffset]);

  useInput((input, key) => {
    const next = stepSelection(key, {index, count: rows.length, pageSize: visibleRows});
    if (next !== undefined) {
      setCursor(next);
    } else if (key.return || input === ' ') {
      const id = rows[index]!.id;
      const changed = new Set(highlighted);
      if (changed.has(id)) {
        changed.delete(id);
      } else {
        changed.add(id);
      }
      onHighlight(changed);
    } else if (input === 's' && highlighted.size > 0) {
      onShowSelected();
    } else if (exporting) {
      return;
    } else if (key.escape) {
      onBack();
    } else if (input === 'e') {
      onExport();
    }
  }, {isActive: inputActive});

  const {runs} = comparison;
  const inputs = runs.map((_run, runIndex) => inputRows(comparison, runIndex));
  const labelWidth = parameterLabelWidth(inputs.flat());
  // The cursor marker and checkbox have a column of their own, so a wrapped label stays aligned.
  const header = ['', 'Metric', ...runs.map(run => runLabel(run))];
  const align = ['left' as const, 'left' as const, ...runs.map(() => 'right' as const)];
  const cells = rows.map(row => valueCells(row, formatDateTime));
  // Every group's columns are sized from all rows but the machine's, so they line up and the long
  // machine text wraps instead of widening every run's column.
  const widthRows = rows.flatMap((row, rowIndex) => row.id === 'machine' ? [] : [['› [x]', '', ...cells[rowIndex]!]]);
  const groups = [...new Set(rows.map(row => row.group))];
  const differentReferences = comparison.marks.some(mark => mark.referenceDiffers);
  return (
    <Page
      title="Compare runs"
      detail={`${String(runs.length)} runs`}
      shortcuts={[
        '↑/↓ — Select',
        viewport.maximumOffset > 0 && 'PageUp/PageDown (or fn + ↑/↓) — Page',
        'Enter/Space — Highlight',
        highlighted.size > 0 && `s — Highlighted rows (${String(highlighted.size)})`,
        !exporting && 'e — Export',
      ]}
      back={exporting ? false : 'Back to selection'}
      onChromeHeight={viewport.onChromeHeight}
    >
      <StatusBox statusRef={viewport.statusRef} exportState={exportState} />
      <Viewport viewport={viewport}>
        <Section title="Inputs" marginTop={0}>
          {runs.map((run, runIndex) => (
            <Section key={run.directory} title={runIndex === 0 ? `${runLabel(run)} (baseline)` : runLabel(run)}>
              <ParameterList rows={inputs[runIndex]!} inputActive={false} labelWidth={labelWidth} />
            </Section>
          ))}
          {differentReferences ? (
            <Box marginTop={1}>
              <Text color={mutedColor} wrap="wrap">
                With different references, differences can come from the reference assembly, its annotation version, or the provider's gene models.
              </Text>
            </Box>
          ) : null}
        </Section>
        {groups.map(group => {
          const groupRows = rows.flatMap((row, rowIndex) => row.group === group ? [rowIndex] : []);
          const cursorInGroup = groupRows.indexOf(index);
          return (
            <Section key={group} title={metricGroupTitles[group]}>
              <Box marginTop={1} flexDirection="column">
                <Table
                  header={header}
                  rows={groupRows.map(rowIndex => {
                    const row = rows[rowIndex]!;
                    const checked = highlighted.has(row.id);
                    const rowCells = [
                      `${rowIndex === index ? '›' : ' '} ${checked ? '[x]' : '[ ]'}`,
                      row.label,
                      ...cells[rowIndex]!,
                    ];
                    return checked ? boldCells(rowCells) : rowCells;
                  })}
                  widthRows={widthRows}
                  align={align}
                  fillColumn={1}
                  currentRow={cursorInGroup >= 0 ? {
                    index: cursorInGroup,
                    ref: cursorRef,
                  } : undefined}
                />
              </Box>
            </Section>
          );
        })}
      </Viewport>
    </Page>
  );
}

/** The highlighted rows as one table, labeled by group, with one export per file format. */
function SelectedRowsPage({comparison, rows, exportState, formatDateTime, inputActive, onBack, onExport}: {
  comparison: RunComparison;
  rows: readonly ComparisonRow[];
  exportState?: ExportState;
  formatDateTime: (value: string) => string;
  inputActive: boolean;
  onBack: () => void;
  onExport: (format: TableFormat) => void;
}): React.JSX.Element {
  const viewport = useViewport([comparison, rows, exportState]);
  const exporting = exportState?.state === 'exporting';
  const scrollBy = (delta: number): void => {
    viewport.setOffset(Math.max(0, Math.min(viewport.maximumOffset, viewport.offset + delta)));
  };
  useInput((input, key) => {
    if (key.upArrow) {
      scrollBy(-1);
    } else if (key.downArrow) {
      scrollBy(1);
    } else if (key.pageUp) {
      scrollBy(-viewport.visibleRows);
    } else if (key.pageDown) {
      scrollBy(viewport.visibleRows);
    } else if (exporting) {
      return;
    } else if (key.escape) {
      onBack();
    } else {
      const format = tableFormats.find(candidate => candidate.key === input);
      if (format) {
        onExport(format.format);
      }
    }
  }, {isActive: inputActive});
  const {runs} = comparison;
  return (
    <Page
      title="Compare runs"
      detail="Highlighted rows"
      shortcuts={[
        viewport.maximumOffset > 0 && '↑/↓ — Scroll',
        viewport.maximumOffset > 0 && 'PageUp/PageDown (or fn + ↑/↓) — Page',
        ...tableFormats.map(format => !exporting && `${format.key} — Export ${format.label}`),
      ]}
      back={exporting ? false : 'Back to comparison'}
      onChromeHeight={viewport.onChromeHeight}
    >
      <StatusBox statusRef={viewport.statusRef} exportState={exportState} />
      <Viewport viewport={viewport}>
        <Table
          header={['Metric', ...runs.map(run => runLabel(run))]}
          rows={rows.map(row => [`${metricGroupTitles[row.group]} · ${row.label}`, ...valueCells(row, formatDateTime)])}
          align={['left', ...runs.map(() => 'right' as const)]}
          fillColumn={0}
        />
      </Viewport>
    </Page>
  );
}
