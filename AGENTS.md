# AGENTS.md

## Scope

GenoPilot is a guided terminal interface and npm package for running curated, reproducible genome workflows. It configures and starts packaged Snakemake workflows; every workflow remains runnable directly through Snakemake without the TUI.

Keep the package independent of private research data, machine-specific paths, and any single project's organisms, samples, or accessions.

## Repository map

- `src/` — TypeScript/Ink CLI.
- `docs/` — general documentation, shown on GitHub and in the application's Help; it never names a workflow.
- `workflows/` — packaged Snakemake assets, one directory per workflow with its entry Snakefile, manifest, parameter definitions, `README.md` documenting its science and outputs, `results.md` explaining its result page, `citation/` with its machine-readable references, methods template, and the wording of setting values in it, and optionally `development.md` with maintainer notes that are not packaged. Each workflow also holds its own `rules/*.smk`, `scripts/*.py`, and `envs/<name>/environment.yaml`; `shared/` holds only what several workflows use, including `logging/` (the Snakemake logger plugin that records structured run events).
- `runtime/` — the Pixi workspace (`pixi.toml` and `pixi.lock`) that guided setup installs Snakemake, Conda, and Python from.
- `tests/` — TypeScript application tests plus Python tests for the workflow and shared scripts and for direct-Snakemake execution.
- `tests/fixtures/` — small synthetic, redistributable FASTA/GFF3 fixtures with known expected results.
- [`resources/concepts/README.md`](resources/concepts/README.md) — concept index and status; completed designs live in `resources/concepts/completed/`.
- [`resources/releases/README.md`](resources/releases/README.md) — release index; each version has its own scope and numbered work files.
- [`resources/later.md`](resources/later.md) — unscheduled, deferred, and optional work.
- A concept directory may hold a `science-background.md` with design-time research, such as the tools considered; the science researchers need, with tool references, belongs in the workflow README.

## Architecture boundaries

- Use TypeScript, Ink, and React.
- Use pnpm for development and dependency management. Keep dependency versions exact.
- Prefer Node built-ins over additional runtime dependencies.
- Always use braces for control-flow statements, including single-line `if` branches.
- Keep ternaries to one simple choice; use `if` blocks instead of nested ternaries or conditional spreads.
- Honor the Snakemake and interaction boundaries below. The TypeScript application must not implement a second scheduler.
- Discover workflows through packaged manifests. Never hard-code workflow names, sample names, isolate counts, exclusions, local paths, or private accessions.
- Resolve packaged resources relative to the installed application rather than the caller's working directory.

## Snakemake and interaction boundaries

- Use Snakemake as the only workflow scheduler.
- Keep every workflow runnable directly without the TUI.
- Validate configurations only in the application. Snakefiles trust the saved `config.yaml` and its snapshots and do not repeat that validation in Python; direct runs are supported only with unmodified packaged workflows and application-saved configurations. Validation a run needs — resolved inputs, input files, and intermediate outputs — stays in the workflow's rules.
- Keep Snakemake rules non-interactive.
- Stop at explicit decision targets, let the TUI save decisions to YAML, and then invoke the next target.
- Reuse completed upstream artifacts when only decisions or reports change.
- Preserve diagnostic outputs rather than overwriting evidence with final decisions.

Write rule scripts against the standard library only, so their tests run without a provisioned environment. Give a rule a `params:` function only when an argument is not already a fixed literal, and let that function take `wildcards` alone, repeating its rule's paths as literals: a params function that declares an `input` or `output` parameter is not recorded in Snakemake's per-job metadata, so a configuration-only change would silently fail to trigger a rerun.

Validate imported artifacts and record their checksums, versions, configuration compatibility, and generated/imported/cached origin. An input file from outside the workflow is `imported`, including a verified reuse of the NCBI download cache (recorded through `downloaded: false`); `cached` is reserved for a stage whose results are reused from elsewhere instead of computed in this run. Never manipulate timestamps to trick Snakemake. Clearly label cached or imported stages and never simulate expensive computation.

## Scientific and reproducibility guidelines

- Pin Snakemake, bioinformatics tools, databases, and environment definitions.
- Record effective configuration, decisions, commands, logs, versions, checksums, and reference accessions for every run.
- Never silently resolve ambiguities or annotation conflicts.
- Validate inputs and intermediate outputs (FASTA, GFF3, alignments, variant calls, proteins) before dependent stages run.
- Use the same versions, parameters, and databases when comparing genomes.

