# Result presentation

Contract: [concept](concept.md#overview-and-detail-navigation).

- [x] Summarize run context, transfer coverage, protein outcomes, and structural validation from existing saved evidence.
- [x] Add selectable detail destinations with protein filters; preserve selection through Help and keep the selected investigation visible after resizing while page keys scroll the whole summary.
- [x] Move technical execution success, raw report paths, and whole-target unresolved-base totals to their detail tabs; keep failures and missing evidence visible.
- [x] Update workflow help and cover overview navigation, empty ratings, and short viewports in application tests.
- [x] Run lint, application tests, typecheck, build, local packaging, and Python tests. Environment-gated tests retain their existing skips.

## Validation and input-table refinement

- [x] Retain every validation message and original line number, without grouping; use Log Level/Message because the report has one source.
- [x] Space the validation findings heading and overview tables; allow a wider investigation-label column through the shared table component.
- [x] Show input roles, source databases, and saved names/paths; remove provenance jargon and duplicate success/structural-status messages from Overview while retaining failures and saved status on detail tabs.
- [x] Explain input terminology and common validation warnings, possible causes, and safe interpretation in workflow help.
- [x] Verify raw findings, paging, input identities, table sizing, and all required checks; environment-gated tests retain their existing skips.
- [x] Omit the source-path line from the Citation tab; retain its file path on Files and verify citation rendering.

## Shared result-tab spacing

- [x] Let Page own one blank line below navigation; start first sections, alerts, tables, and Markdown flush in both result presenters without changing internal section spacing.
- [x] Test the content position of every tab and isolate details. Remove assertions about the absence of deleted presentation elements.
- [x] Run lint, application tests, typecheck, build, and local packaging; existing environment-gated skips remain.

## Input names and file paths

- [x] Stretch overview table containers so long names use the available width.
- [x] List reference FASTA/GFF3 and target FASTA run copies and recorded local source paths, checking each path independently.
- [x] Cover long names, visible file paths, and local/remote input-path resolution; update workflow help.
- [x] Run lint, application tests, typecheck, build, local packaging, and Python tests; existing environment-gated skips remain.
