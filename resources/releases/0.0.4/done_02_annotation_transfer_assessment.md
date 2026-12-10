# Trustworthy annotation-transfer assessment

## Outcome

Researchers can distinguish degraded LiftOn execution from structural GFF3 warnings, and an exact protein-match claim is supported by exported sequence equality. Supported results remain inspectable; older assessments can be explicitly refreshed from compatible retained evidence without repeating annotation transfer.

## Scope and contract

### Execution health

- LiftOn's structured `run_manifest.json` owns its execution status, pipeline-failure count, and failure records. Do not infer success from process exit or parse console logs.
- Partial execution or recorded pipeline failures produce a distinct, error-level degraded-transfer status. Preserve reports and finish recording diagnostics/provenance; this scientific status does not itself fail Snakemake after evidence has been saved. Missing, malformed, contradictory, or unsupported health evidence is never treated as success; contradictory producer evidence prevents a trustworthy new summary.
- Keep execution health, structural validation, and protein assessment separate. Show both degradation and structural failure when both apply; do not hide one behind a single completion label. Overview, Run Details, run discovery, and post-execution handoff must agree about degraded execution.
- Supported results surface structured execution problems when their retained manifest is available, without rewriting saved results. Unavailable health evidence is visibly unknown, not successful.

### Protein equality

- The workflow's Python assessment owns scientific calculations; TypeScript validates and presents persisted assessments. Reuse existing gffread exports and the transcript/copy correspondence established by sequence evidence. No new pairwise alignment is needed for literal equality.
- An exact-match claim requires every reference coding transcript in the primary copy to have supported, unambiguous correspondence and identical reference/target protein sequences. Unmatched additional primary-copy transcripts also prevent that claim. Additional gene copies remain separate from the primary-copy assessment.
- Retain LiftOn's identities, mutation classes, protein categories, and raw transfer evidence. Equality does not override an existing disruption/review reason or establish biological correctness.
- Add an explicit review reason when LiftOn reports an unchanged protein but supported exported proteins differ. Keep this disagreement distinct from a biological mutation classification.
- Missing exports, unmatched/ambiguous transcripts, and unsupported translation yield an unverified assessment. Do not count unverified genes as exact matches or invent biological disruption; expose an explicit unverified group so every rated gene is accounted for once. Existing independent review reasons still apply and remain visible.
- Stop symbols are significant. Do not strip terminal stops, collapse consecutive stops, repair CDS boundaries, or silently normalize sequence differences to obtain equality. Retain the existing supported translation policy and report its limits.

### Persisted results and refresh

- Change the alpha result/assessment contracts in place: summary and metrics schemas remain at 1, with no new assessment-version argument or compatibility branches. Reject older assessments missing the required sequence-backed groups or execution health; do not reinterpret their counts or migrate files on open. Explicit refresh can rebuild assessment from compatible retained evidence. Workflow input configuration and upstream LiftOn manifest schemas are unchanged.
- Provide an explicit assessment-only refresh through Snakemake, reusing retained raw transfer and extraction artifacts. Its dry-run job set must exclude input resolution, LiftOn, and sequence extraction; missing/incompatible required upstream evidence refuses refresh rather than recomputing it implicitly.
- Refresh updates derived assessment, summary, artifact/provenance records, and dependent citation records as needed. Record source evidence/settings and the assessment contract so the result is reproducible. Opening a run never starts a refresh automatically.
- Failed or cancelled refresh must not expose mixed old/new results as a trustworthy assessment. Preserve upstream evidence and retain actionable failure/cancellation state; retry remains explicit and rechecks evidence. Reuse existing execution/cancellation ownership rather than introducing a second process path.

### Ownership and exclusions

- Producer: `workflows/annotation-transfer/scripts/collect_transfer_metrics.py`, sequence-evidence contracts, and their Snakemake rules. Consumers: `src/workflows/annotation-transfer/`, shared run-status discovery/handoff, and the annotation-transfer result screens.
- Current design references: [result contracts](../../concepts/completed/annotation-transfer-results/concept.md) and [sequence evidence](../../concepts/completed/annotation-sequence-comparison/concept.md). This release task owns the follow-up; no new concept or parallel task list is required.
- This assessment task does not patch LiftOn, rewrite provider biotypes/feature types, rename FASTA identifiers, blacklist a provider, or repair annotations. [Task 03](done_03_veupathdb_gff3_normalization.md) separately owns approved, recorded normalization during fresh VEuPathDB downloads; assessment refresh never applies it to retained run evidence. Do not claim that structural input validity proves downstream compatibility; distinguish demonstrated failures from unproven causes.
- Findings motivating this task include internal failures hidden by structural completion, unchanged classifications disagreeing with exported proteins, and terminal-stop boundary anomalies. Cover these using synthetic evidence, not research-run fixtures or hard-coded organism/provider behavior.

## Acceptance criteria

- [x] A structurally valid synthetic transfer with LiftOn partial execution/pipeline failures is visibly degraded across results, saved-run discovery, and execution handoff; complete health and structural evidence remain inspectable.
- [x] Healthy execution, unknown health, malformed/unsupported evidence, contradictory status/counts, and simultaneous degradation/structural failure have explicit, tested outcomes.
- [x] Exact claims require supported equality across all primary-copy coding transcripts. Tests cover equal and unequal proteins, terminal/multiple stops, multiple transcripts, unmatched transcripts, unavailable exports, unsupported translation, and additional copies.
- [x] An unchanged LiftOn rating with unequal exported proteins gains a sequence-disagreement review reason while preserving its raw rating, identity, and mutation evidence. Equality never clears an existing review reason.
- [x] Verified exact, near, review, and unverified groups have explicit precedence and a consistent coding-gene denominator; per-gene evidence explains membership without confusing unverified evidence with biological disruption.
- [x] Summary and metrics retain schema 1 with no assessment-version argument or legacy interpretation; regressions reject older assessment shapes without rewriting files.
- [x] Supported results open without writes or automatic processes; available manifest failures are surfaced, and missing evidence remains explicit. Older assessment shapes require explicit refresh.
- [x] An explicit assessment-only refresh succeeds from retained evidence through direct Snakemake and the application. Dry-run/integration coverage proves that resolution, LiftOn, and extraction do not run and upstream bytes/checksums are unchanged.
- [x] Refresh refusal, failure, cancellation, and explicit retry preserve evidence and never present stale/mixed assessment files as newly verified results.
- [x] Workflow README/results help, relevant existing contract documentation, and changelog explain the new assessment and compatibility boundaries. Required repository verification passes; browser-specific tests remain parked.

## Delivery order

1. Define execution-health projection and persisted status; implement producer, readers, discovery, and handoff together with synthetic regressions.
2. Add literal protein assessment and disagreement/unverified handling; update result groups, filters, and evidence presentation together.
3. Deliver the in-place contract boundary and explicit assessment-only refresh, including direct-Snakemake job-boundary, failure/retry/cancellation, and upstream-preservation tests.
4. Update documentation and run repository verification. Keep this task open until all acceptance criteria pass.
