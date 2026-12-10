# Site-specific VEuPathDB annotation preparation

## Outcome

Fresh VEuPathDB downloads prepare annotations for LiftOn using an explicit site policy, while retaining the untouched provider download and making every transformation visible. No feature-types file or LiftOn patch is needed for this change.

Status: done. This file owns implementation order and acceptance; no concept is required. The researcher approved the contract below. Existing accessions and runs are disposable tests: redownload and rerun explicitly, without migration or backfill.

## Scope and contract

### Ownership and site selection

- Keep policy selection, GFF3 processing, diagnostics, and provenance inside `src/accessions/provider/veupathdb/`. The provider's download coordinator selects processing by the validated reference's site.
- Initially enable the same normalization for every currently supported site in `sites.ts`: FungiDB, MicrosporidiaDB, HostDB, ToxoDB, and PlasmoDB. Assume the naming convention is shared; do not describe that assumption as live verification of every site.
- Declare policy per site so maintainers can enable, disable, or vary processing for all or a subset of sites. Share the actual normalizer internally; do not duplicate implementations or build a general plugin framework. Adding a site requires an explicit policy choice.
- Keep site checks out of shared accession code, workflows, and screens. Do not add a generic provider preprocessing hook, change other providers, or add a user toggle. Existing provider fact/projection contracts carry preparation evidence and user summaries.

### Exact normalization rules

Apply to GFF3 feature rows whenever the site's policy enables normalization, independently of mitochondrial inclusion:

1. Replace column 3 only when it is exactly `protein_coding_gene`, with `gene`.
2. Wherever `ebi_biotype` is present, preserve it and add `gene_biotype` with the same value if that attribute is absent.
3. If both attributes already exist and their decoded values agree, preserve them unchanged. If they disagree, reject preparation with a diagnostic identifying the feature (or line when no ID exists) and conflicting values. Never overwrite either value.
4. Reject malformed or ambiguous biotype attributes rather than guessing; attribute names are exact, and GFF3 escaping must be respected. Do not perform substring replacement across the line.
5. Leave every other feature type and field unchanged, including `ncRNA_gene`, `pseudogene`, transcript/exon/CDS/UTR types, IDs, Parent relationships, coordinates, strands, phases, unrelated attributes, comments, and directives. Do not infer missing biotypes or repair models.

The transformation is idempotent. Running it on an already prepared annotation adds nothing and changes no feature types. Preserve byte-identical downloaded evidence even when zero transformations are required. Existing unsupported-input checks, including mitochondrial filtering's embedded-FASTA refusal, must not be bypassed.

### Download preparation and publication

- Use the existing staged download path: retain the original download, apply mitochondrial exclusion when requested, normalize the retained GFF3, then verify and publish through existing cache ownership.
- Keep the raw provider bytes under `original/`. Mitochondrial filtering and normalization must not overwrite those originals with an intermediate result. A single raw GFF3 backs both preparation records; retaining intermediate copies is not required.
- Normalization applies to whole-genome and `__nuclear` downloads. Preserve the current mitochondrial choice, reference parameters, accession identity, release pinning, and genomic-pair classification behavior.
- Annotation-only requests normalize their published GFF3. With mitochondrial exclusion, the genomic pair is still fetched for classification as today. Classification-only/unselected files must not leak into published artifacts.
- Do not fetch annotation merely to normalize a FASTA-only request when mitochondrial classification would not otherwise require it. Missing optional annotation retains its existing unavailable/not-requested behavior.
- Partial refresh preserves verified unselected artifacts and their independent preparation records. Do not imply an older unselected artifact received the latest request's transformations.
- Conflict, malformed input, transfer/write failure, or cancellation refuses publication and preserves the previous verified copy. Reuse existing locking, rollback, and cancellation ownership; do not mutate a published cache in place.
- A cache hit reuses and reports saved evidence; opening or reusing an accession never normalizes it retroactively. No accession/cache/configuration identity or schema migration is required. Users explicitly redownload old accessions and rerun workflows.

### Full researcher transparency

