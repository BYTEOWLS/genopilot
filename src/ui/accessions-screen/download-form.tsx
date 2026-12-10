import React, {useEffect, useRef, useState} from 'react';
import {Box, Text, useInput, useWindowSize} from 'ink';
import {Alert, Spinner} from '@inkjs/ui';
import {
  missingProviderFields,
  type GenomeProviderRegistry,
  type AccessionProvider,
  type ProviderContext,
  type GenomeResult,
  type AccessionReference,
  type GenomeDownloadProgress,
  type FileKind,
  defaultFileKinds,
  resolveGenomeCache,
  type GenomeCacheRequest,
  type VerifiedGenome,
  type AccessionEntry,
} from '../../accessions/api.js';
import {providerError, type ProviderSettings} from '../../tooling/provider-settings.js';
import {Page, EditPage} from '../components/page.js';
import {Section} from '../components/section.js';
import {SelectableList} from '../components/selectable-list.js';
import {TextField} from '../components/text-field.js';
import {ParameterList} from '../components/parameter-list.js';
import {useHomeSuspension} from '../home-navigation.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {AccessionForm} from './accession-form.js';
import {readProviderDocuments, type DocumentsLoader} from '../../docs/documents.js';
import {MarkdownDocumentPage} from '../components/markdown-document-page.js';

export type CatalogDownloader = (request: GenomeCacheRequest, context: ProviderContext, registry: GenomeProviderRegistry) => Promise<VerifiedGenome>;