## Runtime and interaction

- Assume users install Node manually. Verify or bootstrap the approved Pixi runtime only with explicit consent and verified downloads. Install Snakemake and Conda together so Snakemake can provision rule-specific environments.
- Do not describe tooling as ready until its compatibility has been validated against configured requirements.
- Let Snakemake provision pinned per-rule environments; do not run bioinformatics tools directly as an alternative execution path.
- Show exact commands. Capture complete Snakemake stdout and stderr separately from the Ink dashboard.
- Propagate cancellation to Snakemake and wait for cleanup before exiting. Recheck cancellation after asynchronous setup and before spawning; cancelled setup must close any opened logs without starting a process.
- Keep unavailable commands visibly marked as placeholders; never imply incomplete behavior works.
- Keep layouts responsive to terminal resizing and usable without color.
- Use the alternate-screen buffer for the interactive application to avoid polluting terminal history during rerenders.
- The mouse wheel acts like ↑/↓ everywhere, through the shared input translation in `src/ui/mouse-wheel.ts`; screens never handle mouse input themselves.
- A user-requested interactive exit requires two `Ctrl+C` presses within two seconds. Do not bind `q`, Escape, or a menu command to exit.
- Before changing a screen, inspect comparable screens and `src/ui/components/`; reuse their interaction patterns and shared components rather than inventing screen-specific equivalents. Keep navigation, focus, selection, actions, validation, and shortcuts consistent across screens.
- Group related information with the shared `Section` component (see below) or the shared `TabBar` and its existing key bindings. Do not introduce alternate section switchers, cycling controls, or new navigation gestures without explicit agreement. Tabs must not compete with form-field navigation for the same keys.
- A list of one-line items uses `SelectableList` or `SelectableTable` from `src/ui/components/selectable-list.tsx`: they own wrap-around ↑/↓, PageUp/PageDown, the visible window, the position line, and their shortcuts on the `Page` shortcut line. While a list is active, its screen leaves those keys alone. Layouts with multi-line items, group headings, or keys shared with form fields keep their own handling.
- Use shared field, parameter-list, table, and validation components where they fit. When a demonstrated need requires changing a shared pattern, update its component and affected callers together; do not create a parallel implementation or a speculative abstraction.
- Build every screen on the shared `Page` component (title, optional description, content, shortcut line ending in Esc and `h — Home`) and forms on `EditPage`, whose save button is a selectable row. In forms, Tab and the arrow keys move between fields; Enter only activates the selected button (or opens the file browser on a path field) and never moves on or submits from a text field. Validation runs when the save button is pressed and its problems are shown by `EditPage`.

### Shared sections

- Use `Section` from `src/ui/components/section.tsx` for headed content groups on new or changed pages; do not hand-build another heading/container component. Existing content renderers such as `SectionList` compose it rather than duplicating its layout.
- API: required `title` (string) and `children`; optional `border` (default `false`) and `marginTop` (default `1`, use `0` for a first/flush section). The heading is bold, sanitized, and truncated to one line. Borders use one shared rounded style and horizontal padding; nested sections do not inherit them. Each nested `Section` automatically adds two spaces of indentation, including through ordinary wrapper components; callers must not add their own nesting offset.
- Children compose existing `ParameterList`, fields, choosers, tables, lists, or nested `Section`s. Nest read-pair sections inside their read-set section. Keep input, focus, validation, and data handling in the existing components/caller, not in `Section`; do not introduce a parallel row/form schema.
- Prefer borderless sections. Use `border` only for an intentional panel, not to distinguish every group. Account for the heading, spacing, and, when enabled, two border lines and horizontal padding in viewport sizing. Keep focused fields, current headings, and save actions visible across resizing. Specialized table/log/Markdown borders are not section layouts.

## Data contracts

- Use YAML for workflow configuration and saved decisions.
- Use TSV for tabular metadata and results where appropriate.
- Use JSONL only for structured progress events.
- Preserve generated, imported, and cached provenance distinctions in all run views.

## Implementation design

