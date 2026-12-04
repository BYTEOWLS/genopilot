import React, {useEffect, useState} from 'react';
import {Alert} from '@inkjs/ui';
import {Box, Text} from 'ink';
import type {AnnotationTransferResult} from '../../workflows/annotation-transfer/results.js';
import {
  categoryLabels,
  filteredGenes,
  geneLocus,
  identityText,
  proteinCategories,
  proteinFilters,
  readReviewGenes,
  reasonLabels,
  type ProteinFilter,
  type ReviewGene,
} from '../../workflows/annotation-transfer/proteins.js';
import {Table} from '../components/table.js';
import type {Shortcut} from '../components/page.js';
import {isListKey, SelectableTable} from '../components/selectable-list.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {mutedColor} from '../theme.js';

const filterLabels: Record<ProteinFilter, string> = {
  all: 'all coding genes',
  unverified: 'unverified proteins',
  ...reasonLabels,
};

/** The genes listed for review as the Proteins tab loads them, on demand. */
export type ProteinsState =
  | {state: 'loading'}
  | {state: 'ready'; genes: ReviewGene[]}
  | {state: 'failed'; message: string};

type Key = {upArrow: boolean; downArrow: boolean; pageUp: boolean; pageDown: boolean; return: boolean; escape: boolean};

const columns = ['Reference gene', 'Target position', 'Category', 'Identity', 'Reasons'];

/**
 * Lines of the Proteins tab above its gene table: the summary table (header, rule, four rows), a
 * margin, the counts, and the filter line and the table, each with its margin.
 */
const headerLines = 11;

/** The rated genes in four disjoint groups: group, genes, share, meaning. */
function summaryTableRows(proteins: NonNullable<AnnotationTransferResult['proteins']>): string[][] {
  const share = (count: number): string => proteins.ratedGenes === 0 ? '—' : `${(count / proteins.ratedGenes * 100).toFixed(1)}%`;
  const {exactMatch, nearMatch, needsReview, unverified} = proteins.genesByMatch;
  return [
    ['Exact match', exactMatch.toLocaleString('en-US'), share(exactMatch), 'all primary coding proteins literally identical, including stops'],
    [`Near match (≥ ${String(proteins.minimumProteinIdentityPercent)}%)`, nearMatch.toLocaleString('en-US'), share(nearMatch), 'different exported protein, not listed for review'],
    ['Needs review', needsReview.toLocaleString('en-US'), share(needsReview), 'listed below with their reasons'],
    ['Unverified', unverified.toLocaleString('en-US'), share(unverified), 'incomplete or unsupported sequence evidence; independent review reasons take precedence'],
  ];
}

/** The same persisted protein outcomes on Overview and the gene list. */
export function ProteinSummary({proteins}: {
  proteins: AnnotationTransferResult['proteins'];
}): React.JSX.Element {
  return <Table header={['Summary', 'Genes', 'Share', 'Meaning']} rows={summaryTableRows(proteins)} align={['left', 'right', 'right']} />;
}