- Before explicit download confirmation, explain that the site's annotation preparation is automatic, state the two normalization rules, and say the source will be retained. Use existing provider detail/projection surfaces, not site-specific UI branches or a new setting.
- Completion summaries and saved accession details identify compatibility preparation, its site/policy, and actual counts: features renamed and `gene_biotype` attributes added. Explicitly state when normalization was applied but made no changes; distinguish that from disabled/not-applicable processing or absent annotation.
- Report mitochondrial exclusions separately rather than hiding normalization behind a filtering notice. Keep reported provider assembly/annotation statistics distinct from preparation facts.
- Identify the retained original's relative path and expose source/final checksums in saved details/provenance. Long evidence can remain in the existing persisted record, but notices must point to it; do not claim the prepared GFF3 is untouched provider output.
- Persist an explicit versioned normalization policy (initial identifier `veupathdb-gff3-normalization-v1`), selected site, rules, actual transformation counts, raw-source path/SHA-256, and final prepared-artifact SHA-256. Counts describe the annotation actually normalized after exclusions. Retain the separate mitochondrial evidence and classification-input digests.
- Per-artifact evidence owns what happened to that artifact, survives partial downloads and cache reuse, and reaches workflow input provenance through the existing packaged resolver. Preserve `imported` origin for external provider inputs, including verified cache reuse; do not invent a computation/cache origin.
- Diagnostics must identify the preparation problem without credentials or response bodies. Failure/cancellation must never announce successful normalization/publication.

### Scientific boundary and exclusions

- Motivation: explicit `-f` can fix initial selection/indexing but leaves later literal-`gene` checks; targeted feature normalization also reaches those checks. Adding `gene_biotype` addresses the inspected attribute parser's lack of `ebi_biotype` support.
- These are compatibility adaptations, not improvements to genome biology. A completed LiftOn process or valid GFF3 does not establish correct models or proteins. Preserve and inspect execution-health and sequence-assessment evidence.
- No `features.txt` integration, LiftOn patches, FASTA identifier changes, blanket feature replacement, provider blacklist, annotation/stop/CDS repairs, or changes to NCBI.
- No existing-accession migration, automatic cache invalidation/backfill, existing-run migration, or modification of previous run evidence. Fresh testing uses explicitly redownloaded accessions and new runs.
- [Task 02](done_02_annotation_transfer_assessment.md) independently owns trustworthy assessment and explicit assessment-only refresh. Such refresh cannot apply normalization to an old transfer; it does not rerun acquisition or LiftOn. This task does not remove that existing scope or reopen completed genome-source work.

## Acceptance criteria

- [x] Every supported VEuPathDB site explicitly selects normalization initially; internal policy tests also demonstrate a disabled site and selection of a different policy without shared-provider/workflow changes. No additional biological transformation is needed merely to demonstrate dispatch.
- [x] Synthetic GFF3 tests cover exact feature conversion, all-row biotype addition, matching/conflicting values, escaping, malformed/ambiguous attributes, absent attributes, and idempotence; unrelated fields/features/comments/directives remain unchanged.
- [x] Untouched sources are retained with verified digests; whole-genome and mitochondrial-excluded outputs compose correctly and record separate preparation evidence/counts.
- [x] Artifact-selection tests cover annotation-only, FASTA-only, classification-only inputs, missing annotation, partial refresh, and saved-evidence reuse. Unselected artifacts and their facts remain accurate.
- [x] Conflict, failure, cancellation, and explicit retry tests prove that no partial result replaces a verified copy and no successful publication is falsely reported.
- [x] Download review, completion, and saved details transparently distinguish planned/applied/no-change/disabled preparation, expose counts and original location, and keep mitochondrial preparation separate. Test behavior through existing provider projections; browser-specific tests remain parked.
- [x] A packaged-resolver integration test proves prepared bytes and per-artifact facts reach workflow input provenance, including offline reuse, without provider-specific workflow logic. Other providers remain unchanged.
- [x] A fresh, explicitly redownloaded FungiDB accession passes authenticated preparation verification. A fresh LiftOn run verifies default discovery/processing of intended coding, non-coding, and pseudogene models and absence of the known missing-chromosome-index failure. Inspect structured execution health, retained models, and exported proteins; report any other failures rather than masking them. Do not claim live verification for untested sites.
- [x] Provider user/developer documentation and changelog explain the automatic preparation, preserved source, conflicts, and redownload/rerun boundary. Workflow documentation is updated where its input guarantees need clarification.
- [x] Required repository checks and installed-package verification pass; evidence records commands/outcomes and explicitly names any unavailable optional/live checks. Do not mark live acceptance complete when credentials/tooling prevented execution.

## Delivery order and verification entry points

