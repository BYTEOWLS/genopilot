import React, {useRef, useState} from 'react';
import {Box, Text, useBoxMetrics, useInput, type DOMElement} from 'ink';
import type {Document, DocumentsLoader} from '../../docs/documents.js';
import {
  assessmentFacts,
  assessmentLabel,
  emptyAssessments,
  functionalOptions,
  molecularOptions,
  optionExplanation,
  variationOptions,
  type ReviewAssessments,
} from '../../workflows/annotation-transfer/review-assessments.js';
import type {ReviewGene} from '../../workflows/annotation-transfer/proteins.js';
import {
  markProblems,
  noteRequired,
  saveGeneVerdict,
  verdictLabels,
  verdicts,
  type GeneVerdict,
  type ReviewState,
  type Verdict,
} from '../../workflows/annotation-transfer/review-decisions.js';
import {ParameterList, type ParameterRow} from '../components/parameter-list.js';
import {SaveButton, type Shortcut} from '../components/page.js';
import {Section} from '../components/section.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {formatLocalDateTime} from '../utils.js';
import {useHomeSuspension} from '../home-navigation.js';

type Row = 'verdict' | keyof ReviewAssessments | 'note' | 'save';
const labelWidth = 16;

function toggle<T extends string>(options: readonly T[], selected: readonly T[], index: number): T[] {
  return options.filter((option, i) => selected.includes(option) !== (index === i));
}

/** The gene's verdict as a review panel line, with what the researcher must know about it. */
function verdictValue(gene: ReviewGene, saved: GeneVerdict | undefined, ratingSha256: string): {
  value: string;
  muted?: boolean;
  color?: string;
} {
  if (!saved) {
    return gene.reasons.length > 0 ? {
      value: 'not marked',
      muted: true,
    } : {
      value: 'not on the review list',
      muted: true,
    };
  }
  const notices = [
    gene.reasons.length === 0 && 'no longer listed',
    saved.ratingSha256 !== ratingSha256 && 'marked on an earlier rating',
  ].filter(Boolean);
  return {
    value: [verdictLabels[saved.verdict], formatLocalDateTime(saved.markedAt), saved.reviewer, ...notices].join(' · '),
    ...(notices.length > 0 ? {
      color: 'yellow',
    } : {}),
  };
}

function oneLine(text: string, width: number): string {
  const flat = text.replace(/\s+/g, ' ');
  return flat.length > width ? `${flat.slice(0, Math.max(0, width - 1))}…` : flat;
}

/**
 * The review panel Gene details shows on every tab: the saved verdict and note, and after `m` a
 * form to mark the gene. Each saved mark writes the next complete review decision; Esc saves nothing.
 */
