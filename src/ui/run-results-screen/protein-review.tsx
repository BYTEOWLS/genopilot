import React, {useEffect, useState} from 'react';
import {Alert} from '@inkjs/ui';
import {Box, Text} from 'ink';
import type {AnnotationTransferResult} from '../../workflows/annotation-transfer/results.js';
import {readReviewState, verdictLabels, type ReviewState} from '../../workflows/annotation-transfer/review-decisions.js';
import {
  categoryLabels,
  filteredGenes,
  geneLocus,
  identityText,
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
import {formatPercent} from '../../percent.js';

const filterLabels: Record<ProteinFilter, string> = {
  problems: 'any problem',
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

const columns = ['Reference gene', 'Target position', 'Category', 'Identity', 'Verdict', 'Reasons'];

/**
 * Lines of the Proteins tab above its gene table: the summary table (header, rule, six rows), a
 * margin, the filter table (header, rule, one row per filter), and a margin. An unreadable review
 * decision adds its line and margin.
 */
const headerLines = 8 + 1 + 2 + proteinFilters.length + 1;

function verdictText(verdict: keyof typeof verdictLabels | undefined): string {
  return verdict ? verdictLabels[verdict] : '—';
}

/** The rated genes in four disjoint groups, their total, and the identity minimum: group, genes, share, meaning. */
function summaryTableRows(proteins: NonNullable<AnnotationTransferResult['proteins']>): string[][] {
  const share = (count: number): string => proteins.ratedGenes === 0 ? '—' : formatPercent(count / proteins.ratedGenes);
  const {exactMatch, nearMatch, needsReview, unverified} = proteins.genesByMatch;
  return [
    ['Exact match', exactMatch.toLocaleString('en-US'), share(exactMatch), 'all primary coding proteins literally identical, including stops'],
    [`Near match (≥ ${String(proteins.minimumProteinIdentityPercent)}%)`, nearMatch.toLocaleString('en-US'), share(nearMatch), 'different exported protein, not listed for review'],
    ['Needs review', needsReview.toLocaleString('en-US'), share(needsReview), 'listed below with their reasons'],
    ['Unverified', unverified.toLocaleString('en-US'), share(unverified), 'incomplete or unsupported sequence evidence; independent review reasons take precedence'],
    ['Coding genes rated', proteins.ratedGenes.toLocaleString('en-US'), '', 'the four groups together; primary copies only, additional copies are not rated'],
    ['Minimum protein identity', `${String(proteins.minimumProteinIdentityPercent)}%`, '', 'run parameter: a gene below it is listed with the reason below threshold'],
  ];
}

/** The same persisted protein outcomes on Overview and the gene list. */
export function ProteinSummary({proteins}: {
  proteins: AnnotationTransferResult['proteins'];
}): React.JSX.Element {
  return <Table header={['Summary', 'Genes', 'Share', 'Meaning']} rows={summaryTableRows(proteins)} align={['left', 'right', 'right']} />;
}

/** The Proteins list owns filtering/selection; its parent opens the selected gene's detail page. */
export function useProteinReview({result, active, runDirectory, readGenes = readReviewGenes, readReview = readReviewState}: {
  result?: AnnotationTransferResult;
  /** Whether the Proteins tab is shown. */
  active: boolean;
  runDirectory: string;
  readGenes?: typeof readReviewGenes;
  readReview?: typeof readReviewState;
}) {
  const [genes, setGenes] = useState<ProteinsState>();
  const [review, setReview] = useState<ReviewState | {error: string}>();
  const [reviewVersion, setReviewVersion] = useState(0);
  const [filter, setFilter] = useState<ProteinFilter>('problems');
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

  // Saved verdicts are read with the table and again after each saved mark.
  useEffect(() => {
    if (!table) {
      setReview(undefined);
      return;
    }
    const controller = new AbortController();
    readReview(runDirectory, controller.signal).then(
      value => {
        if (!controller.signal.aborted) {
          setReview(value);
        }
      },
      error => {
        if (!controller.signal.aborted) {
          setReview({error: error instanceof Error ? error.message : String(error)});
        }
      },
    );
    return () => controller.abort();
  }, [table, runDirectory, result?.generatedAt, reviewVersion, readReview]);
  const verdicts = review && 'ratingSha256' in review ? review.latest?.genes : undefined;

  const listed = genes?.state === 'ready' ? filteredGenes(genes.genes, filter) : [];
  const selected = listed[Math.min(index, listed.length - 1)];

  /** Moves the selection by `step` within the listed genes; false at either end. */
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
    const filterCount = (item: ProteinFilter): number => {
      if (item === 'all') {
        return genes.genes.length;
      }
      if (item === 'problems') {
        return proteins.genesByMatch.needsReview + proteins.genesByMatch.unverified;
      }
      if (item === 'unverified') {
        return proteins.genesByMatch.unverified;
      }
      return proteins.genesByReviewReason[item];
    };
    const reviewError = review && 'error' in review ? review.error : undefined;
    return (
      <Box flexDirection="column">
        <ProteinSummary proteins={proteins} />
        {reviewError ? <Box marginTop={1}>
          <Text color="yellow" wrap="truncate">Verdicts cannot be read: {sanitizeTerminalText(reviewError)}</Text>
        </Box> : null}
        <Box marginTop={1}>
          <Table header={['Showing · f — next', 'Genes']} align={['left', 'right']} selectedRow={proteinFilters.indexOf(filter)}
            rows={proteinFilters.map(item => [filterLabels[item], filterCount(item).toLocaleString('en-US')])} />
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
                verdictText(verdicts?.get(gene.referenceId)?.verdict),
                gene.reasons.map(reason => reasonLabels[reason]).join(', '),
              ])}
              selectedIndex={index}
              onSelect={setIndex}
              active={inputActive && active}
              height={Math.max(1, visibleRows - headerLines - (reviewError ? 2 : 0))}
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
    /** The selected gene's position in the listed genes, from 1, and the filter that lists them. */
    position: selected ? {
      index: Math.min(index, listed.length - 1) + 1,
      count: listed.length,
      filter: filterLabels[filter],
    } : undefined,
    /** The gene before or after the selected one in the list, if any. */
    adjacent: (step: -1 | 1): ReviewGene | undefined => listed[Math.min(index, listed.length - 1) + step],
    /** The saved verdicts and the current rating's checksum; `error` when the decision cannot be read. */
    review,
    verdicts,
    reloadReview: (): void => setReviewVersion(current => current + 1),
    /** The listed genes in review order, and the selected one, which the genome view follows. */
    listed,
    selected,
    select,
    filter,
    /** Whether the tab shows a list the arrow keys move through, rather than scrolled content. */
    listing,
    shortcuts,
    state: genes,
  };
}

