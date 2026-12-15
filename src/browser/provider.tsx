import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import type {Document} from '../docs/documents.js';
import {documentView} from './documents.js';
import type {GenomeItem, GenomeView} from './contract.js';
import {packagedUrl} from '../package-root.js';
import {mainChannel, startBrowserServer, type BrowserServer} from './server.js';

export function openBrowser(url: string): Promise<void> {
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  return new Promise((resolve, reject) => {
    const child = spawn(command, [url], {stdio: 'ignore'});
    child.once('error', reject);
    child.once('exit', code => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Browser opener exited with code ${String(code)}; open the URL manually`));
      }
    });
  });
}

// The built page and IGV; a source checkout serves them after `pnpm build`.
const defaultAssetsDirectory = packagedUrl('dist/browser/assets/');

type DocumentSession = {owner: object; title: string; documents: Document[]; selectedId: string; select: (id: string) => void};
/** A genome view; `tab` names a browser tab other than the main one, so two views can be open side by side. */
type GenomeSession = {owner: object; view: GenomeView; select?: (id: string) => void; tab?: string | undefined};
type Session = DocumentSession | GenomeSession;
type BrowserContextValue = {
  application: {name: string; version: string};
  browserAvailable: boolean;
  /** Browser errors only; successful operations stay silent. */
  status?: string;
  show: (session: Session) => void;
  update: (session: DocumentSession) => void;
  /** Moves the selection in every tab the owner shows. */
  updateGenomeSelection: (owner: object, itemId: string, select: (id: string) => void) => void;
  /** Replaces item details, such as a saved verdict, in every tab the owner shows. */
  updateGenomeItemDetails: (owner: object, details: ReadonlyMap<string, GenomeItem['details']>) => void;
  detach: (owner: object) => void;
};
const BrowserContext = createContext<BrowserContextValue | undefined>(undefined);
export const useBrowserView = () => useContext(BrowserContext);

export function BrowserViewProvider({application, children, open = openBrowser, assetsDirectory = defaultAssetsDirectory}: {
  application: {name: string; version: string};
  children: React.ReactNode;
  open?: (url: string) => Promise<void>;
  assetsDirectory?: URL;
}): React.JSX.Element {
  const [status, setStatus] = useState<string>();
  // `pnpm build` writes the page and IGV together, so one file shows whether the browser is built.
  const browserAvailable = existsSync(new URL('index.html', assetsDirectory));
  const server = useRef<Promise<BrowserServer> | undefined>(undefined);
  // The session each tab shows, by tab; documents and most views use the main tab.
  const current = useRef(new Map<string, Session>());
  const opening = useRef(new Map<string, Promise<void>>());
  const disposed = useRef(false);
  const tabOf = (session: Session): string => 'view' in session && session.tab ? session.tab : mainChannel;
  const active = (session: Session): Session | undefined => {
    const shown = current.current.get(tabOf(session));
    return shown?.owner === session.owner ? shown : undefined;
  };
  const selectionCallback = (session: Session): ((id: string) => void) | undefined => session.select ? id => {
    const shown = active(session);
    if (shown) {
      shown.select?.(id);
      setStatus(undefined);
    }
  } : undefined;
  const updateSelection = (service: BrowserServer, session: Session): void => {
    if ('view' in session && session.view.selectedItemId) {
      service.updateGenomeSelection(session.view.id, session.view.selectedItemId, selectionCallback(session), tabOf(session));
    }
  };
  const publish = async (service: BrowserServer, session: Session): Promise<void> => {
    const view = 'view' in session ? session.view : documentView(session.title, session.documents, session.selectedId, application);
    await service.show(view, selectionCallback(session), tabOf(session));
  };
  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      current.current.clear();
      void server.current?.then(service => service.close()).catch(() => {});
    };
  }, []);
  const show = (session: Session): void => {
    const tab = tabOf(session);
    current.current.set(tab, session);
    setStatus(undefined);
    server.current ??= startBrowserServer({assets: assetsDirectory, onConnection: connected => {
      if (connected && !disposed.current) {
        setStatus(undefined);
      }
    }}).catch(error => {
      server.current = undefined;
      throw error;
    });
    void server.current.then(async service => {
      if (disposed.current || !active(session)) {
        return;
      }
      await publish(service, active(session)!);
      const shown = active(session);
      if (disposed.current || !shown) {
        return;
      }
      // Selection may have changed while preparing the reference and evidence.
      updateSelection(service, shown);
      if (!service.isConnected(tab) && !opening.current.has(tab)) {
        // Keep one launch pending per tab even when v is pressed again before the tab connects.
        const pending = Promise.resolve().then(() => open(service.urlFor(tab)));
        opening.current.set(tab, pending);
        try {
          await pending;
        } catch (error) {
          if (!disposed.current) {
            setStatus(`Browser could not open: ${error instanceof Error ? error.message : String(error)} · ${service.urlFor(tab)}`);
          }
        } finally {
          if (opening.current.get(tab) === pending) {
            opening.current.delete(tab);
          }
        }
      }
    }).catch(error => {
      if (!disposed.current && current.current.get(tab) === session && !(error instanceof Error && error.name === 'AbortError')) {
        setStatus(`Browser failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  /** The genome sessions the owner shows, by tab. */
  const ownedGenomes = (owner: object): [string, GenomeSession][] =>
    [...current.current].filter((entry): entry is [string, GenomeSession] => entry[1].owner === owner && 'view' in entry[1]);
  return <BrowserContext.Provider value={{application, browserAvailable, status, show,
    update: session => {
      if (current.current.get(mainChannel)?.owner === session.owner) {
        current.current.set(mainChannel, session);
        void server.current?.then(async service => {
          const shown = current.current.get(mainChannel);
          if (!disposed.current && shown?.owner === session.owner) {
            await publish(service, shown);
          }
        }).catch(() => {});
      }
    },
    updateGenomeSelection: (owner, itemId, select) => {
      for (const [tab, session] of ownedGenomes(owner)) {
        const next = {...session, view: {...session.view, selectedItemId: itemId}, select};
        current.current.set(tab, next);
        void server.current?.then(service => {
          if (!disposed.current && current.current.get(tab) === next) {
            updateSelection(service, next);
          }
        }).catch(() => {});
      }
    },
    updateGenomeItemDetails: (owner, details) => {
      for (const [tab, session] of ownedGenomes(owner)) {
        const items = session.view.items;
        if (!items) {
          continue;
        }
        const entries = items.entries.map(item => details.has(item.id) ? {...item, details: details.get(item.id)} : item);
        const next = {...session, view: {...session.view, items: {...items, entries}}};
        current.current.set(tab, next);
        void server.current?.then(service => {
          if (!disposed.current && current.current.get(tab) === next) {
            service.updateGenomeItemDetails(next.view.id, details, tab);
          }
        }).catch(() => {});
      }
    },
    detach: owner => {
      for (const [tab, session] of [...current.current]) {
        if (session.owner === owner) {
          current.current.delete(tab);
          void server.current?.then(service => service.detach(tab)).catch(() => {});
        }
      }
    },
  }}>{children}</BrowserContext.Provider>;
}