export function DownloadForm({registry, settings, outputRoot, inputActive, existing, download = resolveGenomeCache, loadHelp = readProviderDocuments, onRecord, onComplete, onCancel, onConfigure}: {
  registry: GenomeProviderRegistry;
  settings: ProviderSettings;
  outputRoot: string;
  inputActive: boolean;
  existing?: AccessionReference;
  download?: CatalogDownloader;
  loadHelp?: (provider: AccessionProvider) => ReturnType<DocumentsLoader>;
  onRecord: (entry: AccessionEntry) => Promise<void>;
  onComplete: (genome: VerifiedGenome) => void;
  onCancel: () => void;
  onConfigure: (source: string) => void;
}): React.JSX.Element {
  const [showHelp, setShowHelp] = useState(false);
  const providers = registry.list();
  const [sourceIndex, setSourceIndex] = useState(Math.max(0, providers.findIndex(provider => provider.id === existing?.source)));
  const [stage, setStage] = useState<'providers' | 'sites' | 'form' | 'results' | 'review'>(existing ? 'form' : 'providers');
  const [siteIndex, setSiteIndex] = useState(0);
  const [site, setSite] = useState<string | undefined>(typeof existing?.parameters.site === 'string' ? existing.parameters.site : undefined);
  const [id, setId] = useState(existing?.id ?? '');
  const [selected, setSelected] = useState(0);
  const [secrets, setSecrets] = useState<Record<string, string>>();
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<GenomeResult[]>([]);
  const [resultIndex, setResultIndex] = useState(0);
  const [review, setReview] = useState<AccessionEntry>();
  const [kinds, setKinds] = useState<readonly FileKind[]>([]);
  const [progress, setProgress] = useState<GenomeDownloadProgress>();
  const controller = useRef<AbortController | undefined>(undefined);
  const {rows} = useWindowSize();
  const provider = providers[sourceIndex];
  const selectedSite = provider?.sites?.find(item => item.id === site) ?? provider?.sites?.[0];
  const missing = provider && secrets ? missingProviderFields(provider, secrets) : [];
  // A searching provider's button searches; only selected results reach review.
  const primary = provider?.search && !existing ? 'search' : 'download';
  // Form rows, then the button line: the primary button and, while credentials are missing, Configure provider.
  const rowActions = ['id', ...(provider?.sites && !existing ? ['site'] : []), ...(provider?.browse ? ['browse'] : [])];
  const actions = [...rowActions, primary, ...(missing.length ? ['configure'] : [])];
  useEffect(() => setSelected(value => Math.min(value, actions.length - 1)), [actions.length]);
  const typing = stage === 'form' && selected === 0 && !existing;
  useHomeSuspension(showHelp ? undefined : busy ? 'busy' : typing ? 'typing' : undefined);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    let active = true;
    setSecrets(undefined);
    if (provider && inputActive) {
      settings.read(provider).then(values => { if (active) { setSecrets(values); } }, () => {
        if (active) { setProblems(['Unable to read provider settings.']); }
      });
    }
    return () => { active = false; };
  }, [provider, settings, inputActive]);
  const operate = async (action: 'download' | 'search' | 'browse', reference?: AccessionReference, confirmed = false): Promise<void> => {
    if (!provider || !secrets || busy || missing.length) {
      if (confirmed) {
        throw new Error('Provider settings are unavailable or required credentials are missing.');
      }
      return;
    }
    setBusy(true);
    setProblems([]);
    const abort = new AbortController();
    controller.current = abort;
    const context: ProviderContext = {signal: abort.signal, secrets, onProgress: setProgress, ...(provider.sites ? {site: site ?? provider.sites[0]!.id} : {})};
    try {
      if (action !== 'download') {
        const found = action === 'search' ? await provider.search!(id, context) : await provider.browse!(context);
        abort.signal.throwIfAborted();
        setResults(found);
        setResultIndex(0);
        setStage('results');
      } else {
        let canonical = registry.validateReference(reference ?? existing ?? await provider.resolveExact(id, context));
        if (!confirmed) {
          for (const option of provider.downloadOptions ?? []) {
            canonical = option.apply(canonical, option.defaultValue);
          }
        }
        if (canonical.source !== provider.id) {
          throw new Error('The selected genome belongs to another provider.');
        }
        abort.signal.throwIfAborted();
        if (!confirmed) {
          const metadata = provider.lookupMetadata ? await provider.lookupMetadata(canonical, context) : null;
          abort.signal.throwIfAborted();
          provider.validateMetadata(metadata);
          setReview({...canonical, metadata, cached_copies: []});
          setKinds(provider.artifacts.map(artifact => artifact.kind).filter(kind => defaultFileKinds.includes(kind)));
          setStage('review');
          return;
        }
        if (kinds.length === 0) {
          throw new Error('Select at least one artifact to download, or choose Save metadata only.');
        }
        // Preserve reviewed metadata even if the later file transfer fails.
        await onRecord({...canonical, metadata: review?.metadata ?? null, cached_copies: []});
        abort.signal.throwIfAborted();
        setProgress({phase: 'requesting'});
        const genome = await download({reference: canonical, kinds, root: outputRoot, mode: 'refresh'}, context, registry);
        abort.signal.throwIfAborted();
        onComplete(genome);
      }
    } catch (error) {
      const message = abort.signal.aborted ? 'Operation cancelled. The previous verified copy is unchanged.' : providerError(error, secrets);
      if (confirmed) {
        throw new Error(message);
      }
      setProblems([message]);
    } finally {
      setBusy(false);
      controller.current = undefined;
      setProgress(undefined);
    }
  };
  useInput((input, key) => {
    if (showHelp) {
      return;
    }
    if (busy) {
      if (key.escape) { controller.current?.abort(); }
      return;
    }
    if (stage === 'review') {
      return;
    }
    if (input === '?' && !typing && provider) {
      setShowHelp(true);
      return;
    }
    if (key.escape) {
      if (stage === 'results') { setStage('form'); } else if (stage === 'sites') { setStage('providers'); } else { onCancel(); }
      return;
    }
    if (stage === 'providers') {
      if (key.return && provider) { setSiteIndex(0); setSite(undefined); setStage(provider.sites ? 'sites' : 'form'); }
      return;
    }
    if (stage === 'sites') {
      if (key.return && provider?.sites?.[siteIndex]) {
        setSite(provider.sites[siteIndex]!.id);
        setStage('form');
      }
      return;
    }
    if (stage === 'results') {
      if (key.return && results[resultIndex]) { void operate('download', results[resultIndex]!.reference); }
      return;
    }
    if (key.tab || key.upArrow || key.downArrow) {
      const offset = key.upArrow || (key.tab && key.shift) ? -1 : 1;
      setSelected(value => (value + offset + actions.length) % actions.length);
    } else if (key.return) {
      // Enter in the search query searches, like the button.
      const action = typing && primary === 'search' ? 'search' : actions[selected];
      if (action === 'site') { setStage('sites'); }
      else if (action === 'configure' && provider) { onConfigure(provider.id); }
      else if (action === 'download' || action === 'search' || action === 'browse') { void operate(action); }
    }
  }, {isActive: inputActive});
  if (showHelp && provider) {
    return <MarkdownDocumentPage title={provider.label} load={() => loadHelp(provider)}
      onClose={() => setShowHelp(false)} back="Close help" inputActive={inputActive} />;
  }
  if (stage === 'review' && review && provider) {
    return <AccessionForm editing={review} registry={registry} downloadRoot={outputRoot} progress={progress} loadHelp={() => loadHelp(provider)}
      inputActive={inputActive} downloadArtifacts={kinds} onArtifactsChange={setKinds}
      onReferenceChange={reference => setReview({...review, ...reference, cached_copies: []})}
      onSaveMetadata={async entry => { await onRecord(entry); onCancel(); }}
      onCancel={() => { setReview(undefined); setStage('form'); }}
      onSubmit={async entry => operate('download', entry, true)} />;
  }
  if (stage !== 'form') {
    const items = stage === 'providers' ? providers.map(item => item.label) : stage === 'sites' ? provider?.sites?.map(item => [item.label, item.description].filter(Boolean).join(' · ')) ?? [] : results.map(item => item.summary);
    const index = stage === 'providers' ? sourceIndex : stage === 'sites' ? siteIndex : resultIndex;
    return <Page title={stage === 'providers' ? 'Choose provider' : stage === 'sites' ? 'Choose site' : 'Select genome'} shortcuts={busy ? [] : ['Enter — Select', '? — Help']} back={busy ? 'Cancel lookup' : 'Cancel'}>
      <Section title={stage === 'providers' ? 'Accession Providers' : stage === 'sites' ? 'Supported sites' : 'Results'} marginTop={0}>
        {!items.length ? <Text>No results.</Text> : null}
        <SelectableList count={items.length} selectedIndex={index} active={inputActive && !busy} height={Math.max(2, rows - 12)} noun="items"
          onSelect={stage === 'providers' ? setSourceIndex : stage === 'sites' ? setSiteIndex : setResultIndex}
          renderItem={(item, focused) => <Text color={focused ? 'cyan' : undefined} wrap="truncate">{focused ? '› ' : '  '}{sanitizeTerminalText(items[item]!)}</Text>} />
      </Section>
      {busy ? <Box marginTop={1}><Spinner label="Looking up genome metadata…" /></Box> : null}
      {problems.map(problem => <Text key={problem} color="red">{sanitizeTerminalText(problem)}</Text>)}
    </Page>;
  }
  return <EditPage title={`Download from ${provider?.label ?? 'provider'}`} description={provider?.description}
    shortcuts={['Tab/↑/↓ — Field', !typing && '? — Help', typing && primary === 'search' && 'Enter — Search', selected > 0 && 'Enter — Activate']} back={busy ? 'Cancel download' : 'Cancel'}
    saveLabel={primary === 'search' ? 'Search' : 'Review genome'} saveSelected={actions[selected] === primary} saving={busy}
    savingLabel={primary === 'search' ? 'Searching…' : 'Looking up genome…'} problems={problems}
    actions={missing.length && !busy ? [{
      id: 'configure',
      label: 'Configure provider',
    }] : []}
    selectedAction={actions[selected] === 'configure' ? 'configure' : undefined}
    onSelectAction={action => setSelected(actions.indexOf(action === 'save' ? primary : action))}
    inputActive={inputActive && !busy}>
    <Section title="Genome selection" marginTop={0}>
      <TextField label={primary === 'search' ? 'Search query' : 'Identifier'} required selected={selected === 0} editable={!existing} inputActive={inputActive && !busy}
        defaultValue={id} displayValue={id} onChange={setId} />
      <ParameterList rows={rowActions.slice(1).map(action => ({id: action,
        label: action === 'site' ? 'Site' : 'Browse',
        value: action === 'site' ? [selectedSite?.label, selectedSite?.description].filter(Boolean).join(' · ') : 'Request results', choice: true,
      }))} selectedId={actions[selected]} inputActive={inputActive && !busy} />
    </Section>
    {missing.length > 0 ? <Alert variant="warning">Required credentials are missing. Configure this provider before accessing remote files.</Alert> : null}
  </EditPage>;
}
