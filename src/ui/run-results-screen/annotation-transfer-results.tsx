import React, {useMemo, useState} from 'react';
import type {AnnotationTransferConfiguration} from '../../workflows/annotation-transfer/configuration.js';
import {annotationTransferInputFiles, type AnnotationTransferInputFiles} from '../../workflows/annotation-transfer/input-files.js';
import {AnnotationTransferOverview, type AnnotationOverviewDestination} from './annotation-transfer-overview.js';
import {SelectableTable} from '../components/selectable-list.js';
import {Section} from '../components/section.js';
import {Box} from 'ink';
import type {AnnotationTransferResult, ResultPath,} from '../../workflows/annotation-transfer/results.js';
import type {TabDefinition} from '../components/tabs.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {SectionList, type SectionListItem} from './section-list.js';

export type AnnotationTransferTabId = 'overview' | 'validation' | 'transfer' | 'evidence' | 'proteins' | 'files' | 'run' | 'citation';

export const annotationTransferTabs: readonly TabDefinition<AnnotationTransferTabId>[] = [
  {id: 'overview', label: 'Overview'},
  {id: 'transfer', label: 'Transfer'},
  {id: 'evidence', label: 'Model Evidence'},
  {id: 'proteins', label: 'Proteins'},
  {
    id: 'validation',
    label: 'Validation',
  },
  {id: 'files', label: 'Files'},
  {id: 'run', label: 'Run Details'},
  {id: 'citation', label: 'Citation'},
];

const validationColumns = ['Log Level', 'Message'];

export type ResultSection = {id: string; tab: AnnotationTransferTabId; title: string; items: SectionListItem[]};

const reportLabels: Record<string, string> = {
  feature_transfer: 'Per-feature transfer table (TSV)',
  sequence_evidence: 'Sequence evidence',
  aggregated_metrics: 'Metrics (JSON)',
  completion_summary: 'Completion summary (JSON)',
  validation: 'Validation report (JSON)',
  target_unresolved_bed: 'Target unresolved bases (BED)',
};

const evidenceLabels: Record<string, string> = {
  raw_gff3: 'Raw LiftOn GFF3',
  lifton_diagnostics: 'LiftOn output directory',
  run_manifest: 'LiftOn run manifest',
  completeness_by_feature_type: 'LiftOn completeness by feature type',
  mapped_features: 'LiftOn mapped features',
  mapped_transcripts: 'LiftOn mapped transcripts',
  unmapped_features: 'LiftOn unmapped features',
  extra_copy_features: 'LiftOn extra-copy features',
  selected_feature_types: 'LiftOn selected feature types',
};

function countMap(values: Record<string, number>): string {
  const entries = Object.entries(values).sort(([left], [right]) => left.localeCompare(right));
  return entries.length === 0
    ? 'none'
    : entries.map(([key, value]) => `${sanitizeTerminalText(key)}: ${String(value)}`).join(', ');
}

function identitySummary(
  value: AnnotationTransferResult['transfer']['dnaIdentityByTranscriptModel'],
): string {
  if (value.count === 0) {
    return `unavailable (${sanitizeTerminalText(value.unavailableReason ?? 'no transcript models')})`;
  }
  return `${String(value.count)} transcript models; min ${(value.minimum! * 100).toFixed(1)}%, mean ${(value.mean! * 100).toFixed(1)}%, max ${(value.maximum! * 100).toFixed(1)}%`;
}

function resultPathItem(id: string, label: string, value: ResultPath): SectionListItem {
  return {
    id,
    label,
    value: `${sanitizeTerminalText(value.path)}${value.available ? '' : ' (missing)'}`,
    color: value.available ? undefined : 'yellow',
  };
}

function pathItems(
    idPrefix: string,
    labels: Record<string, string>,
    paths: Record<string, ResultPath | undefined>,
): SectionListItem[] {
  return Object.entries(labels).flatMap(([key, label]) => {
    const value = paths[key];
    return value ? [resultPathItem(`${idPrefix}.${key}`, label, value)] : [];
  });
}

