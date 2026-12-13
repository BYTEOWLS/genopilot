# Annotation-transfer run comparison

## Outcome

A researcher selects two or more completed annotation-transfer runs of the same species and sees their inputs and summary results side by side, with every input difference shown. An explicit export records the comparison.

## Scope and contract

- Selection: two or more saved runs from `discoverWorkflowRuns` (`src/workflows/run-discovery.ts`), chosen with `CheckboxGroup` on a `Page`. The researcher marks one of them as the baseline; the others follow in list order. No reordering gesture.
- Required, otherwise refused with the differing field named:
  - the same saved configuration except `inputs.*`, `run.*`, `resources.*`, and `genopilot.*`, which records the GenoPilot that saved it, not a setting; the implementation checksums cover the assessment code instead;
  - the same workflow version, observed tool versions, and assessment implementation checksums. Every assessment, fresh or refreshed, records them in `provenance/run.json` (`assessment.implementation_checksums`). Runs without them are not comparable until refreshed;
  - a current sequence-backed assessment from [task 02](done_02_annotation_transfer_assessment.md): `transfer-degraded`, `validation-failed`, `assessment-incomplete`, and older assessments are not comparable.
- Species: each run's reference organism and `tax_id` are shown from the shared genome facts in its input provenance; local files have none. The run selection warns that a comparison is only meaningful within one species; GenoPilot neither checks nor asks. No taxonomy lookup.
- Shown, never refused: reference provider, accession, and recorded release or version; checksums of `resolved/reference.fasta` and `resolved/reference.gff3`, the prepared annotation LiftOn used; target identity as the checksum of `resolved/target.fasta` plus its saved source. Runs whose references or targets differ are marked; runs with identical targets and references are flagged as duplicates. GenoPilot never orders references as older or newer.
- Metrics from each run's summary and recorded timing, grouped like the result tabs: Transfer, Model Evidence, Proteins, Validation, and Run Details (started, finished, duration, peak memory, CPUs, stage durations, machine), with differences from the baseline. Missing values are shown as not recorded, never as zero.
- Viewing is read-only: it only reads and joins persisted values, writes nothing, and starts no process.
- Export: an explicit action writes a new directory `<output root>/annotation-transfer-comparisons/<id>/` with `comparison.json`, through `writeNewFile` (`src/workflows/write-new-file.ts`). It records the GenoPilot and comparison implementation versions, the runs in order with their inputs and checksums, the checksums of every file read, the checked fields, each run's organism facts, and the metrics. It is a derived GenoPilot file, not a workflow result, and says so. It never overwrites and never writes into a compared run; failure or cancellation leaves no complete-looking export. Every row is also written as TSV and CSV; highlighted rows can be exported the same way as a TSV, CSV, or Excel table (written with Node's zlib, no dependency) beside their own `comparison.json`.
- Ownership: a non-UI module in `src/workflows/annotation-transfer/`; a screen built on `Page`, `Section`, `ParameterList`, and `Table` with a current row; documentation in `workflows/annotation-transfer/results.md` (*Comparing runs*), including that differences between runs with different references can come from the reference assembly, the annotation version, or the provider's gene models. The feature names no provider, organism, or upstream workflow.
- Excluded: other workflows; linking a target to the run that produced it; the MCP `compare_runs` tool; reopening an export; review verdicts.

## Acceptance criteria

- [x] Two or more runs show inputs and metrics side by side with differences from the baseline; differing references and targets are marked.
- [x] Each required-field mismatch is refused with the field named, tested per field.
- [x] Fresh and refreshed assessments record their implementation checksums; a run without them is not comparable and is offered a refresh.
- [x] Each run's organism facts are shown, and the run selection warns that only same-species comparisons are meaningful.
- [x] Degraded, invalid, incomplete, and older-assessment runs are not comparable and say why.
- [x] Missing or malformed summaries are reported, not treated as zero.
- [x] Viewing is read-only (tested); the export never overwrites, records its checksums, and leaves no complete-looking partial result.
- [x] Resizing keeps the selection and table usable; the screen works without color.
- [x] `results.md` and `CHANGELOG.md` describe the comparison; tests use synthetic run directories; required verification passes.
