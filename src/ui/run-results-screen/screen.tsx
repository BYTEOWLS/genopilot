import {existsSync} from 'node:fs';
import {basename, join, relative, resolve} from 'node:path';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Alert} from '@inkjs/ui';
import {Box, measureElement, Text, useInput, useWindowSize, type DOMElement} from 'ink';
import type {WorkflowManifest} from '../../workflows/manifest.js';
import {
  isAnnotationTransferResult,
  isReferenceConsensusResult,
  loadWorkflowResult,
  type LoadedWorkflowResult,
  type ResultShell,
} from '../../workflows/results.js';
import {executeSnakemakeRun, type SnakemakeRun} from '../../workflows/execution.js';
import {
  saveNextCohortDecision,
  type CohortDecisionDraft,
} from '../../workflows/reference-consensus/cohort-decision.js';
import {
  checkIterationDryRun,
  iterationName,
  iterationRules,
  prepareIterationRun,
} from '../../workflows/reference-consensus/iteration-run.js';
import {readCohortSites, siteFilters} from '../../workflows/reference-consensus/sites.js';
import type {ResultPath} from '../../workflows/annotation-transfer/results.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {
  AnnotationTransferResults,
  annotationTransferTabs,
  type AnnotationTransferTabId,
} from './annotation-transfer-results.js';
import {
  cohortSiteTables,
  consensusTabs,
  filteredSites,
  initialConsensusView,
  ReferenceConsensusResults,
  type ConsensusListField,
  type ConsensusView,
  type SitesState,
} from './reference-consensus-results.js';
import {CohortReviewScreen} from './cohort-review.js';
import {Page, type Shortcut} from '../components/page.js';
import {isListKey, selectableTableHeaderLines} from '../components/selectable-list.js';
import {MarkdownDocumentPage} from '../components/markdown-document-page.js';
import {Markdown} from '../components/markdown.js';
import {TabBar} from '../components/tabs.js';
import {readGeneralDocuments, readRunCitation, readWorkflowDocumentsById, runCitationPath, type Document, type DocumentsLoader} from '../../docs/documents.js';
import {
  WorkflowExecutionScreen,
  type WorkflowExecutionOutcome,
  type WorkflowRunExecutor,
} from '../new-run-screen/workflow-execution.js';
import type {ExistingRunMetadata} from '../../workflows/run-discovery.js';
import {formatLocalDateTime} from "../utils.js";
import {machineSummary} from '../../workflows/systems-check.js';
import {stageDurationRows, timingRows} from '../run-timing-rows.js';
import {SectionList, type SectionListItem} from "./section-list.js";
import {useGenomeSession} from '../../browser/use-genome-session.js';
import {browserUnavailableShortcut, browserViewShortcut, genoPilotSummary, runViewTitle} from '../../browser/contract.js';
import {documentView} from '../../browser/documents.js';
import {useTransferGenomeViews} from './transfer-genome-views.js';
import {useDerivedRewrites} from './derived-rewrites.js';
import {AssessmentRefreshScreen, type AssessmentRefresh} from './assessment-refresh.js';
import {supportsAssessmentRefresh} from '../../workflows/annotation-transfer/assessment-refresh.js';
import {Gff3ReplaceScreen} from '../gff3-replace-screen/screen.js';
import {useProteinReview} from './protein-review.js';
import {GeneDetailsScreen, readGenePage, type GeneChrome, type GenePage, type GeneTab} from './gene-details.js';
import {geneEvidenceReader} from '../../workflows/annotation-transfer/sequences.js';
import {readReviewGenes as defaultReadReviewGenes} from '../../workflows/annotation-transfer/proteins.js';
import {readReviewState as defaultReadReviewState, type saveGeneVerdict} from '../../workflows/annotation-transfer/review-decisions.js';
import {cohortConsensusView, consensusIsolateView, consensusSitesView, siteItemId} from '../../workflows/reference-consensus/views.js';

type ListKey = {upArrow: boolean; downArrow: boolean; pageUp: boolean; pageDown: boolean; return: boolean; escape: boolean};

export type SupportPath = ResultPath & {id: string; label: string};

/** Resolves the run-level support files and checks whether each currently exists. */
export function runSupportPaths(runDirectory: string, pathExists: (path: string) => boolean): SupportPath[] {
  const directory = resolve(runDirectory);
  return [
    {id: 'run.directory', label: 'Run directory', absolutePath: directory},
    {id: 'run.artifacts', label: 'Artifact index', absolutePath: resolve(directory, 'artifacts.yaml')},
    {id: 'run.provenance', label: 'Run provenance', absolutePath: resolve(directory, 'provenance/run.json')},
    {id: 'run.citation', label: 'How to cite this run', absolutePath: resolve(directory, runCitationPath)},
    {id: 'run.logs', label: 'Complete step logs', absolutePath: resolve(directory, 'logs')},
  ].map(value => ({
    ...value,
    path: relative(directory, value.absolutePath) || '.',
    available: pathExists(value.absolutePath),
  }));
}

/** Lists the distinct absolute paths of linked results and support files that are unavailable. */
export function missingResultPaths(
  shell: ResultShell,
  supportPaths: readonly SupportPath[],
): string[] {
  return [...new Set([
    ...shell.linkedPaths,
    ...supportPaths,
  ].filter(value => !value.available).map(value => value.absolutePath))];
}