function inputFileItems(files: AnnotationTransferInputFiles): SectionListItem[] {
  const labels: Record<keyof AnnotationTransferInputFiles, string> = {
    reference_fasta: 'Reference genome FASTA',
    reference_gff3: 'Reference annotation GFF3',
    target_fasta: 'Target genome FASTA',
  };
  return (Object.keys(labels) as (keyof AnnotationTransferInputFiles)[]).flatMap(key => {
    const file = files[key];
    return [
      resultPathItem(`input.${key}.run`, `${labels[key]} (run copy)`, file.runCopy),
      ...(file.source ? [resultPathItem(`input.${key}.source`, `${labels[key]} (original source)`, file.source)] : []),
    ];
  });
}

function unresolvedBasesItem(value: AnnotationTransferResult['proteins']['unresolvedTargetBases']): SectionListItem {
  const total = value.n + value.other;
  return {id: 'proteins.unresolved_target_bases', label: 'Target bases that are not A, C, G, or T',
    value: total === 0 ? 'none' : `${value.n.toLocaleString('en-US')} N, ${value.other.toLocaleString('en-US')} other codes; genes containing them are listed for review`,
    color: total > 0 ? 'yellow' : undefined};
}

/** Result items grouped into sections; item IDs are stable metric or path keys. */
function annotationTransferSections(result: AnnotationTransferResult): ResultSection[] {
  const transfer = result.transfer;
  return [
    {
      id: 'transfer',
      tab: 'transfer',
      title: 'Transfer',
      items: [
        {id: 'reference_features', label: 'Reference features selected for transfer', value: transfer.referenceFeatures},
        {id: 'reference_features_by_type', label: 'Selected reference features by type', value: countMap(transfer.referenceFeaturesByType)},
        {id: 'mapped_features', label: 'Mapped reference features', value: transfer.mappedFeatures},
        {id: 'unmapped_features', label: 'Unmapped reference features', value: transfer.unmappedFeatures},
        {id: 'mapping_fraction', label: 'Mapped share of selected reference features', value: `${(transfer.mappingFraction * 100).toFixed(1)}%`},
        {id: 'target_feature_copies', label: 'Target copies (primary and additional)', value: transfer.targetFeatureCopies},
        {id: 'features_with_extra_copies', label: 'Reference features with additional copies', value: transfer.featuresWithExtraCopies},
        {id: 'extra_copies', label: 'Additional target copies', value: transfer.extraCopies},
        {id: 'miniprot_rescues', label: 'Genes added by the miniprot rescue pass', value: transfer.miniprotRescues},
        {id: 'transfer_methods_by_target_copy', label: 'Target copies by transfer method', value: countMap(transfer.transferMethodsByTargetCopy)},
      ],
    },
    {
      id: 'model-evidence',
      tab: 'evidence',
      title: 'Model Evidence',
      items: [
        {
          id: 'changed_primary_protein_coding_features',
          label: 'Coding reference features with a protein change or loss in the primary copy',
          value: transfer.changedPrimaryProteinCodingFeatures,
        },
        {id: 'mutation_classifications_by_target_copy', label: 'Target copies by mutation class', value: countMap(transfer.mutationClassificationsByTargetCopy)},
        {id: 'dna_identity_by_transcript_model', label: 'DNA identity per transcript model', value: identitySummary(transfer.dnaIdentityByTranscriptModel)},
        {id: 'protein_identity_by_transcript_model', label: 'Protein identity per transcript model', value: identitySummary(transfer.proteinIdentityByTranscriptModel)},
      ],
    },
    {
      id: 'unresolved-bases',
      tab: 'evidence',
      title: 'Target Sequence',
      items: [unresolvedBasesItem(result.proteins.unresolvedTargetBases)],
    },
    {
      id: 'validation',
      tab: 'validation',
      title: 'Transferred GFF3 Structural Validation',
      items: [
        {id: 'validation.status', label: 'Status', value: result.validation.status, row: true},
        {id: 'validation.errors', label: 'Errors', value: result.validation.errors, row: true, color: result.validation.errors > 0 ? 'red' : undefined},
        {id: 'validation.warnings', label: 'Warnings', value: result.validation.warnings, row: true, color: result.validation.warnings > 0 ? 'yellow' : undefined},
        ...(result.validation.detailsUnavailable ? [{
          id: 'validation.details_unavailable',
          label: 'Details',
          value: result.validation.detailsUnavailable,
          color: 'yellow',
        }] : []),
      ],
    },
    {id: 'reports', tab: 'files', title: 'Generated Reports', items: pathItems('report', reportLabels, result.reports)},
    {id: 'evidence', tab: 'files', title: 'Source Evidence', items: pathItems('evidence', evidenceLabels, result.evidence)},
  ];
}

