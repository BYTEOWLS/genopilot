import {useEffect, useRef, useState} from 'react';
import type {Document} from '../docs/documents.js';
import type {GenomeItem, GenomeView} from './contract.js';
import {useBrowserView} from './provider.js';

/** A run view with the run's citation, which the browser opens from the view's header. */
export function withRunCitation(view: GenomeView, citation: Document | undefined): GenomeView {
  if (!citation || !view.provenance.run) {
    return view;
  }
  return {...view, provenance: {...view.provenance, run: {...view.provenance.run,
    citation: {id: citation.id, title: citation.title, blocks: citation.blocks, links: {}, copyable: true}}}};
}

/**
 * Own checksum preparation and a browser view for the lifetime of its opening CLI context. Views
 * opened from a run carry `citation`, the run's citation, once the run wrote it.
 */
export function useGenomeSession(scope: string, citation?: Document) {
  const browser = useBrowserView();
  const browserRef = useRef(browser);
  browserRef.current = browser;
  const owner = useRef({});
  const citationRef = useRef(citation);
  citationRef.current = citation;
  // One preparation per browser tab, so two views can be verified and opened side by side.
  const requests = useRef(new Map<string, AbortController>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const currentOwner = owner.current;
    setBusy(false);
    setError(undefined);
    return () => {
      for (const controller of requests.current.values()) {
        controller.abort();
      }
      requests.current.clear();
      browserRef.current?.detach(currentOwner);
    };
  }, [scope]);

  /** Prepares a view and shows it in the main browser tab, or in the named `tab`. */
  const open = (build: (signal: AbortSignal) => Promise<GenomeView>, select?: (id: string) => void, tab?: string): void => {
    if (!browserRef.current) {
      return;
    }
    const key = tab ?? '';
    requests.current.get(key)?.abort();
    const controller = new AbortController();
    requests.current.set(key, controller);
    setBusy(true);
    setError(undefined);
    void Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return build(controller.signal);
    }).then(genome => {
      if (requests.current.get(key) === controller && !controller.signal.aborted) {
        browserRef.current?.show({owner: owner.current, view: withRunCitation(genome, citationRef.current), select, tab});
      }
    }).catch(cause => {
      if (requests.current.get(key) === controller && !controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }).finally(() => {
      if (requests.current.get(key) === controller) {
        requests.current.delete(key);
        setBusy(requests.current.size > 0);
      }
    });
  };

  /** Moves the selection in every tab this session shows. */
  const updateSelection = (itemId: string, select: (id: string) => void): void => {
    browserRef.current?.updateGenomeSelection(owner.current, itemId, select);
  };

  /** Replaces item details, such as a saved verdict, in every tab this session shows. */
  const updateItemDetails = (details: ReadonlyMap<string, GenomeItem['details']>): void => {
    browserRef.current?.updateGenomeItemDetails(owner.current, details);
  };

  return {browser, busy, error, open, updateSelection, updateItemDetails, clearError: () => setError(undefined)};
}