/** The Proteins list owns filtering/selection; its parent opens the selected gene's detail page. */
export function useProteinReview({result, active, readGenes = readReviewGenes}: {
  result?: AnnotationTransferResult;
  /** Whether the Proteins tab is shown. */
  active: boolean;
  readGenes?: typeof readReviewGenes;
}) {
  const [genes, setGenes] = useState<ProteinsState>();
  const [filter, setFilter] = useState<ProteinFilter>('all');
  const [index, setIndex] = useState(0);
  const [detail, setDetail] = useState(false);
  const table = result?.status !== 'assessment-incomplete' && result?.reports.feature_transfer?.available ? result.reports.feature_transfer.absolutePath : undefined;

  // The table is read once, when the result is shown, so the genome view's Proteins choice has the list too.
  useEffect(() => {
    if (!table) {
      setGenes(undefined);
      return;
    }
    const controller = new AbortController();
    setGenes({state: 'loading'});
    readGenes({path: table, signal: controller.signal}).then(
      value => {
        if (!controller.signal.aborted) {
          setGenes({
            state: 'ready',
            genes: value,
          });
        }
      },
      error => {
        if (!controller.signal.aborted) {
          setGenes({state: 'failed', message: error instanceof Error ? error.message : String(error)});
        }
      },
    );
    return () => {
      controller.abort();
      setGenes(current => current?.state === 'loading' ? undefined : current);
    };
  }, [table, result?.generatedAt]);

  const listed = genes?.state === 'ready' ? filteredGenes(genes.genes, filter) : [];
  const selected = listed[Math.min(index, listed.length - 1)];

  /** Selects a listed gene by its reference ID, as the genome view's previous and next do. */
  const select = (referenceId: string): void => {
    const found = listed.findIndex(gene => gene.referenceId === referenceId);
    if (found >= 0) {
      setIndex(found);
    }
  };

  /** Handles a key; false when it is the screen's to handle. */
  const handleInput = (input: string, key: Key): boolean => {
    if (!active) {
      return false;
    }
    if (detail) {
      return true;
    }
    if (input === 'f' && genes?.state === 'ready') {
      setFilter(proteinFilters[(proteinFilters.indexOf(filter) + 1) % proteinFilters.length]!);
      setIndex(0);
      return true;
    }
    // The gene list moves its selection itself; the screen must not also scroll.
    if (genes?.state === 'ready' && isListKey(key)) {
      return true;
    }
    if (listed.length > 0 && key.return) {
      setIndex(Math.min(index, listed.length - 1));
      setDetail(true);
      return true;
    }
    return false;
  };

  /** The tab's content in `visibleRows` lines; the gene list takes its keys while `inputActive`. */
  const element = (visibleRows: number, inputActive: boolean): React.JSX.Element => {
    if (!result) {
      return <></>;
    }
    const proteins = result.proteins;
    if (result.status === 'assessment-incomplete') {
      return <Alert variant="error">Assessment refresh is incomplete. Retry it from Run Details before interpreting protein groups.</Alert>;
    }
    if (!table) {
      return <Alert variant="warning">The per-feature transfer table is missing, so the genes to review cannot be listed.</Alert>;
    }
    if (!genes || genes.state === 'loading') {
      return <Text>Reading the genes to review…</Text>;
    }
    if (genes.state === 'failed') {
      return <Alert variant="warning">The genes to review cannot be read: {sanitizeTerminalText(genes.message)}</Alert>;
    }
    const categories = proteinCategories.map(category => `${categoryLabels[category]} ${String(proteins.genesByCategory[category])}`);
    const counts = proteinFilters.map(item => `${filterLabels[item]} ${String(item === 'all' ? genes.genes.length : item === 'unverified' ? proteins.genesByMatch.unverified : proteins.genesByReviewReason[item])}`);
    return (
      <Box flexDirection="column">
        <ProteinSummary proteins={proteins} />
        <Box marginTop={1} />
        <Text wrap="truncate">
          {String(proteins.ratedGenes)} coding genes rated · minimum protein identity {String(proteins.minimumProteinIdentityPercent)}%
          <Text color={mutedColor}> ({categories.join(' · ')})</Text>
        </Text>
        <Box marginTop={1}>
          <Text wrap="truncate">
            Showing <Text bold>{filterLabels[filter]}</Text>
            <Text color={mutedColor}> ({counts.join(' · ')})</Text>
          </Text>
        </Box>
        <Box marginTop={1} flexDirection="column">
          {listed.length === 0 ? (
            <Text color={mutedColor}>No gene is listed with this reason.</Text>
          ) : (
            <SelectableTable
              header={columns}
              rows={listed.map(gene => [
                sanitizeTerminalText(gene.referenceId),
                sanitizeTerminalText(geneLocus(gene)),
                categoryLabels[gene.category],
                identityText(gene),
                gene.reasons.map(reason => reasonLabels[reason]).join(', '),
              ])}
              selectedIndex={index}
              onSelect={setIndex}
              active={inputActive && active}
              height={Math.max(1, visibleRows - headerLines)}
              noun="genes"
              align={['left', 'left', 'left', 'right']}
            />
          )}
        </Box>
      </Box>
    );
  };

  const listing = active && genes?.state === 'ready' && !detail;
  const shortcuts: Shortcut[] = [
    listing && 'f — Filter',
    listing && listed.length > 0 && 'Enter — Gene details',
  ];
  return {
    handleInput,
    element,
    detail: active && detail ? selected : undefined,
    closeDetail: (): void => setDetail(false),
    /** The listed genes in review order, and the selected one, which the genome view follows. */
    listed,
    selected,
    select,
    filter,
    openFilter: (next: ProteinFilter): void => {
      setFilter(next);
      setIndex(0);
      setDetail(false);
    },
    /** Whether the tab shows a list the arrow keys move through, rather than scrolled content. */
    listing,
    shortcuts,
    state: genes,
  };
}