/**
 * What a results screen needs to review a reference-consensus cohort and rerun its iterations.
 * Without it, the review and continue actions are not offered.
 */
export type CohortRerun = {
  /** The packaged Snakefile of the run's workflow. */
  snakefilePath: string;
  prepareRun?: typeof prepareIterationRun;
  executeRun?: WorkflowRunExecutor<SnakemakeRun>;
  checkDryRun?: typeof checkIterationDryRun;
  saveDecision?: (runDirectory: string, draft: CohortDecisionDraft) => Promise<number>;
  loadResult?: typeof loadWorkflowResult;
};

/** The workflow's results page, then the run metadata and files every workflow shares. */
async function loadResultHelp(workflowId: string): ReturnType<DocumentsLoader> {
  const [workflowResults, general] = await Promise.all([
    readWorkflowDocumentsById(workflowId, ['results.md']),
    readGeneralDocuments(['run-results']),
  ]);
  return [...workflowResults, ...general];
}

type ScreenMode = {
  kind: 'results' | 'review' | 'assessment-refresh';
} | {
  kind: 'rerun';
  iteration: number;
};

/** Generic run-result shell. Workflow-specific interpretation is delegated explicitly. */
export function RunResultsScreen({
  runDirectory,
  manifest,
  loaded: initiallyLoaded,
  onBack,
  inputActive = true,
  pathExists = existsSync,
  executionOutcome,
  runMetadata,
  formatDateTime = formatLocalDateTime,
  cohortRerun,
  assessmentRefresh,
  readSites = readCohortSites,
  readReviewGenes = defaultReadReviewGenes,
  readReviewDecisions = defaultReadReviewState,
  saveVerdict,
  loadHelp: suppliedHelp,
  readCitation = readRunCitation,
}: {
  runDirectory: string;
  manifest: WorkflowManifest;
  loaded: LoadedWorkflowResult;
  onBack?: () => void;
  inputActive?: boolean;
  pathExists?: (path: string) => boolean;
  executionOutcome?: WorkflowExecutionOutcome;
  runMetadata?: ExistingRunMetadata;
  formatDateTime?: (value: string) => string;
  cohortRerun?: CohortRerun;
  assessmentRefresh?: AssessmentRefresh;
  readSites?: typeof readCohortSites;
  /** Reads the genes the annotation transfer listed for review. */
  readReviewGenes?: typeof defaultReadReviewGenes;
  readReviewDecisions?: typeof defaultReadReviewState;
  /** Saves a gene's mark; injected by tests. */
  saveVerdict?: typeof saveGeneVerdict;
  /** The documents result help shows; the workflow's results page and the general run results. */
  loadHelp?: DocumentsLoader;
  /** Reads the run's citation, which the run writes when it finishes. */
  readCitation?: (runDirectory: string) => Promise<Document | undefined>;
}): React.JSX.Element {
  const {columns, rows} = useWindowSize();
  const contentRef = useRef<DOMElement>(null);
  const [contentHeight, setContentHeight] = useState(0);
  // Gene details remounts on every step. Share the packaged guides for this results screen.
  const loadHelp = useMemo<DocumentsLoader>(() => {
    let pending: ReturnType<DocumentsLoader> | undefined;
    const read = suppliedHelp ?? (() => loadResultHelp(manifest.id));
    return () => {
      pending ??= read().catch(error => {
        pending = undefined;
        throw error;
      });
      return pending;
    };
  }, [manifest.id, suppliedHelp]);
  const [view, setView] = useState<'results' | 'help'>('results');
  const [scrollOffsets, setScrollOffsets] = useState({results: 0});
  // Reloaded from disk after a cohort iteration ran from this screen.
  const [loaded, setLoaded] = useState(initiallyLoaded);
  const [mode, setMode] = useState<ScreenMode>({kind: 'results'});
  // The run's citation: undefined while it is read, null when the run has none.
  const [citation, setCitation] = useState<Document | null>();
  useEffect(() => {
    let active = true;
    readCitation(runDirectory).then(document => document ?? null, () => null).then(document => {
      if (active) {
        setCitation(document);
      }
    });
    return () => {
      active = false;
    };
  }, [readCitation, runDirectory]);
  const citationOwner = useRef({});
  const consensus = isReferenceConsensusResult(loaded) ? loaded.result : undefined;
  const annotationTransfer = isAnnotationTransferResult(loaded) ? loaded.result : undefined;
  const [consensusView, setConsensusView] = useState<ConsensusView | undefined>(
    () => consensus ? initialConsensusView(consensus) : undefined,
  );
  const [sites, setSites] = useState<SitesState>();
  const sitesCohort = consensus && consensusView?.tab === 'sites' ? consensus.cohorts[consensusView.cohortIndex] : undefined;
  const sitesTables = cohortSiteTables(sitesCohort);
  const sitesCohortId = sitesTables ? sitesCohort?.id : undefined;
  const loadedSitesCohortId = sites && sites.state !== 'failed' ? sites.cohortId : undefined;
  const readySites = sites?.state === 'ready' && sites.cohortId === sitesCohortId ? sites.sites : undefined;
  const listedSites = readySites && consensusView ? filteredSites(readySites, consensusView.siteFilter) : [];
  const selectedSite = listedSites[Math.min(consensusView?.siteIndex ?? 0, listedSites.length - 1)];
  const selectedSiteRef = useRef(selectedSite);
  selectedSiteRef.current = selectedSite;
  const selectedIsolate = consensusView?.tab === 'isolates' && consensusView.isolateDetail ? consensus?.isolates[consensusView.isolateIndex] : undefined;
  const selectedConsensus = consensusView?.tab === 'cohorts' ? consensus?.cohorts[consensusView.cohortIndex] : undefined;
  const genome = useGenomeSession(JSON.stringify([inputActive, mode.kind, view, consensusView?.tab, consensusView?.isolateDetail,
    selectedIsolate?.id, selectedConsensus?.id, sitesCohortId, consensusView?.siteFilter]), citation ?? undefined);
  const browser = genome.browser;
  const browserRef = useRef(browser);
  browserRef.current = browser;
  useEffect(() => {
    const owner = citationOwner.current;
    return () => browserRef.current?.detach(owner);
  }, []);
  const backboneAvailable = !!(consensus?.backbone.paths.fasta.available && consensus.backbone.sha256 && consensus.backbone.issues.length === 0);
  const genomeSourceAvailable = !!((selectedSite || selectedIsolate) && backboneAvailable) ||
    !!(selectedConsensus?.state === 'completed' && selectedConsensus.paths['consensus-fasta']?.available && selectedConsensus.paths['consensus-summary']?.available);
  const canViewGenome = !!browser?.browserAvailable && genomeSourceAvailable && !genome.busy;
  const selectBrowserSite = (id: string): void => {
    const index = listedSites.findIndex(site => siteItemId(site) === id);
    if (index >= 0) {
      setConsensusView(current => current ? {...current, siteIndex: index} : current);
      setScrollOffsets(current => ({...current, results: 0}));
    }
  };
  useEffect(() => {
    if (selectedSite) {
      genome.updateSelection(siteItemId(selectedSite), selectBrowserSite);
    }
  }, [selectedSite]);
  const openResultGenome = (): void => {
    if (!canViewGenome || !browser || !isReferenceConsensusResult(loaded)) {
      return;
    }
    genome.open(async signal => {
      const context = {result: loaded.result, configuration: loaded.configuration, application: browser.application,
        workflow: {id: manifest.id, version: manifest.workflow_version, label: manifest.label}, signal};
      if (selectedSite && sitesCohort && readySites) {
        const documents = await loadHelp();
        signal.throwIfAborted();
        const guide = documentView(manifest.id, documents, documents[0]?.id ?? '', browser.application).content.documents[0];
        const next = await consensusSitesView({...context, cohort: sitesCohort, sites: readySites, listed: listedSites, selected: selectedSite, guide});
        next.selectedItemId = selectedSiteRef.current ? siteItemId(selectedSiteRef.current) : next.selectedItemId;
        return next;
      }
      if (selectedIsolate) {
        return consensusIsolateView({...context, isolate: selectedIsolate});
      }
      if (selectedConsensus) {
        return cohortConsensusView({...context, cohort: selectedConsensus});
      }
      throw new Error('No genome source is selected.');
    }, selectedSite ? selectBrowserSite : undefined);
  };
  const [annotationTab, setAnnotationTab] = useState<AnnotationTransferTabId>('overview');
  const proteinReview = useProteinReview({result: annotationTransfer, active: !!annotationTransfer && annotationTab === 'proteins',
    runDirectory, readGenes: readReviewGenes, readReview: readReviewDecisions});
  // One reader per run, so Gene details reads the large sequence index once.
  const evidenceReader = useMemo(() => geneEvidenceReader(runDirectory), [runDirectory]);
  // `n` and `p` read the next gene's page while the current one stays shown, then swap in one frame.
  const [genePage, setGenePage] = useState<{referenceId: string; page: GenePage}>();
  const stepping = useRef<object | undefined>(undefined);
  const geneChrome = useRef<GeneChrome | undefined>(undefined);
  const setGeneChrome = useCallback((chrome: GeneChrome): void => {
    geneChrome.current = chrome;
  }, []);
  const stepGene = (step: -1 | 1): boolean => {
    const next = proteinReview.adjacent(step);
    if (!next) {
      return false;
    }
    if (stepping.current) {
      return true;
    }
    const token = {};
    stepping.current = token;
    void readGenePage(evidenceReader, runDirectory, next.referenceId, geneTab).then(page => {
      // Leaving Gene details meanwhile cancels the step.
      if (stepping.current !== token) {
        return;
      }
      stepping.current = undefined;
      setGenePage({
        referenceId: next.referenceId,
        page,
      });
      proteinReview.select(next.referenceId);
    });
    return true;
  };
  // Gene details keeps its tab when it steps to the previous or next gene.
  const [geneTab, setGeneTab] = useState<GeneTab>('gene');
  const transferViews = useTransferGenomeViews({loaded: isAnnotationTransferResult(loaded) ? loaded : undefined, runDirectory,
    manifest, loadHelp, scope: JSON.stringify([inputActive, mode.kind, view, proteinReview.filter]),
    review: {available: proteinReview.state?.state === 'ready' && proteinReview.listed.length > 0, listed: proteinReview.listed,
      selected: proteinReview.selected, select: proteinReview.select, verdicts: proteinReview.verdicts},
    onProteinsTab: !!annotationTransfer && annotationTab === 'proteins', citation: citation ?? undefined});
  const finished = loaded.kind === 'compatible' &&
    (loaded.shell.runStatus === 'completed' || loaded.shell.runStatus === 'completed-with-warnings');
  const derived = useDerivedRewrites({runDirectory, manifest, finished, inputActive: inputActive && mode.kind === 'results' && view === 'results',
    pathExists});
  const citationTab = consensusView?.tab === 'citation' || (!!annotationTransfer && annotationTab === 'citation');
  const openCitation = (): void => {
    if (browser?.browserAvailable && citation) {
      browser.show({owner: citationOwner.current, title: runViewTitle(manifest, {id: metadata?.id ?? basename(resolve(runDirectory)), name: metadata?.name}, 'Citation'),
        documents: [citation], selectedId: citation.id, select: () => {}});
    }
  };

  // The Sites tab reads the selected cohort's tables once, when it is first shown; leaving the tab
  // or choosing another cohort before they are read cancels the reading.
  useEffect(() => {
    if (!sitesCohortId || !sitesTables || loadedSitesCohortId === sitesCohortId) {
      return;
    }
    const controller = new AbortController();
    setSites({cohortId: sitesCohortId, state: 'loading'});
    readSites({...sitesTables, signal: controller.signal}).then(
      value => setSites({cohortId: sitesCohortId, state: 'ready', sites: value}),
      error => {
        if (!controller.signal.aborted) {
          setSites({cohortId: sitesCohortId, state: 'failed', message: error instanceof Error ? error.message : String(error)});
        }
      },
    );
    return () => {
      controller.abort();
      setSites(current => current?.state === 'loading' ? undefined : current);
    };
    // The tables are derived from the cohort, so its ID is enough to decide when to read again.
  }, [sitesCohortId]);
  // The tab bar takes two more rows above the scrolled content.
  const visibleRows = Math.max(5, rows - (consensus || annotationTransfer ? 17 : 15) - transferViews.choiceRows - derived.choiceRows);
  const maximumScrollOffset = Math.max(0, contentHeight - visibleRows);
  const effectiveScrollOffset = Math.min(scrollOffsets.results, maximumScrollOffset);

  useLayoutEffect(() => {
    if (contentRef.current) {
      setContentHeight(measureElement(contentRef.current).height);
    }
  }, [columns, rows, loaded, view, consensusView, annotationTab, sites, proteinReview.state, proteinReview.listing, citation, derived.listed]);

  const scrollBy = (delta: number): void => {
    setScrollOffsets(current => ({
      ...current,
      results: Math.max(0, Math.min(maximumScrollOffset, Math.min(current.results, maximumScrollOffset) + delta)),
    }));
  };

  /** Reveals a content line with room for its table header where possible. */
  const revealLine = (line: number): void => {
    setScrollOffsets(current => {
      let offset = Math.min(current.results, maximumScrollOffset);
      if (line < offset + selectableTableHeaderLines) {
        offset = Math.max(0, line - selectableTableHeaderLines);
      } else if (line >= offset + visibleRows) {
        offset = line - visibleRows + 1;
      }
      return {...current, results: offset};
    });
  };

  /** Handles a key of the Sites tab; false when the key is the shell's to handle. */
  const sitesKey = (
    input: string,
    key: ListKey,
    current: ConsensusView,
  ): boolean => {
    if (current.siteDetail) {
      if (key.escape) {
        setConsensusView({...current, siteDetail: false});
        return true;
      }
      return key.upArrow || key.downArrow || key.return;
    }
    if (input === 'f') {
      const next = siteFilters[(siteFilters.indexOf(current.siteFilter) + 1) % siteFilters.length]!;
      setConsensusView({...current, siteFilter: next, siteIndex: 0});
      return true;
    }
    const listed = sites?.state === 'ready' && sites.cohortId === sitesCohortId
      ? filteredSites(sites.sites, current.siteFilter).length
      : 0;
    // The site list moves its selection itself; the shell must not also scroll.
    if (listed > 0 && isListKey(key)) {
      return true;
    }
    if (listed > 0 && key.return) {
      setConsensusView({...current, siteDetail: true, siteIndex: Math.min(current.siteIndex, listed - 1)});
      setScrollOffsets(offsets => ({...offsets, results: 0}));
      return true;
    }
    return false;
  };

  /** Handles a key of the consensus tabs; false when the key is the shell's to handle. */
  const consensusKey = (
    input: string,
    key: ListKey,
  ): boolean => {
    if (!consensus || !consensusView) {
      return false;
    }
    const {tab, isolateDetail} = consensusView;
    if (cohortRerun && input === 'r') {
      setMode({kind: 'review'});
      return true;
    }
    if (tab === 'sites') {
      return sitesKey(input, key, consensusView);
    }
    const selectedCohort = consensus.cohorts[consensusView.cohortIndex];
    if (cohortRerun && tab === 'cohorts' && input === 'c' && selectedCohort?.state === 'pending') {
      setMode({kind: 'rerun', iteration: selectedCohort.iteration});
      return true;
    }
    const isolatesListed = tab === 'isolates' && !isolateDetail && consensus.isolates.length > 0;
    // The isolate list moves its selection itself; the shell must not also scroll.
    if (isolatesListed && isListKey(key)) {
      return true;
    }
    // The Iterations table shares its tab with the selected iteration's details, which the page
    // keys scroll, so only the arrows move its selection.
    if (tab === 'cohorts' && consensus.cohorts.length > 0 && (key.upArrow || key.downArrow)) {
      const index = Math.max(0, Math.min(consensus.cohorts.length - 1, consensusView.cohortIndex + (key.upArrow ? -1 : 1)));
      // The Sites tab follows the selected cohort, so its list starts over with another one.
      setConsensusView({...consensusView, cohortIndex: index, siteIndex: 0, siteDetail: false});
      revealLine(selectableTableHeaderLines + index);
      return true;
    }
    if (isolatesListed && key.return) {
      setConsensusView({...consensusView, isolateDetail: true});
      setScrollOffsets(current => ({...current, results: 0}));
      return true;
    }
    if (tab === 'isolates' && isolateDetail && key.escape) {
      setConsensusView({...consensusView, isolateDetail: false});
      return true;
    }
    return false;
  };

  /** Reloads the result after an iteration ran and selects that iteration. */
  const returnFromRerun = async (iteration: number): Promise<void> => {
    let reloaded = loaded;
    try {
      reloaded = await (cohortRerun?.loadResult ?? loadWorkflowResult)(runDirectory, manifest);
    } catch {
      // The earlier result stays shown; opening the run again reads it anew.
    }
    setLoaded(reloaded);
    const result = isReferenceConsensusResult(reloaded) ? reloaded.result : undefined;
    if (result) {
      const index = result.cohorts.findIndex(cohort => cohort.id === iterationName(iteration));
      setConsensusView(current => ({
        ...(current ?? initialConsensusView(result)),
        tab: 'cohorts',
        cohortIndex: index >= 0 ? index : result.cohorts.length - 1,
        isolateDetail: false,
        siteIndex: 0,
        siteDetail: false,
      }));
    }
    setScrollOffsets({results: 0});
    setMode({kind: 'results'});
  };

  useInput((input, key) => {
    // The find-and-replace screen shown in place of the results handles its own keys, Esc included.
    if (!inputActive || mode.kind !== 'results' || view === 'help' || derived.opened || proteinReview.detail) {
      return;
    }
    if (!transferViews.choosing && derived.handleInput(input, key)) {
      return;
    }
    if (input === 'r' && supportsAssessmentRefresh(manifest) && (!annotationTransfer || annotationTab === 'run')) {
      setMode({
        kind: 'assessment-refresh',
      });
      return;
    }
    if (input === 'v' && citationTab) {
      openCitation();
      return;
    }
    if (input === 'v' && canViewGenome) {
      openResultGenome();
      return;
    }
    if (transferViews.handleInput(input, key)) {
      return;
    }
    if (annotationTransfer && annotationTab === 'validation' && isListKey(key)) {
      return;
    }
    if (proteinReview.handleInput(input, key)) {
      return;
    }
    if (consensusKey(input, key)) {
      return;
    } else if (key.escape) {
      onBack?.();
    } else if (input === '?') {
      setView('help');
    } else if (key.upArrow) {
      scrollBy(-1);
    } else if (key.downArrow) {
      scrollBy(1);
    } else if (key.pageUp) {
      scrollBy(-visibleRows);
    } else if (key.pageDown) {
      scrollBy(visibleRows);
    }
  });

  const compatible = loaded.kind === 'compatible' ? loaded : undefined;
  const incompatible = loaded.kind === 'incompatible' ? loaded : undefined;
  const shell = compatible?.shell;
  const configuration = compatible?.configuration;
  const metadata = configuration ? {
    id: configuration.run.id,
    name: configuration.run.name,
    description: configuration.run.description,
    createdAt: configuration.run.created_at,
    genopilot: configuration.genopilot,
  } : runMetadata;

  const supportPaths = runSupportPaths(runDirectory, pathExists);
  let missingPaths: string[];
  if (shell) {
    missingPaths = missingResultPaths(shell, supportPaths);
  } else {
    missingPaths = supportPaths
        .filter(value => !value.available)
        .map(value => value.absolutePath);
  }

  const runFileItems: SectionListItem[] = [];
  if (executionOutcome) {
    runFileItems.push({id: 'run.stdout', label: 'Current attempt stdout', value: sanitizeTerminalText(executionOutcome.stdoutLogPath)});
    runFileItems.push({id: 'run.stderr', label: 'Current attempt stderr', value: sanitizeTerminalText(executionOutcome.stderrLogPath)});
  }
  // The run directory has a section of its own above the files.
  for (const item of supportPaths.filter(path => path.id !== 'run.directory')) {
    runFileItems.push({
      id: item.id,
      label: item.label,
      value: `${sanitizeTerminalText(item.path)}${item.available ? '' : ' (missing)'}`,
      color: item.available ? undefined : 'yellow',
    });
  }

  const metadataItems: SectionListItem[] = [
    {id: 'run.id', label: 'Run ID', value: sanitizeTerminalText(metadata?.id ?? basename(resolve(runDirectory)))},
  ];
  if (metadata?.name) {
    metadataItems.push({id: 'run.name', label: 'Name', value: sanitizeTerminalText(metadata.name)});
  }
  if (metadata?.description) {
    metadataItems.push({id: 'run.description', label: 'Description', value: sanitizeTerminalText(metadata.description)});
  }
  metadataItems.push({
    id: 'run.workflow',
    label: 'Workflow',
    value: `${sanitizeTerminalText(manifest.label)} (${sanitizeTerminalText(manifest.id)}@${String(manifest.workflow_version)})`,
  });
  if (metadata?.genopilot) {
    metadataItems.push({id: 'run.genopilot', label: 'GenoPilot', value: sanitizeTerminalText(genoPilotSummary(metadata.genopilot))});
  }
  if (metadata?.createdAt) {
    metadataItems.push({id: 'run.created', label: 'Created', value: formatDateTime(metadata.createdAt)});
  }
  if (shell?.timing) {
    metadataItems.push(...timingRows(shell.timing, 'run', formatDateTime));
  }
  if (shell?.generatedAt) {
    metadataItems.push({id: 'run.summary_generated', label: 'Results written', value: formatDateTime(shell.generatedAt)});
  }
  if (shell) {
    metadataItems.push({id: 'run.effective_cpus', label: 'Effective CPUs', value: String(shell.effectiveCpus)});
  }
  if (configuration) {
    metadataItems.push({id: 'run.machine', label: 'Machine', value: sanitizeTerminalText(machineSummary(configuration.resources.machine))});
  }


  const stageItems = shell?.timing
    ? stageDurationRows(shell.timing, manifest.stages, 'run').map(row => ({...row, label: sanitizeTerminalText(row.label), row: true}))
    : [];
  const metadataSection = (
    <>
    <SectionList title={'Run Metadata'} items={metadataItems} marginTop={0}>
      {runMetadata && (runMetadata.workflowId !== manifest.id || runMetadata.workflowVersion !== manifest.workflow_version) ? (
          <Alert variant="warning">
            Saved workflow identity is different from the current one: {sanitizeTerminalText(runMetadata.workflowId)}:v{String(runMetadata.workflowVersion)}
          </Alert>
      ) : null}
    </SectionList>
    {stageItems.length > 0 ? (
      <SectionList title="Stage durations" description="Wall time while a stage's jobs ran." items={stageItems} />
    ) : null}
    </>
  );
  const runDirectorySection = (
    <SectionList title="Run Directory" items={[]} marginTop={0}>
      <Box marginTop={1}>
        <Text wrap="truncate-start">{runDirectory}</Text>
      </Box>
    </SectionList>
  );
  const outcomeSection = executionOutcome ? (
    <Box flexDirection="column">
      <Alert variant={executionOutcome.succeeded ? 'success' : 'error'}>
        {executionOutcome.succeeded
          ? shell
            ? 'Workflow execution completed; persisted results were reloaded from disk.'
            : 'Workflow execution completed, but persisted results cannot be interpreted.'
          : 'Workflow execution failed; any persisted evidence produced before failure is shown below.'}
      </Alert>
      {executionOutcome.exitCode !== undefined && executionOutcome.exitCode !== null && executionOutcome.exitCode !== 0 ? (
        <Alert variant="error">Snakemake exited with code {String(executionOutcome.exitCode)}.</Alert>
      ) : null}
      {executionOutcome.error ? <Alert variant="error">{sanitizeTerminalText(executionOutcome.error)}</Alert> : null}
    </Box>
  ) : null;
  const missingEvidenceSection = missingPaths.length > 0 ? (
    <Alert variant="warning">
      {String(missingPaths.length)} linked result {missingPaths.length === 1 ? 'path is' : 'paths are'} missing. Available results remain visible below.
    </Alert>
  ) : null;
  const statusSection = shell ? (
    <Box marginTop={executionOutcome ? 1 : 0} flexDirection="column">
      <Alert variant={shell.status.variant}>{sanitizeTerminalText(shell.status.explanation)}</Alert>
      {missingEvidenceSection}
    </Box>
  ) : (
    <Box marginTop={executionOutcome ? 1 : 0} flexDirection="column">
      <Alert variant="warning">Persisted results cannot be interpreted by this application.</Alert>
      <Text wrap="wrap">{sanitizeTerminalText(incompatible?.error.message ?? 'Unknown compatibility error.')}</Text>
      {incompatible?.error.path ? <Text>{sanitizeTerminalText(incompatible.error.path)}</Text> : null}
      {missingPaths.length > 0 ? (
        <Alert variant="warning">
          {String(missingPaths.length)} run {missingPaths.length === 1 ? 'path is' : 'paths are'} currently missing.
        </Alert>
      ) : null}
    </Box>
  );
  const runFilesSection = <SectionList title="Run Files" description="" items={runFileItems} />;
  const citationSection = citation === undefined ? <Text>Reading the citation…</Text> : citation === null ? (
    <Text wrap="wrap">
      This run has no citation yet. A run writes {runCitationPath} when it finishes.
    </Text>
  ) : (
    <Box flexDirection="column">
      <Markdown blocks={citation.blocks ?? []} />
    </Box>
  );

  if (derived.opened) {
    return (
      <Gff3ReplaceScreen
        currentDirectory={runDirectory}
        source={derived.opened.path}
        sourceFixed
        onBack={derived.close}
        inputActive={inputActive}
      />
    );
  }
  if (mode.kind === 'assessment-refresh' && supportsAssessmentRefresh(manifest)) {
    const refreshFinished = async (): Promise<void> => {
      let reloaded: LoadedWorkflowResult;
      try {
        reloaded = await loadWorkflowResult(runDirectory, manifest);
      } catch {
        reloaded = {
          kind: 'incompatible',
          error: {
            kind: 'invalid-summary',
            message: 'Refreshed assessment cannot be read.',
          },
        };
      }
      if (reloaded.kind === 'incompatible' && isAnnotationTransferResult(loaded)) {
        const explanation = 'Assessment cannot be verified after refresh. Retry from Run Details; retained evidence and logs remain available.';
        setLoaded({
          ...loaded,
          result: {
            ...loaded.result,
            status: 'assessment-incomplete',
            statusExplanation: explanation,
          },
          shell: {
            ...loaded.shell,
            runStatus: 'assessment-incomplete',
            status: {
              variant: 'error',
              explanation,
            },
          },
        });
      } else {
        setLoaded(reloaded);
      }
      setCitation(undefined);
      void readCitation(runDirectory).then(value => setCitation(value ?? null), () => setCitation(null));
      setMode({
        kind: 'results',
      });
      setScrollOffsets({
        results: 0,
      });
    };
    return <AssessmentRefreshScreen
      runDirectory={runDirectory}
      manifest={manifest}
      operations={assessmentRefresh}
      onBack={() => void refreshFinished()}
      inputActive={inputActive}
    />;
  }
  if (mode.kind === 'review' && consensus && cohortRerun && isReferenceConsensusResult(loaded)) {
    const save = cohortRerun.saveDecision ?? saveNextCohortDecision;
    return (
      <CohortReviewScreen
        result={consensus}
        configuration={loaded.configuration}
        saveDecision={draft => save(runDirectory, draft)}
        onSaved={iteration => setMode({kind: 'rerun', iteration})}
        onCancel={() => setMode({kind: 'results'})}
        inputActive={inputActive}
      />
    );
  }
  if (mode.kind === 'rerun' && cohortRerun && isReferenceConsensusResult(loaded)) {
    const {iteration} = mode;
    const prepare = cohortRerun.prepareRun ?? prepareIterationRun;
    const execute = cohortRerun.executeRun ?? ((run, onOutput, signal) => executeSnakemakeRun(run, onOutput, signal));
    const check = cohortRerun.checkDryRun ?? checkIterationDryRun;
    const allowed = new Set<string>(iterationRules);
    return (
      <WorkflowExecutionScreen
        configurationPath={join(resolve(runDirectory), 'decisions', `${iterationName(iteration)}.yaml`)}
        prepareRun={runMode => prepare({
          runDirectory: resolve(runDirectory),
          iteration,
          mode: runMode,
          snakefilePath: cohortRerun.snakefilePath,
          cores: loaded.configuration.resources.effective_cpus,
        })}
        executeRun={execute}
        dryRunGate={run => check(run, iteration)}
        stages={manifest.stages.filter(stage => stage.rules?.some(rule => allowed.has(rule)))}
        onBack={() => void returnFromRerun(iteration)}
        inputActive={inputActive}
        labels={{
          title: `Rerun iteration ${String(iteration)}`,
          intro: `Iteration ${String(iteration)} applies its saved decision. Only the cohort steps may run; per-isolate results are reused, never recomputed.`,
          back: 'Back to results',
        }}
      />
    );
  }

  if (proteinReview.detail && view === 'results' && mode.kind === 'results') {
    return <GeneDetailsScreen
      key={`${runDirectory}:${proteinReview.detail.referenceId}`}
      runDirectory={runDirectory}
      gene={proteinReview.detail}
      inputActive={inputActive}
      onBack={() => {
        stepping.current = undefined;
        // A page read for a step is only for that step; reopening the gene reads it anew.
        setGenePage(undefined);
        setGeneTab('gene');
        proteinReview.closeDetail();
      }}
      loadHelp={loadHelp}
      initialTab={geneTab}
      onTabChange={setGeneTab}
      position={proteinReview.position}
      onPrevious={() => stepGene(-1)}
      onNext={() => stepGene(1)}
      review={proteinReview.review}
      onReviewSaved={proteinReview.reloadReview}
      saveVerdict={saveVerdict}
      onView={transferViews.openGeneViews}
      viewStatus={transferViews.statusText}
      evidenceReader={evidenceReader}
      initial={genePage?.referenceId === proteinReview.detail.referenceId ? genePage.page : undefined}
      initialChrome={geneChrome.current}
      onChrome={setGeneChrome}
    />;
  }

  if (view === 'help') {
    return (
      <MarkdownDocumentPage
        title="Result help"
        detail={manifest.label}
        load={loadHelp}
        onClose={() => setView('results')}
        back="Back to results"
        inputActive={inputActive}
      />
    );
  }

  // A shown selectable list takes the arrow and page keys and adds its own shortcuts.
  const listShown = (annotationTransfer && annotationTab === 'validation') || proteinReview.listing || (consensusView?.tab === 'isolates' && !consensusView.isolateDetail) ||
    (consensusView?.tab === 'sites' && !consensusView.siteDetail);
  const listInputActive = inputActive && mode.kind === 'results' && !transferViews.choosing && !derived.choosing;
  const selectConsensusItem = (field: ConsensusListField, index: number): void => {
    setConsensusView(current => current ? {...current, [field]: index} : current);
  };
  // The browser shows the citation on its tab and the selected genome elsewhere.
  let browserTarget = genomeSourceAvailable;
  if (citationTab) {
    browserTarget = !!citation;
  }
  let browserShortcut = '';
  if (citationTab && browser?.browserAvailable && citation) {
    browserShortcut = browserViewShortcut;
  } else if (!citationTab && canViewGenome) {
    browserShortcut = browserViewShortcut;
  } else if (browserTarget && browser && !browser.browserAvailable) {
    browserShortcut = browserUnavailableShortcut;
  }
  const tab = consensusView?.tab;
  const isolateList = tab === 'isolates' && !consensusView?.isolateDetail;
  const siteList = tab === 'sites' && !consensusView?.siteDetail;
  const scrolls = maximumScrollOffset > 0 && !listShown;
  const pendingCohort = tab === 'cohorts' && !!consensusView && consensus?.cohorts[consensusView.cohortIndex]?.state === 'pending';
  const choiceShortcuts = transferViews.choosing ? transferViews.shortcuts : derived.choosing ? derived.shortcuts : undefined;
  const shortcuts: readonly Shortcut[] = choiceShortcuts ?? [
    (consensus || annotationTransfer) && 'Tab/←/→ — Switch tab',
    tab === 'cohorts' && '↑/↓ — Select',
    tab !== 'cohorts' && scrolls && '↑/↓ — Scroll',
    ...proteinReview.shortcuts,
    supportsAssessmentRefresh(manifest) && (!annotationTransfer || annotationTab === 'run') && 'r — Refresh assessment',
    scrolls && 'PageUp/PageDown (or fn + ↑/↓) — Page',
    isolateList && 'Enter — Isolate details',
    siteList && 'f — Filter',
    siteList && 'Enter — Locus details',
    cohortRerun && consensus && 'r — Review',
    cohortRerun && pendingCohort && 'c — Continue iteration',
    browserShortcut,
    ...(citationTab ? [] : transferViews.shortcuts),
    ...derived.shortcuts,
    '? — Help',
  ];
  let back: string | false = onBack ? 'Back' : false;
  if (transferViews.back) {
    back = transferViews.back;
  }
  if (derived.back) {
    back = derived.back;
  }
  if (consensusView?.isolateDetail) {
    back = 'Back to isolates';
  } else if (consensusView?.tab === 'sites' && consensusView.siteDetail) {
    back = 'Back to sites';
  }

  return (
    <Page
      title="Run results"
      detail={metadata?.name ?? manifest.label}
      header={consensusView ? (
        <TabBar
          tabs={consensusTabs}
          activeId={consensusView.tab}
          onChange={tab => {
            setConsensusView({...consensusView, tab, isolateDetail: false, siteDetail: false});
            setScrollOffsets(current => ({...current, results: 0}));
          }}
          inputActive={inputActive}
        />
      ) : annotationTransfer ? (
        <TabBar
          tabs={annotationTransferTabs}
          activeId={annotationTab}
          onChange={tab => {
            setAnnotationTab(tab);
            setScrollOffsets(current => ({...current, results: 0}));
          }}
          inputActive={inputActive && !transferViews.choosing}
        />
      ) : undefined}
      shortcuts={shortcuts}
      back={back}
    >
      {genome.busy ? <Text>Checking genome reference checksum…</Text> : null}
      {genome.error ? <Alert variant="error">{sanitizeTerminalText(genome.error)}</Alert> : null}
      {transferViews.status}
      <Box
        height={contentHeight === 0 ? undefined : visibleRows}
        overflow={contentHeight === 0 ? 'visible' : 'hidden'}
        flexDirection="column"
      >
        <Box ref={contentRef} marginTop={-effectiveScrollOffset} flexDirection="column" flexShrink={0}>
          {consensus && consensusView ? (
            <ReferenceConsensusResults
              result={consensus}
              view={consensusView}
              formatDateTime={formatDateTime}
              overviewHeader={<>{outcomeSection}{statusSection}</>}
              filesHeader={<>{runDirectorySection}{derived.section}{runFilesSection}</>}
              runDetails={metadataSection}
              citation={citationSection}
              sites={sites}
              visibleRows={visibleRows}
              inputActive={listInputActive}
              onSelect={selectConsensusItem}
            />
          ) : annotationTransfer && isAnnotationTransferResult(loaded) ? (
            <AnnotationTransferResults
              result={annotationTransfer}
              tab={annotationTab}
              visibleRows={visibleRows}
              inputActive={listInputActive}
              overviewHeader={(executionOutcome && !executionOutcome.succeeded) || missingPaths.length > 0 ? (
                <Box marginTop={1} flexDirection="column">
                  {executionOutcome && !executionOutcome.succeeded ? outcomeSection : null}
                  {missingEvidenceSection}
                </Box>
              ) : null}
              configuration={loaded.configuration}
              runDirectory={runDirectory}
              pathExists={pathExists}
              onRevealList={() => setScrollOffsets(current => ({
                ...current,
                results: Number.MAX_SAFE_INTEGER,
              }))}
              filesHeader={<>{runDirectorySection}{derived.section}</>}
              filesFooter={runFilesSection}
              runDetails={(
                <>
                  {outcomeSection}
                  {statusSection}
                  <Box marginTop={1} flexDirection="column">{metadataSection}</Box>
                </>
              )}
              citation={citationSection}
              proteins={proteinReview.element(visibleRows, listInputActive)}
            />
          ) : <>
          {metadataSection}
          <Box marginTop={1} flexDirection="column">{runDirectorySection}</Box>
          {derived.section}
          <Box marginTop={1} flexDirection="column">
            {outcomeSection}
            {statusSection}
          </Box>
          {runFilesSection}
          </>}
        </Box>
      </Box>
      {transferViews.choice}
      {derived.choice}
    </Page>
  );
}
