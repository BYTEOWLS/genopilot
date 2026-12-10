import React, {createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {Box, Text, useBoxMetrics, useInput, type DOMElement} from 'ink';
import {Alert, Spinner} from '@inkjs/ui';
import {useHomeSuspensionState} from '../home-navigation.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {mutedColor} from '../theme.js';
import {ValidationError} from './validation-error.js';
import {useBrowserView} from '../../browser/provider.js';

/** A shortcut hint such as `n — Add`; false or undefined entries are skipped. */
export type Shortcut = string | false | undefined;

export type PageProps = {
  title: string;
  /** Short muted text after the title, such as a count. */
  detail?: string;
  description?: string;
  /** Shown right under the title, before the description, such as a tab bar. */
  header?: React.ReactNode;
  /**
   * Screen-specific shortcuts; components inside the page, such as a selectable list, add theirs
   * first, and Esc and the home shortcut are always appended.
   */
  shortcuts?: readonly Shortcut[];
  /** What Esc does here; false only while nothing may be left, such as a running workflow. */
  back?: string | false;
  /** Measured page chrome (including EditPage actions) and surrounding application chrome. */
  onChromeHeight?: (height: number, surroundingHeight: number) => void;
  children?: React.ReactNode;
};

type RegisterShortcuts = (id: string, shortcuts: readonly string[]) => void;

const PageShortcutsContext = createContext<RegisterShortcuts | undefined>(undefined);

/**
 * Adds shortcuts of a component inside a `Page`, such as a selectable list's keys, to the page's
 * shortcut line, ahead of the screen's own; empty or blank entries add nothing.
 */
export function usePageShortcuts(shortcuts: readonly Shortcut[]): void {
  const register = useContext(PageShortcutsContext);
  const id = useId();
  const shown = shortcuts.filter((shortcut): shortcut is string => typeof shortcut === 'string' && shortcut.length > 0);
  const key = shown.join('\n');
  useEffect(() => {
    register?.(id, shown);
  }, [register, id, key]);
  useEffect(() => () => register?.(id, []), [register, id]);
}

/** The home shortcut as it applies now: typed into a focused field, or waiting for running work. */
function homeShortcut(suspension: ReturnType<typeof useHomeSuspensionState>): string | undefined {
  switch (suspension) {
    case 'typing':
      return undefined;
    case 'busy':
      return 'h — Home, once the current work finishes';
    default:
      return 'h — Home';
  }
}

type ChromeReporter = NonNullable<PageProps['onChromeHeight']>;

/** Ink notifies these hooks after layout, including shortcut and sibling reflows. */
function PageChromeMetrics({pageRef, contentRef, report}: {
  pageRef: React.RefObject<DOMElement | null>;
  contentRef: React.RefObject<DOMElement | null>;
  report: ChromeReporter;
}): null {
  const rootRef = useRef<DOMElement>(null);
  useEffect(() => {
    let root = pageRef.current;
    while (root?.parentNode) {
      root = root.parentNode;
    }
    rootRef.current = root;
  });
  const page = useBoxMetrics(pageRef);
  const content = useBoxMetrics(contentRef);
  const root = useBoxMetrics(rootRef);
  useLayoutEffect(() => {
    if (page.hasMeasured && content.hasMeasured && root.hasMeasured) {
      report(Math.max(0, page.height - content.height), Math.max(0, root.height - page.height));
    }
  }, [page.height, page.hasMeasured, content.height, content.hasMeasured, root.height, root.hasMeasured, report]);
  return null;
}

function FormChromeMetrics({actionsRef, page, surrounding, report}: {
  actionsRef: React.RefObject<DOMElement | null>;
  page: number;
  surrounding: number;
  report: ChromeReporter;
}): null {
  const actions = useBoxMetrics(actionsRef);
  useLayoutEffect(() => {
    if (actions.hasMeasured) {
      report(page + actions.height, surrounding);
    }
  }, [actions.height, actions.hasMeasured, page, surrounding, report]);
  return null;
}

/**
 * The frame every screen shares: a bold, underlined title with an optional muted detail and
 * description, the screen's content, and one shortcut line that always ends with Esc and Home.
 */
export function Page({
  title,
  detail,
  description,
  header,
  shortcuts = [],
  back = 'Back',
  onChromeHeight,
  children,
}: PageProps): React.JSX.Element {
  const suspension = useHomeSuspensionState();
  const browser = useBrowserView();
  const pageRef = useRef<DOMElement>(null);
  const contentRef = useRef<DOMElement>(null);
  const [registered, setRegistered] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const register = useCallback<RegisterShortcuts>((id, values) => {
    setRegistered(current => {
      if (values.length === 0 && !current.has(id)) {
        return current;
      }
      const next = new Map(current);
      if (values.length === 0) {
        next.delete(id);
      } else {
        next.set(id, values);
      }
      return next;
    });
  }, []);
  const line = [
    ...[...registered.values()].flat(),
    ...shortcuts.filter((shortcut): shortcut is string => typeof shortcut === 'string' && shortcut.length > 0),
    back === false ? undefined : `Esc — ${back}`,
    homeShortcut(suspension),
  ].filter((shortcut): shortcut is string => shortcut !== undefined);
  return (
    <PageShortcutsContext.Provider value={register}>
      <Box ref={pageRef} flexDirection="column">
        <Text wrap="truncate">
          <Text bold underline>{sanitizeTerminalText(title)}</Text>
          {detail ? <Text color={mutedColor}> · {sanitizeTerminalText(detail)}</Text> : null}
        </Text>
        {header ? <Box marginTop={1}>{header}</Box> : null}
        {description ? (
          <Box marginTop={header ? 1 : 0}>
            <Text color={mutedColor} wrap="wrap">{description}</Text>
          </Box>
        ) : null}
        <Box ref={contentRef} marginTop={1} flexDirection="column">
          {children}
        </Box>
        {browser?.status ? <Alert variant="error">{sanitizeTerminalText(browser.status)}</Alert> : null}
        <Box marginTop={1}>
          {/* Non-breaking spaces inside each shortcut, so the line only wraps between shortcuts. */}
          <Text color={mutedColor} wrap="wrap">{line.map(shortcut => shortcut.replaceAll(' ', '\u00a0')).join(' · ')}</Text>
        </Box>
        {onChromeHeight ? <PageChromeMetrics pageRef={pageRef} contentRef={contentRef} report={onChromeHeight} /> : null}
      </Box>
    </PageShortcutsContext.Provider>
  );
}

/** A form's save action, shown as a button row the form selects like any other row. */
export function SaveButton({
  label,
  selected,
  busyLabel,
}: {
  label: string;
  selected: boolean;
  /** Shown with a spinner instead of the button while saving. */
  busyLabel?: string;
}): React.JSX.Element {
  if (busyLabel) {
    return <Spinner label={sanitizeTerminalText(busyLabel)} />;
  }
  return (
    <Text color={selected ? 'cyan' : undefined} bold={selected} wrap="truncate">
      {selected ? '› ' : '  '}[ {sanitizeTerminalText(label)} ]
    </Text>
  );
}

/** A button on an action line, such as a form's secondary action beside its save button. */
export type ActionButton = {
  id: string;
  label: string;
  /** Shown with a spinner instead of the button while the action runs. */
  busyLabel?: string;
};

/**
 * Buttons side by side on exactly one line; labels are truncated when narrow, so callers can
 * count the line as one row. While one of them is selected, ←/→ move along the line and stop at
 * its ends; the form keeps every other key.
 */
export function ActionLine({
  actions,
  selectedId,
  onSelect,
  inputActive,
}: {
  actions: readonly ActionButton[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  inputActive: boolean;
}): React.JSX.Element {
  const current = actions.findIndex(action => action.id === selectedId);
  useInput((_input, key) => {
    let next = current;
    if (key.leftArrow) {
      next = Math.max(0, current - 1);
    } else if (key.rightArrow) {
      next = Math.min(actions.length - 1, current + 1);
    }
    if (next !== current) {
      onSelect(actions[next]!.id);
    }
  }, {isActive: inputActive && actions.length > 1 && current >= 0});
  return (
    <Box columnGap={1}>
      {actions.map(action => (
        <SaveButton key={action.id} label={action.label} selected={action.id === selectedId} busyLabel={action.busyLabel} />
      ))}
    </Box>
  );
}

/**
 * A page for editing: the form's rows, then its save button and further actions on one line,
 * then the problems that stopped the last save. The form validates when its save button is pressed
 * and passes what it found here; it keeps its own row selection and keys, except ←/→ on the
 * action line, which this page handles.
 */
export function EditPage({
  saveLabel,
  saveSelected,
  savingLabel,
  saving = false,
  problems = [],
  problemsTitle = 'Not saved:',
  after,
  actions = [],
  selectedAction,
  onSelectAction,
  inputActive = false,
  children,
  onChromeHeight,
  ...page
}: PageProps & {
  saveLabel: string;
  saveSelected: boolean;
  saving?: boolean;
  savingLabel?: string;
  /** Why the last save was refused; nothing is shown while empty. */
  problems?: readonly string[];
  problemsTitle?: string;
  /** Other notes below the button, such as a confirmation that the save succeeded. */
  after?: React.ReactNode;
  /** Further buttons after the save button, selected by the form like any other row. */
  actions?: readonly ActionButton[];
  /** The id of the selected action, if one is. */
  selectedAction?: string;
  /** Called with `save` or an action's id when ←/→ move along the action line. */
  onSelectAction?: (id: string) => void;
  /** Whether ←/→ move along the action line while one of its buttons is selected. */
  inputActive?: boolean;
}): React.JSX.Element {
  const save: ActionButton = {
    id: 'save',
    label: saveLabel,
  };
  if (saving) {
    save.busyLabel = savingLabel ?? 'Saving…';
  }
  const actionsRef = useRef<DOMElement>(null);
  const [chrome, setChrome] = useState({
    page: 0,
    surrounding: 0,
  });
  const measureChrome = useCallback((pageHeight: number, surrounding: number): void => {
    setChrome(current => current.page === pageHeight && current.surrounding === surrounding ? current : {
      page: pageHeight,
      surrounding,
    });
  }, []);
  return (
    <Page {...page} onChromeHeight={onChromeHeight ? measureChrome : undefined}>
      {children}
      <Box ref={actionsRef} flexDirection="column">
        <Box marginTop={1}>
          <ActionLine
            actions={[save, ...actions]}
            selectedId={saveSelected ? 'save' : selectedAction}
            onSelect={id => onSelectAction?.(id)}
            inputActive={inputActive && onSelectAction !== undefined}
          />
        </Box>
        <ValidationError title={problemsTitle} problems={[...problems]} />
        {after}
        {onChromeHeight ? <FormChromeMetrics actionsRef={actionsRef} page={chrome.page} surrounding={chrome.surrounding} report={onChromeHeight} /> : null}
      </Box>
    </Page>
  );
}
