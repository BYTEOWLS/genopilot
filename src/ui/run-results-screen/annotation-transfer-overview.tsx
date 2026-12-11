import React from 'react';
import {accessionSources} from '../../accessions/api.js';
import {Box, Text} from 'ink';
import type {AnnotationTransferConfiguration, TargetInput} from '../../workflows/annotation-transfer/configuration.js';
import type {AnnotationTransferResult} from '../../workflows/annotation-transfer/results.js';
import {Section} from '../components/section.js';
import {Table} from '../components/table.js';
import {ProteinSummary} from './protein-review.js';
import {formatPercent} from '../../percent.js';

function inputRow(label: string, input: TargetInput, localPath?: string): string[] {
  return input.source === 'local'
    ? [label, 'Local file', localPath ?? input.fasta]
    : [label, accessionSources.getProvider(input.reference.source).label, input.reference.id];
}

/** A summary of persisted results; the other tabs hold their supporting evidence. */
export function AnnotationTransferOverview({result, configuration, outcome}: {
  result: AnnotationTransferResult;
  configuration: AnnotationTransferConfiguration;
  outcome: React.ReactNode;
}): React.JSX.Element {
  const {transfer, proteins, validation} = result;
  const reference = configuration.inputs.reference;
  return (
    <Box flexDirection="column">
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
        <Text>Mapped: {String(transfer.mappedFeatures)} / {String(transfer.referenceFeatures)} selected reference features ({formatPercent(transfer.mappingFraction)})</Text>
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
  );
}