/**
 * The tab content of an annotation-transfer result; workflow-specific presentation only, all
 * scientific parsing stays in the result reader.
 */
export function AnnotationTransferResults({
  result,
  tab,
  overviewHeader,
  configuration,
  runDirectory,
  pathExists,
  onOpenOverview,
  overviewIndex,
  onSelectOverview,
  onRevealList,
  filesHeader,
  filesFooter,
  runDetails,
  citation,
  proteins,
  visibleRows,
  inputActive,
}: {
  result: AnnotationTransferResult;
  tab: AnnotationTransferTabId;
  /** Scientific status, missing evidence, and execution failures, without duplicate success messages. */
  overviewHeader: React.ReactNode;
  configuration: AnnotationTransferConfiguration;
  runDirectory: string;
  pathExists: (path: string) => boolean;
  onOpenOverview: (destination: AnnotationOverviewDestination) => void;
  overviewIndex: number;
  onSelectOverview: (index: number, line: number) => void;
  onRevealList: () => void;
  /** The run directory, shown above the reports. */
  filesHeader: React.ReactNode;
  /** The run's own files, shown below the source evidence. */
  filesFooter: React.ReactNode;
  /** The run's technical metadata, on a tab of its own. */
  runDetails: React.ReactNode;
  /** How to cite the run, on a tab of its own. */
  citation: React.ReactNode;
  /** The Proteins tab's rating and review list, owned by `useProteinReview`. */
  proteins: React.ReactNode;
  visibleRows: number;
  inputActive: boolean;
}): React.JSX.Element {
  const [validationIndex, setValidationIndex] = useState(0);
  const validationRows = useMemo(() => {
    return [
      ...(result.validation.errorMessages ?? []).map(message => ['Error', message]),
      ...(result.validation.warningMessages ?? []).map(message => ['Warning', message]),
    ];
  }, [result.validation]);
  return (
    <Box flexDirection="column">
      {tab === 'overview' ? (
        <AnnotationTransferOverview
          result={result}
          configuration={configuration}
          outcome={overviewHeader}
          visibleRows={visibleRows}
          inputActive={inputActive}
          onOpen={onOpenOverview}
          selectedIndex={overviewIndex}
          onSelect={onSelectOverview}
        />
      ) : null}
      {tab === 'files' ? (
        <>
          {filesHeader}
          <SectionList
            title="Input files"
            items={inputFileItems(annotationTransferInputFiles(configuration.inputs, runDirectory, pathExists))}
          />
        </>
      ) : null}
      {annotationTransferSections(result).filter(section => section.tab === tab).map((section, index) => (
        <SectionList key={section.id} title={section.title} items={section.items} marginTop={index === 0 && tab !== 'files' ? 0 : 1} />
      ))}
      {tab === 'validation' ? (
        <Section title="Structural validation findings">
          <Box marginTop={1} marginBottom={1} flexDirection="column">
            <SelectableTable
              header={validationColumns}
              rows={validationRows}
              selectedIndex={validationIndex}
              onSelect={index => {
                setValidationIndex(index);
                onRevealList();
              }}
              active={inputActive}
              height={Math.max(4, visibleRows - 13)}
              noun="findings"
            />
          </Box>
          {validationRows.length === 0 ? (
            <SectionList title="Validation" items={[{
              id: 'validation.details',
              label: 'Details',
              value: result.validation.detailsUnavailable ?? 'No structural validation findings.',
            }]} />
          ) : null}
        </Section>
      ) : null}
      {tab === 'files' ? filesFooter : null}
      {tab === 'proteins' ? proteins : null}
      {tab === 'run' ? (
        <>
          {result.executionHealth ? (
            <SectionList title="Transfer execution health" items={[
              {
                id: 'execution_health.status',
                label: 'Status',
                value: result.executionHealth.status,
                color: result.executionHealth.status === 'degraded' ? 'red' : undefined,
              },
              {
                id: 'execution_health.explanation',
                label: 'Evidence',
                value: result.executionHealth.explanation,
              },
              {
                id: 'execution_health.manifest',
                label: 'Failure records',
                value: result.evidence.run_manifest?.path ?? 'unavailable',
              },
            ]} marginTop={0} />
          ) : null}
          {runDetails}
        </>
      ) : null}
      {tab === 'citation' ? citation : null}
    </Box>
  );
}