export function useGeneReviewPanel({loadHelp, runDirectory, gene, review, inputActive, width, compact = false, onSaved, saveVerdict = saveGeneVerdict}: {
  loadHelp: DocumentsLoader;
  runDirectory: string;
  gene: ReviewGene;
  review?: ReviewState | {error: string};
  inputActive: boolean;
  width: number;
  /** One line without its heading, for a short terminal; the form still opens in full. */
  compact?: boolean;
  onSaved?: () => void;
  saveVerdict?: typeof saveGeneVerdict;
}) {
  const panelRef = useRef<DOMElement>(null);
  const panelMetrics = useBoxMetrics(panelRef);
  const [documents, setDocuments] = useState<Document[]>();
  const [editing, setEditing] = useState(false);
  const [row, setRow] = useState<Row>('verdict');
  const [verdict, setVerdict] = useState<Verdict>();
  const [fields, setFields] = useState(emptyAssessments);
  const [cursor, setCursor] = useState(0);
  const [note, setNote] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(0);
  // The form's keys, `h` included, belong to its fields; a running save must not be abandoned.
  useHomeSuspension(saving ? 'busy' : editing ? 'typing' : undefined);

  const state = review && 'ratingSha256' in review ? review : undefined;
  const saved = state?.latest?.genes.get(gene.referenceId);
  const original = saved?.assessments ?? emptyAssessments;
  const rows: Row[] = ['verdict'];
  if (verdict) {
    rows.push('genomic', 'molecular', 'functional');
  }
  rows.push('note', 'save');
  const multi = row === 'genomic' || row === 'molecular';
  const options = row === 'genomic' ? variationOptions : molecularOptions;
  const listed = gene.reasons.length > 0;
  const canMark = !!state && (listed || !!saved);
  // A gene no longer listed may keep or lose its verdict, but takes no new one.
  const choices: (Verdict | undefined)[] = listed ? [undefined, ...verdicts] : [undefined, saved?.verdict];

  const open = (): void => {
    if (!canMark) {
      return;
    }
    if (!documents) {
      // Missing help must not prevent marking. Retry on the next open.
      void loadHelp().then(setDocuments, () => setDocuments(undefined));
    }
    setVerdict(saved?.verdict);
    setFields(original);
    setCursor(0);
    setNote(saved?.note ?? '');
    setProblems([]);
    setRow('verdict');
    setDraft(current => current + 1);
    setEditing(true);
  };

  const save = async (): Promise<void> => {
    const unchanged = fields.functional === original.functional && fields.genomic.join() === original.genomic.join() &&
      fields.molecular.join() === original.molecular.join();
    if ((!verdict && !saved) || (verdict === saved?.verdict && unchanged && note.trim() === (saved?.note ?? ''))) {
      setEditing(false);
      return;
    }
    const found = markProblems({
      verdict,
      note,
      listed,
      previous: saved,
    });
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    setSaving(true);
    try {
      await saveVerdict({
        runDirectory,
        referenceId: gene.referenceId,
        listed,
        assessments: fields,
        verdict,
        note,
      });
      setEditing(false);
      onSaved?.();
    } catch (error) {
      // The draft and every earlier decision stay as they were.
      setProblems([error instanceof Error ? error.message : String(error)]);
    } finally {
      setSaving(false);
    }
  };

  useInput((input, key) => {
    if (saving) {
      return;
    }
    if (key.escape) {
      setEditing(false);
    } else if (key.tab || key.upArrow || key.downArrow) {
      const offset = key.upArrow || (key.tab && key.shift) ? -1 : 1;
      setCursor(0);
      setRow(rows[(rows.indexOf(row) + offset + rows.length) % rows.length]!);
    } else if (row === 'verdict' && (input === ' ' || key.leftArrow || key.rightArrow)) {
      const step = key.leftArrow ? -1 : 1;
      setVerdict(choices[(choices.indexOf(verdict) + step + choices.length) % choices.length]);
    } else if (multi && (key.leftArrow || key.rightArrow)) {
      const step = key.leftArrow ? -1 : 1;
      setCursor((cursor + step + options.length) % options.length);
    } else if (multi && input === ' ') {
      if (row === 'genomic') {
        setFields({
          ...fields,
          genomic: toggle(variationOptions, fields.genomic, cursor),
        });
      } else {
        setFields({
          ...fields,
          molecular: toggle(molecularOptions, fields.molecular, cursor),
        });
      }
    } else if (row === 'functional' && (input === ' ' || key.leftArrow || key.rightArrow)) {
      const step = key.leftArrow ? -1 : 1;
      const index = functionalOptions.indexOf(fields.functional);
      setFields({
        ...fields,
        functional: functionalOptions[(index + step + functionalOptions.length) % functionalOptions.length]!,
      });
    } else if (row === 'save' && key.return) {
      void save();
    }
  }, {
    isActive: inputActive && editing,
  });

  const valueWidth = Math.max(10, width - labelWidth);
  const unsetLabel = saved ? 'none (remove mark and assessments)' : 'none';
  let parameterRows: ParameterRow[];
  if (!state) {
    parameterRows = [
      {
        id: 'review.verdict',
        label: 'Annotation',
        value: review ? `verdicts cannot be read: ${'error' in review ? review.error : ''}` : 'reading…',
        ...(review ? {
          color: 'yellow',
        } : {
          muted: true,
        }),
      },
      {
        id: 'review.note',
        label: 'Note',
        value: '—',
        muted: true,
      },
    ];
  } else if (editing) {
    parameterRows = [
      {
        id: 'review.verdict',
        label: 'Annotation',
        value: verdict ? verdictLabels[verdict] : unsetLabel,
        choice: true,
      },
      {
        id: 'review.note',
        label: noteRequired(verdict) ? 'Note*' : 'Note',
        value: note === '' ? (noteRequired(verdict) ? 'Required' : 'Optional') : oneLine(note, valueWidth),
        muted: note === '',
        edit: {
          defaultValue: note,
          placeholder: 'What you saw and why',
          onChange: setNote,
        },
      },
    ];
  } else {
    parameterRows = [
      {
        id: 'review.verdict',
        label: 'Annotation',
        ...verdictValue(gene, saved, state.ratingSha256),
      },
      {
        id: 'review.note',
        label: 'Note',
        value: saved?.note ? oneLine(saved.note, valueWidth) : '—',
        muted: !saved?.note,
      },
    ];
  }
  // Keep the verdict and note compact. ParameterList wraps findings and their explanations.
  for (const parameterRow of parameterRows) {
    if (!parameterRow.edit) {
      parameterRow.value = oneLine(sanitizeTerminalText(parameterRow.value), valueWidth);
    }
  }
  if ((editing && verdict) || (!editing && !compact)) {
    const values = editing ? fields : original;
    const facts = assessmentFacts(values);
    if (!editing && !saved) {
      for (const fact of facts) {
        fact.value = '—';
      }
    }
    const assessmentRows: ParameterRow[] = [];
    for (const fact of facts) {
      const focused = editing && fact.id === `review.${row}`;
      let option = fact.value;
      if (focused && multi) {
        const current = options[cursor]!;
        option = assessmentLabel(current);
        const checked = values[row].some(value => value === current);
        const selected = values[row].length ? ` · Selected: ${fact.value}` : '';
        fact.value = `[${checked ? 'x' : ' '}] ${option} (${cursor + 1}/${options.length})${selected}`;
      }
      assessmentRows.push({
        ...fact,
        label: fact.label.split(' ')[0]!,
        choice: editing,
        muted: fact.value === '—',
      });
      if (focused) {
        const explanation = optionExplanation(documents ?? [], fact.label, option);
        if (explanation) {
          assessmentRows.push({
            id: 'review.explanation',
            label: '',
            value: explanation,
            muted: true,
          });
        }
      }
    }
    parameterRows.splice(1, 0, ...assessmentRows);
  }

  if (compact && !editing) {
    const [verdictRow, noteRow] = parameterRows;
    const line = `Review: ${verdictRow!.value}${noteRow!.value === '—' ? '' : ` · ${noteRow!.value}`}`;
    return {
      element: <Text wrap="truncate" color={verdictRow!.color}>{sanitizeTerminalText(line)}</Text>,
      restingHeight: 1,
      editing,
      open,
      shortcuts: [canMark && 'm — Mark'] as Shortcut[],
      back: undefined,
    };
  }
  const element = (
    <Section title="Review">
      <ParameterList
        key={draft}
        rows={parameterRows}
        selectedId={editing ? `review.${row}` : undefined}
        inputActive={inputActive && editing && !saving}
        labelWidth={labelWidth}
      />
      {editing ? <SaveButton label="Save mark" selected={row === 'save'} busyLabel={saving ? 'Saving mark…' : undefined} /> : null}
      {editing ? problems.map(problem => <Text key={problem} color="red" wrap="truncate">{sanitizeTerminalText(problem)}</Text>) : null}
    </Section>
  );
  const shortcuts: Shortcut[] = editing ? [
    'Tab/↑/↓ — Field',
    (row === 'verdict' || row === 'functional') && 'Space/←/→ — Change',
    multi && '←/→ — Option',
    multi && 'Space — Toggle',
    row === 'save' && 'Enter — Save mark',
  ] : [
    canMark && 'm — Mark',
  ];
  return {
    element: <Box ref={panelRef} flexDirection="column" flexShrink={0}>{element}</Box>,
    // While marking, cover the bottom of the evidence rather than switching sequence layouts.
    restingHeight: compact ? 1 : Math.max(7, editing ? 0 : panelMetrics.height),
    editing,
    open,
    shortcuts,
    /** Esc is the panel's while it is open. */
    back: editing ? 'Cancel mark' : undefined,
  };
}
