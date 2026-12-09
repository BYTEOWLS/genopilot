import React, {useEffect, useState} from 'react';
import {Text, useInput, useWindowSize} from 'ink';
import type {AccessionProvider} from '../../accessions/api.js';
import type {ProviderSettings} from '../../tooling/provider-settings.js';
import {EditPage, SaveButton} from '../components/page.js';
import {Section} from '../components/section.js';
import {TextField} from '../components/text-field.js';
import {useHomeSuspension} from '../home-navigation.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {Alert} from "@inkjs/ui";
import {readProviderDocuments, type DocumentsLoader} from '../../docs/documents.js';
import {MarkdownDocumentPage} from '../components/markdown-document-page.js';
import {openBrowser} from '../../browser/provider.js';

export function ProviderForm({provider, settings, inputActive, onBack, loadHelp = () => readProviderDocuments(provider), open = openBrowser}: {
  provider: AccessionProvider;
  settings: ProviderSettings;
  inputActive: boolean;
  onBack: () => void;
  loadHelp?: DocumentsLoader;
  /** Opens the provider's key page in the system browser. */
  open?: (url: string) => Promise<void>;
}): React.JSX.Element {
  const [showHelp, setShowHelp] = useState(false);
  const [configured, setConfigured] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [generation, setGeneration] = useState(0);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [message, setMessage] = useState<string>();
  const {rows} = useWindowSize();
  const field = provider.fields[selected];
  const saveSelected = selected === provider.fields.length;
  const keyPage = provider.keyPageUrl;
  const rowCount = provider.fields.length + (keyPage ? 2 : 1);
  useHomeSuspension(showHelp ? undefined : busy ? 'busy' : field ? 'typing' : undefined);
  useEffect(() => {
    let active = true;
    settings.read(provider).then(values => {
      if (active) {
        setConfigured(Object.keys(values));
      }
    }, () => {
      if (active) {
        setProblems(['Unable to read provider settings.']);
      }
    });
    return () => { active = false; };
  }, [provider, settings, generation]);
  const save = async (): Promise<void> => {
    const clean = Object.fromEntries(Object.entries(drafts).map(([id, value]) => [id, value.replace(/[\x00-\x1f\x7f]/g, '').trim()]));
    const missing = provider.fields.filter(item => item.required && !configured.includes(item.id) && !clean[item.id]);
    if (missing.length) {
      setProblems(missing.map(item => `${item.label}: required`));
      return;
    }
    setProblems([]);
    setBusy(true);
    try {
      for (const item of provider.fields) {
        if (clean[item.id]) {
          await settings.save(provider, item.id, clean[item.id]!);
        }
      }
      setDrafts({});
      setGeneration(value => value + 1);
      setMessage('Settings saved. Configured does not mean verified by the service.');
    } catch {
      setProblems(['Unable to save provider settings.']);
    } finally {
      setBusy(false);
    }
  };
  useInput((input, key) => {
    if (busy || showHelp) {
      return;
    }
    if (input === '?' && !field) {
      setShowHelp(true);
      return;
    }
    if (key.escape) {
      onBack();
    } else if (key.tab) {
      setSelected(value => (value + (key.shift ? -1 : 1) + rowCount) % rowCount);
    } else if (key.upArrow || key.downArrow) {
      // ↑/↓ move between rows; the buttons share one row, entered at Save.
      const rows = provider.fields.length + 1;
      setSelected(value => (Math.min(value, rows - 1) + (key.upArrow ? -1 : 1) + rows) % rows);
    } else if (keyPage && !field && (key.leftArrow || key.rightArrow)) {
      setSelected(key.rightArrow ? provider.fields.length + 1 : provider.fields.length);
    } else if (key.return && saveSelected) {
      void save();
    } else if (key.return && keyPage && !field) {
      setProblems([]);
      setMessage(undefined);
      void open(keyPage).then(() => setMessage(`Opened ${keyPage} in your browser. Sign in to see your key.`),
        () => setProblems([`Unable to open a browser. Open ${keyPage} manually.`]));
    } else if (key.ctrl && input.toLowerCase() === 'u' && field) {
      setDrafts(values => ({...values, [field.id]: ''}));
      setGeneration(value => value + 1);
    } else if (key.ctrl && input.toLowerCase() === 'x' && field) {
      setBusy(true);
      void settings.clear(provider, field.id).then(() => {
        setMessage('Stored secret cleared. Cached genomes are unchanged.');
        setConfigured(values => values.filter(id => id !== field.id));
        setGeneration(value => value + 1);
      }, () => setProblems(['Unable to clear provider setting.'])).finally(() => setBusy(false));
    }
  }, {isActive: inputActive});
  if (showHelp) {
    return <MarkdownDocumentPage title={provider.label} load={loadHelp} onClose={() => setShowHelp(false)} back="Close help" inputActive={inputActive} />;
  }
  const capacity = Math.max(1, rows - 17);
  const first = Math.max(0, Math.min(selected, provider.fields.length - capacity));
  return (
    <EditPage title={provider.label} description={provider.description}
      shortcuts={['Tab/↑/↓ — Field', !field && !!keyPage && '←/→ — Button', saveSelected && 'Enter — Save', !field && !saveSelected && 'Enter — Open key page', !field && '? — Help', field && 'Ctrl+X — Clear stored secret', field && 'Ctrl+U — Clear draft']}
      saveLabel="Save settings" saveSelected={saveSelected} saving={busy}
      actions={keyPage && !busy ? <SaveButton label="Go to Key Page" selected={!field && !saveSelected} /> : undefined} problems={problems}
      after={message ? <Alert variant={"info"}>{sanitizeTerminalText(message)}</Alert> : undefined}>
      <Section title="Provider credentials" marginTop={0}>
        {provider.fields.slice(first, first + capacity).map(item => (
          <TextField key={`${item.id}-${generation}`} label={`${item.label} (${configured.includes(item.id) ? 'configured' : item.required ? 'required' : 'optional, not set'})`}
            required={item.required} selected={field?.id === item.id} inputActive={inputActive && !busy}
            defaultValue={drafts[item.id] ?? ''} displayValue={drafts[item.id] ? '*'.repeat(drafts[item.id]!.length) : 'not entered'}
            mask="*" onChange={value => setDrafts(values => ({...values, [item.id]: value}))} />
        ))}
      </Section>
    </EditPage>
  );
}
