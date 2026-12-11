import React from 'react';
import {Box, Text, type DOMElement} from 'ink';
import {inlineText, type Inline} from '../../docs/markdown.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {InlineSpans} from './inline.js';

/** A cell: plain text, or Markdown inline spans such as `code` and bold. */
export type TableCell = string | readonly Inline[];

function cellText(cell: TableCell | undefined): string {
  return cell === undefined ? '' : typeof cell === 'string' ? cell : inlineText(cell);
}

/** The longest text of a column; a loop rather than a spread, so long lists stay within the stack. */
function columnWidth(title: TableCell | undefined, rows: readonly (readonly TableCell[])[], column: number): number {
  let width = cellText(title).length;
  for (const row of rows) {
    width = Math.max(width, cellText(row[column]).length);
  }
  return width;
}

/** Widest a leading column may grow, so the last column keeps room to wrap. */
const defaultMaximumLeadingColumnWidth = 30;

/** Width the last column claims before the columns share what is left. */
const minimumLastColumnWidth = 30;

/**
 * A table with a bold, underlined header. Leading columns are as wide as their longest cell, up to
 * a limit; the last column takes the remaining width and wraps, keeping its lines aligned. In a
 * narrow terminal all columns shrink and wrap.
 *
 * With `selectedRow`, the rows become a selectable list: every row is one line, truncated instead of
 * wrapped, and the selected one carries the `›` marker and bold text, so it is visible without color.
 *
 * `align` sets a column's alignment, such as `right` for numbers; columns are left-aligned by default.
 * `widthRows` sizes the columns from other rows than those shown, such as all rows of a paged list.
 *
 * With `fillColumn`, that column takes the free width and wraps; the columns before it keep their
 * width, and the columns after it keep theirs together at the end, such as labels with one value
 * column per item compared.
 */
export function Table({
  header,
  rows,
  selectedRow,
  align = [],
  widthRows = rows,
  maximumLeadingColumnWidth = defaultMaximumLeadingColumnWidth,
  fillColumn,
  currentRow,
}: {
  header: readonly TableCell[];
  rows: readonly (readonly TableCell[])[];
  selectedRow?: number;
  align?: readonly ('left' | 'right')[];
  widthRows?: readonly (readonly TableCell[])[];
  /** Increase the leading-column cap when a selectable table's labels need more room. */
  maximumLeadingColumnWidth?: number;
  fillColumn?: number;
  /**
   * With `fillColumn`, the row a cursor is on, shown in the selection colour; its `ref` lets the
   * page measure it, such as to keep it in view.
   */
  currentRow?: CurrentRow | undefined;
}): React.JSX.Element {
  const selectable = selectedRow !== undefined;
  if (fillColumn !== undefined) {
    return <FilledTable header={header} rows={rows} fillColumn={fillColumn} align={align} widthRows={widthRows} currentRow={currentRow} />;
  }
  const widths = header.slice(0, -1).map((title, column) =>
    Math.min(
      maximumLeadingColumnWidth,
      columnWidth(title, widthRows, column) + 2,
    ));
  // When a wrapping table does not fit, its leading columns give up width in proportion to their
  // size, so the last column keeps room to wrap instead of shrinking to a single character.
  const lastColumn = header.length - 1;
  const lastColumnBasis = Math.min(
    minimumLastColumnWidth,
    columnWidth(header[lastColumn], widthRows, lastColumn),
  );
  const renderRow = (cells: readonly TableCell[], bold: boolean, marker = ''): React.JSX.Element[] => header.map((_title, column) => {
    const cell = cells[column] ?? '';
    const text = (
      <Text bold={bold} wrap={selectable ? 'truncate-end' : 'wrap'}>
        {column === 0 && selectable ? marker : ''}
        {typeof cell === 'string' ? sanitizeTerminalText(cell) : <InlineSpans spans={cell} />}
      </Text>
    );
    const width = widths[column];
    const justifyContent = align[column] === 'right' ? 'flex-end' : undefined;
    return width === undefined ? (
      <Box key={column} flexGrow={1} flexShrink={selectable ? 1 : 0} flexBasis={selectable ? undefined : lastColumnBasis} justifyContent={justifyContent}>{text}</Box>
    ) : (
      // A selectable row is one truncated line, so its leading columns keep their width.
      <Box key={column} flexBasis={width + (column === 0 && selectable ? 2 : 0)} flexShrink={selectable ? 0 : 1} paddingRight={2} justifyContent={justifyContent}>{text}</Box>
    );
  });
  return (
    <Box flexDirection="column">
      <Box borderStyle="single" borderTop={false} borderLeft={false} borderRight={false}>
        {renderRow(header, true, '  ')}
      </Box>
      {rows.map((row, index) => (
        <Box key={index}>{renderRow(row, index === selectedRow, index === selectedRow ? '› ' : '  ')}</Box>
      ))}
    </Box>
  );
}

/** The `fillColumn` layout: fixed columns, a wrapping column that fills, then columns at the end. */
type CurrentRow = {
  index: number;
  ref?: React.RefObject<DOMElement | null>;
};

/** Colour of the row a cursor is on, as other lists show their selection. */
const currentRowColor = 'cyan';

function FilledTable({header, rows, fillColumn, align, widthRows, currentRow}: {
  header: readonly TableCell[];
  rows: readonly (readonly TableCell[])[];
  fillColumn: number;
  align: readonly ('left' | 'right')[];
  widthRows: readonly (readonly TableCell[])[];
  currentRow?: CurrentRow | undefined;
}): React.JSX.Element {
  const widths = header.map((title, column) => columnWidth(title, widthRows, column));
  const renderRow = (cells: readonly TableCell[], bold: boolean, current = false): React.JSX.Element[] => header.map((_title, column) => {
    const cell = cells[column] ?? '';
    const text = (
      <Text bold={bold} color={current ? currentRowColor : undefined} wrap="wrap">
        {typeof cell === 'string' ? sanitizeTerminalText(cell) : <InlineSpans spans={cell} />}
      </Text>
    );
    const justifyContent = align[column] === 'right' ? 'flex-end' : undefined;
    if (column < fillColumn) {
      return <Box key={column} flexShrink={0} flexBasis={widths[column]! + 1} paddingRight={1} justifyContent={justifyContent}>{text}</Box>;
    }
    // In a narrow terminal the fill column and those after it shrink and wrap, in proportion to their width.
    const after = column > fillColumn;
    return (
      <Box
        key={column}
        flexGrow={after ? 0 : 1}
        flexShrink={1}
        flexBasis={widths[column]! + (after ? 2 : 0)}
        paddingLeft={after ? 2 : 0}
        justifyContent={justifyContent}
      >
        {text}
      </Box>
    );
  });
  return (
    <Box flexDirection="column">
      <Box borderStyle="single" borderTop={false} borderLeft={false} borderRight={false}>
        {renderRow(header, true)}
      </Box>
      {rows.map((row, index) => (
        <Box key={index} ref={index === currentRow?.index ? currentRow.ref : undefined}>{renderRow(row, false, index === currentRow?.index)}</Box>
      ))}
    </Box>
  );
}