- Follow the KISS principle: choose the simplest design that satisfies the current, demonstrated requirement.
- Treat the architecture as provisional. Build small, clear implementations that are easy for humans to read and revise, including when written agentically.
- Non-empty object literals, object types, and interfaces must be multiline, with one member per line; apply recursively. Empty `{}` may stay inline. Prettier is opt-in: run only on explicitly requested files or folders, never automatically or through CI/hooks; it does not fully enforce this layout rule.
- Organize by feature and cohesive responsibility: screens in `src/ui/` compose presentation and interactions; non-UI behavior belongs in feature modules that do not depend on React or Ink.
- Give replaceable implementations explicit TypeScript contracts (`type` or `interface`). Use functions and typed objects naturally; use classes when they meaningfully own state or lifecycle, not merely to group functions.
- Keep module exports intentional and implementation details local. Features with a root `api.ts` expose cross-feature access only through that file; imports within the feature remain unrestricted. `pnpm lint` enforces this for `src/accessions/`; implementation tests may import internals. Export only demonstrated consumer needs, not concrete providers or unused helpers. Colocate types and constants with their owning behavior unless they form a genuinely shared contract; do not collect unrelated definitions in model or utility files.
- Entry modules and operation coordinators should reveal composition and flow. Extract cohesive stages when details obscure that flow, keeping resource ownership, cancellation, and rollback visible. Follow consistent patterns for equivalent implementations.
- Generalize, abstract, or decouple only when a concrete second use or demonstrated problem requires it.
- Do not add speculative fields, abstractions, extension points, or execution behavior merely because they might become useful later.
- Keep the active task small. Move ideas that are not needed for the current task to [`resources/later.md`](resources/later.md).
- Prefer a deliberate later schema or interface revision over premature complexity, while preserving explicit versioning and migration boundaries where persisted data requires them.
- Treat performance as a non-functional requirement: runs should fit a time, disk, and memory budget a researcher can plan for, also on slower machines. Measure before optimizing, and avoid work that grows with the square of the cohort or genome where a linear approach is as simple. A deep performance review is deferred ([`resources/later.md`](resources/later.md#performance-review)).

## Planning

In plan mode, discuss the approach in plain text first; call ExitPlanMode only when the user says the plan is ready.

### Concepts

- Plan in release tasks by default. Create a concept only for a design that spans releases, is not yet scheduled, or defines a contract between features. A feature delivered within one release needs only its release task; its lasting contract goes into the documentation the delivery updates (the workflow's `README.md` and `results.md`, `docs/`), which stays authoritative after delivery.
- Read `resources/concepts/README.md`, the owning concept, and its tasks before work; follow existing step order.
- Use `resources/concepts/<name>/{concept,tasks}.md`; completed folders live under `completed/`. Omit `tasks.md` only when there is no tracked work.
- `concept.md`: durable ownership, contracts, scientific boundaries, invariants; current design, not history. `tasks.md`: ordered checkboxes, temporary details, implementation decisions, and links to supporting step files. State rules once; link rather than duplicate.
- Update design, task checkboxes, and index status (**not started**, **in progress**, **done**) with each behavior change. A design alone is not implementation progress.
- After the last required step, retain all files, move the folder to `completed/`, and update all references and its index row.
- Optional ideas belong in an open concept's `nice-to-have.md`; on completion move them to `resources/later.md`, grouped by concept. Starting one moves it into `tasks.md` and reopens the folder. Unassigned debt stays in `later.md` until assigned.

### Releases

- Use `resources/releases/<version>/README.md` for goal, scope checkboxes, delivery order, and completion index; retain release records.
- Every outcome gets a stable numbered file (`01_system_check.md`); never renumber when priorities change. README delivery order wins.
- Concept-backed files only state included steps, dependencies, exclusions, and links to authoritative concept/tasks. Other files cover one independently deliverable outcome.
- Detail-file order: title, `## Outcome`, `## Scope and contract` (or `## Investigation and ownership`), `## Acceptance criteria` with observable checkboxes.
- Name authoritative owners/values, compatibility and migration boundaries, unresolved decisions, and relevant failure/retry/cancellation cases. Do not repeat repository rules or require issues; link existing issues only for useful context.
- Read release README, detail file, and linked concepts before work. On delivery, tick the release entry, prefix its file with `done_`, and update links together. Already-finished work is also checked and uses `done_`.
- Move selected work out of `later.md`; concept tasks own implementation order, releases own scope/acceptance. No parallel global task list.

## Package and documentation

- Keep all texts short: documentation, changelog entries, comments, plans, and replies. READMEs describe the current state and essentials for their audience; developer READMEs prioritize ownership, contracts, constraints, and verification entry points for humans and agents. Omit implementation history and repeated code details unless they explain a constraint needed for future development; link retained evidence instead. Keep detail only when shortening would lose necessary meaning.
- Treat `package.json` as the source for the displayed command name, description, author, and version.
- Keep installation and developer documentation in [`README.md`](README.md), user documentation in `docs/`, and package changes in [`CHANGELOG.md`](CHANGELOG.md).
- Keep all documentation a researcher reads in Markdown that GitHub and the application render alike, using only the subset in [`resources/concepts/completed/workflow-documentation/concept.md`](resources/concepts/completed/workflow-documentation/concept.md); do not write help texts in TypeScript.
- Document TUI usage (screens, keys, navigation) in `docs/`, not in the README.
- Workflows document themselves by convention: each workflow's inputs, parameters, steps, scientific decisions, outputs, and a `## Tools` table in its `workflows/<id>/README.md`, and its result page in `workflows/<id>/results.md`, updated in the same change as the workflow. Its `citation/references.json` lists the README's references and maps each `## Tools` row to them; a test keeps the two equal. The README only lists the supported workflows with a link; `docs/` and shared code never name a workflow, so a new workflow changes nothing shared.
- Write version numbers only where they are pinned (`src/tooling/policy.ts`, `runtime/pixi.toml` and its lock, `package.json`, and `workflows/*/envs/`); documentation names tools and links those files instead of repeating versions.
- Use pnpm to build and pack locally, and npm for global test installation.
- Ensure packed artifacts contain the compiled CLI, packaged workflows, and package documentation, but not source data, private files, tests, or development-only configuration.

## Git workflow

- Develop trunk-based on `main`, which must always pass CI.
- Make every change on a short-lived `feat/…` or `fix/…` branch unless told otherwise; one branch holds a whole feature. Never commit directly to `main`.
- Do not commit automatically. Commit only when explicitly requested.
- Release by tagging `vX.Y.Z` on `main`; versions stay in the `0.x.x` range while contracts are unstable. Published npm versions are immutable.
- Keep commit messages concise and use scoped Conventional Commit prefixes: `docs(<scope>):` for documentation and design concepts, `feat(<scope>):` for new features, and the corresponding `fix`, `refactor`, `test`, or `chore` prefix for other changes. Use a meaningful scope, such as `docs(concepts):` or `feat(browser):`.
- Do not add `Co-Authored-By` trailers or any AI/tool attribution.

## Privacy and repository hygiene

- Never commit or attach raw sequencing data, unpublished assemblies, restricted workbooks, credentials, API keys, or collaborator data — including in issues, fixtures, and pull requests.
- Keep downloaded databases, generated environments, run workspaces, and results out of Git.
- Commit only small synthetic fixtures with documented origin, schemas, workflow definitions, environment files, and documentation.

## Verification

Include proportionate tests with each change. Add integration tests for meaningful process, filesystem, package, or Snakemake contracts; do not duplicate covered behavior merely for crossing a boundary.

Before considering a change complete, run:

```bash
pnpm lint
pnpm test
pnpm typecheck
pnpm build
pnpm pack:local
```

After changing anything under `workflows/`, also run:

```bash
python3 -m unittest discover -s tests -p "test_*.py"
```

Direct-Snakemake execution tests skip themselves unless the pinned `snakemake` is on `PATH`; per-rule Conda provisioning is opt-in through `RUN_SNAKEMAKE_CONDA_INTEGRATION=1`.

While the browser UI is changing rapidly, do not create, restore, maintain, or run browser-specific tests, including browser integration tests and browser-specific cases embedded in CLI test files. Keep existing browser tests parked in the Git-ignored `.parked-tests/browser/` folder, outside the active test tree, until the user explicitly asks to resume browser testing. Do not include this folder in test discovery, CI, or packaged artifacts. Normal CLI tests, typechecking, builds, and packaging checks remain required.

Tests should cover visible states, input behavior, cancellation/exit behavior, resizing, and failure paths. Treat UI labels as mutable presentation text: do not assert exact command, workflow, field, or screen labels, and do not use those labels as behavioral selectors. Test functionality through stable IDs, injected callbacks, state transitions, and observable outcomes instead. Inject external checks and process runners so unit tests do not depend on locally installed bioinformatics tooling.

Do not write tests that depend on real timing: no fixed sleeps before an assertion, no short real timers, and no wall-clock durations. CI runners are much slower than a development machine, so such tests flake there. Wait on observable state with the helpers in `tests/wait.ts`, use mocked timers where they work, and otherwise leave the behavior untested.