1. Read `src/accessions/README.md`, `src/accessions/provider/veupathdb/README.md`, this release README, and Task 02's boundary. Inspect `sites.ts`, `download.ts`, `mitochondria.ts`, existing provider projections, per-artifact fact merging, and original-file publication before choosing local module boundaries.
2. Add explicit site-policy selection and the small internal normalizer with synthetic tests. Keep large GFF3 processing streaming/bounded like the existing downloader; do not load a whole annotation into memory for simple row edits.
3. Compose staging/original retention with mitochondrial filtering. Integrate accurate per-artifact policy/count/checksum records; test selection, partial refresh, rollback, cancellation, and retries.
4. Update existing provider-owned review/completion/detail projections and the saved evidence they render. Reuse shared UI components if a presentation change is necessary; no browser-specific test work.
5. Verify packaged-resolver provenance and offline reuse with synthetic fixtures, then explicitly redownload a FungiDB accession and run the fresh transfer verification. Real provider files remain outside Git; use only small synthetic redistributable fixtures in tests. Use existing private credential setup; do not store secrets or raw response/data evidence in the task.
6. Update `docs/provider-veupathdb.md`, the provider README, relevant workflow docs, and `CHANGELOG.md`. Run `pnpm lint`, `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm pack:local`, and `pnpm verify:package`; run `python3 -m unittest discover -s tests -p "test_*.py"` if workflow assets change, and pinned-Snakemake integration for changed execution/provenance contracts. Existing live-provider checks are documented in `src/accessions/README.md`.
7. Record verification outcomes here, check acceptance only when observed, and close using the repository's `done_` filename/link convention. Do not commit unless explicitly requested.

## Verification evidence

- `pnpm lint`, `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm pack:local`, and `pnpm verify:package` pass. The TypeScript suite passes 880 tests; its opt-in live test is skipped by default and was run separately below. Browser-specific tests remain parked.
- `python3 -m unittest discover -s tests -p "test_*.py"` passes 233 tests with 51 skips on the ordinary PATH. Repeating with the pinned managed runtime's bin directory prepended passes with 21 skips, including direct-Snakemake execution/provenance coverage. Optional external-tool/per-rule provisioning tests remain skipped by that suite's gates.
- `RUN_VEUPATHDB_DOWNLOAD_INTEGRATION=1 VEUPATHDB_KEY_FILE=<private-key-file> pnpm exec tsx --import ./tests/setup.ts --test tests/accessions/veupathdb-live.test.ts` passes with the existing private credential. Fresh FungiDB preparation renames 10,712 features and adds 10,988 biotypes. Raw/final digests, packaged copying, credential-free offline reuse, historical acquisition, and direct-Snakemake reference/target/backbone reuse pass. This does not verify normalization on other sites.
- A separate explicit fresh download of public `FungiDB-71_AnidulansFGSCA4` fed an application-built, validated, saved self-transfer configuration. The unchanged workflow ran through Snakemake with `--cores 4 --use-conda --conda-prefix <managed-environments> --printshellcmds`, no feature-types file or LiftOn patch. All ten jobs completed. Inputs and evidence remain outside Git; the evidence root holds the exact command, separate stdout/stderr, and exit record.
- Structured manifest: healthy execution, zero pipeline failures, successful target indexing and aligners. Default discovery found 10,712 coding genes, 212 non-coding genes, and 64 pseudogenes. Primary mapped counts are 10,684 / 212 / 64; 28 coding genes remain unmapped and nine extra coding copies are retained. The known missing-chromosome-index failure is absent.
- Sequence evidence exports 10,712 reference and 10,693 target proteins. Assessment reports 10,662 exact, zero near, 45 review, and five unverified coding genes; one sequence-disagreement reason remains. Structural validation has zero errors and 53 warnings. Healthy execution and successful preparation do not clear these findings or establish biological correctness.
- Preparation notices now use distinct multiline exclusion/normalization groups; removed GFF3 features explicitly belong to the excluded mitochondrial sequences. Completion and saved-detail info alerts preserve safe line breaks and have a top margin. UI regressions cover paragraph separation, alert spacing, and resized details; all required checks and installed-package verification pass after this presentation change.
- Review regressions now reject bare/empty attribute tokens before copying biotypes, prove malformed refreshes preserve the verified copy, and retain separate mitochondrial notices after proteins-only and FASTA-only refreshes. The latter covers different latest/retained classification evidence and avoids duplicate notices for newly processed artifacts. Required checks, ordinary-PATH Python tests, installed-package verification, and the authenticated live-provider check were repeated successfully after these fixes; the earlier fresh-transfer evidence remains unchanged.
- No existing accession or run was migrated, refreshed retroactively, or rewritten. No raw provider data or credentials are included here.

Implementation entry points: `tests/accessions/veupathdb*.test.ts`, installed resolver tests under `tests/workflows/`, and the existing direct annotation-transfer Snakemake tests. Test fresh results rather than rewriting the earlier investigation runs. Implementation uses `feat/veupathdb-gff3-normalization`, created from a clean `main` checkout; no uncommitted assessment work was present.
