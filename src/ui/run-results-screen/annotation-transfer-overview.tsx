import React, {useLayoutEffect, useRef} from 'react';
import {accessionSources} from '../../accessions/api.js';
import {Box, Text, measureElement, useInput, useWindowSize, type DOMElement} from 'ink';
import type {AnnotationTransferConfiguration, TargetInput} from '../../workflows/annotation-transfer/configuration.js';
import type {AnnotationTransferResult} from '../../workflows/annotation-transfer/results.js';
import {reasonLabels, reviewReasons, type ProteinFilter} from '../../workflows/annotation-transfer/proteins.js';
import {Section} from '../components/section.js';
import {stepSelection, selectableTableHeaderLines} from '../components/selectable-list.js';
import {Table} from '../components/table.js';
import {ProteinSummary} from './protein-review.js';

export type AnnotationOverviewDestination =
  | {
    tab: 'transfer' | 'validation';
  }
  | {
    tab: 'proteins';
    filter: ProteinFilter;
  };

type Investigation = {
  label: string;
  count: number;
  destination: AnnotationOverviewDestination;
};

function inputRow(label: string, input: TargetInput, localPath?: string): string[] {
  return input.source === 'local'
    ? [label, 'Local file', localPath ?? input.fasta]
    : [label, accessionSources.getProvider(input.reference.source).label, input.reference.id];
}

/** A summary of persisted results, with explicit routes into their supporting evidence. */
export function AnnotationTransferOverview({result, configuration, outcome, visibleRows, inputActive, selectedIndex, onOpen, onSelect}: {
  result: AnnotationTransferResult;
  configuration: AnnotationTransferConfiguration;
  outcome: React.ReactNode;
  visibleRows: number;
  inputActive: boolean;
  selectedIndex: number;
  onOpen: (destination: AnnotationOverviewDestination) => void;
  /** Reveal the selected row while the page keys remain free to scroll the full summary. */
  onSelect: (index: number, line: number) => void;
}): React.JSX.Element {
  const {columns} = useWindowSize();
  const {transfer, proteins, validation} = result;
  const summaryRef = useRef<DOMElement>(null);
  const introRef = useRef<DOMElement>(null);
  const navigated = useRef(false);
  const select = (index: number): void => {
    // Summary, section margin/heading, intro, table margin/header, then the selected row.
    const line = (summaryRef.current ? measureElement(summaryRef.current).height : 0) + 2 +
      (introRef.current ? measureElement(introRef.current).height : 0) + 1 + selectableTableHeaderLines + index;
    onSelect(index, line);
  };
  useLayoutEffect(() => {
    if (navigated.current) {
      select(selectedIndex);
    }
  }, [visibleRows, columns]);
  const investigations: Investigation[] = [
    {
      label: 'Transfer coverage and methods',
      count: transfer.referenceFeatures,
      destination: {
        tab: 'transfer',
      },
    },
    {
      label: 'All assessed coding genes',
      count: proteins.ratedGenes,
      destination: {
        tab: 'proteins',
        filter: 'all',
      },
    },
    ...reviewReasons.map(reason => ({
      label: reasonLabels[reason],
      count: proteins.genesByReviewReason[reason],
      destination: {
        tab: 'proteins' as const,
        filter: reason,
      },
    })),
    {
      label: 'Unverified protein evidence',
      count: proteins.genesByMatch.unverified,
      destination: {
        tab: 'proteins',
        filter: 'unverified',
      },
    },
    {
      label: 'Structural errors and warnings',
      count: validation.errors + validation.warnings,
      destination: {
        tab: 'validation',
      },
    },
  ];
  useInput((_input, key) => {
    if (key.return) {
      onOpen(investigations[selectedIndex]!.destination);
    } else if (key.upArrow || key.downArrow) {
      const next = stepSelection(key, {
        index: selectedIndex,
        count: investigations.length,
        pageSize: 1,
      });
      if (next !== undefined) {
        navigated.current = true;
        select(next);
      }
    }
  }, {
    isActive: inputActive,
  });
  const reference = configuration.inputs.reference;
  return (
    <Box flexDirection="column">
      <Box ref={summaryRef} flexDirection="column">
        <Section title="Run outcome" marginTop={0}>
          <Box marginTop={1} flexDirection="column">
            <Table
              header={['Input', 'SourceDB', 'Name']}
              rows={[
                inputRow('Reference genome', reference),
                inputRow('Reference annotation', reference, reference.source === 'local' ? reference.gff3 : undefined),
                inputRow('Target genome', configuration.inputs.target),
              ]}
            />
          </Box>
          {outcome}
          {result.executionHealth ? (
            <Text color={result.executionHealth.status === 'degraded' ? 'red' : result.executionHealth.status === 'unknown' ? 'yellow' : undefined}>
              {result.executionHealth.explanation}
            </Text>
          ) : null}
          {validation.status === 'failed' ? <Text color="red">Do not use the annotation downstream until structural errors are resolved.</Text> : null}
        </Section>
        <Section title="Transfer outcome">
          <Text>Mapped: {String(transfer.mappedFeatures)} / {String(transfer.referenceFeatures)} selected reference features ({(transfer.mappingFraction * 100).toFixed(1)}%)</Text>
          <Text>Unmapped: {String(transfer.unmappedFeatures)} reference features</Text>
          <Text>Additional target copies: {String(transfer.extraCopies)} across {String(transfer.featuresWithExtraCopies)} reference features</Text>
        </Section>
        <Section title="Protein outcome">
          <Box marginTop={1} flexDirection="column">
            {result.status === 'assessment-incomplete'
              ? <Text color="red">Assessment refresh incomplete; protein groups are unavailable until an explicit retry finishes.</Text>
              : <ProteinSummary proteins={proteins} />}
          </Box>
          <Text>{String(proteins.ratedGenes)} reference coding genes assessed · primary copies only; additional copies are not rated.</Text>
          <Text>Predicted protein similarity is not biological validation. Needs review means automatically flagged, not human review progress.</Text>
        </Section>
      </Box>
      <Section title="Where to look next">
        <Box ref={introRef} flexDirection="column">
          <Text>Review reasons overlap; their counts must not be added together. Enter opens the selected detail.</Text>
        </Box>
        <Box marginTop={1} flexDirection="column">
          <Table
            header={['Finding', 'Count', 'Details']}
            maximumLeadingColumnWidth={48}
            rows={investigations.map(item => [item.label, String(item.count), item.destination.tab === 'proteins' ? 'Proteins → gene details → sequences / genome' : item.destination.tab === 'transfer' ? 'Transfer' : 'Validation'])}
            selectedRow={selectedIndex}
            align={['left', 'right', 'left']}
          />
        </Box>
      </Section>
    </Box>
  );
}
