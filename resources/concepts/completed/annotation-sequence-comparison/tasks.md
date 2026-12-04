# Tasks

1. [x] Add pinned gffread extraction, inventory, lengths, diagnostics, provenance, citation, and in-place alpha contract changes (workflow version stays 1).
2. [x] Prepare bounded global genomic/CDS/protein comparisons; persist scoring, limits, and unavailable reasons.
3. [x] Add contig suggestions and immutable manual same-coordinate inspection decisions/targets with provenance and safe reruns.
4. [x] Expand Proteins to all coding genes and add transcript/copy selection, three comparison modes, colored bases/problems, and synchronized windows.
5. [x] Document symbols and scientific boundaries; test and run repository verification.

6. [x] Retain transcripts without CDS, with explicit missing-CDS diagnostics and regression coverage.
7. [x] Isolate incomplete inspection failures; verify completion provenance and retain old artifacts through linked retries.
8. [x] Measure page chrome, bound narrow layouts, and keep activation synchronized with visible actions.
9. [x] Update documentation and rerun repository verification.
10. [x] Brighten C's blue for dark-terminal readability and update the color legend.

11. [x] Replace automatic all-gene alignments with a packaged, independently executable support workflow and explicit single-pair/mode requests.
12. [x] Save checksum- and implementation-keyed comparisons, isolate support logs, and retain incomplete attempts on retry.
13. [x] Add results actions, support READMEs, packaging/discovery checks, and end-to-end reuse/failure tests; verify the repository.

14. [x] Simplify the comparison layout using shared components and adjacent reference/target rows.
15. [x] Automatically prepare opened comparisons with spinner-only progress, verified reload, and cancellation cleanup.
16. [x] Support long transcript pairs within a measured memory budget; keep large-memory execution tests local opt-in only.
17. [x] Update documentation and run repository verification.

18. [x] Replace dot-separated metrics and coding diagnostics with shared tables, retaining exceptional diagnostics and responsive sequence/action visibility.
19. [x] Update results documentation and verify the table layout and repository.

20. [x] Reserve bottom-row spinner feedback without inserting loading rows into comparison content; bypass the chooser and its action for a sole transcript/copy.
21. [x] Test stable feedback placement, single/multiple-option navigation, automatic preparation, resizing, and failures; update documentation and verify.

22. [x] Merge gene facts and sequence modes into one Gene details page, removing the separate comparison transition while retaining on-demand preparation and protein-list state.
23. [x] Cover tab navigation, lazy/missing evidence, scrolling/resizing, background completion/cancellation, and update documentation; run verification.

24. [x] Move selected-comparison progress into the marker row between Ref/Tgt; preserve sequence/table/action positions and brighten shared spinner styling.
25. [x] Test full/compact loading-to-result transitions, fallback progress, contrast, non-blocking cache lookups, and unaligned semantics; update documentation and verify.

## Implementation decisions

- Use Parasail's permissively licensed CLI for global DNA/protein alignment, with explicit nucleotide/protein matrices and gap penalties. EMBOSS was rejected because it would add a GPL dependency. Bound sequence length and cell product before starting; identical sequences need no external alignment. No unbounded Python dynamic programming or new application scheduler.
- Keep inspection decisions and generated evidence separate from initial run provenance; each inspection records its decision, source checksums, commands, observed versions, and output checksum.
- Completed design owners remain retained; this concept owns the new sequence contract and implementation order.

## Verification

On-demand support verification passed all repository checks, clean-package installation, and Python discovery with the existing pinned runtime and real sequence tools. Direct execution tests pass application-written requests through the independent support Snakefile, check context/checksums and no-op reuse, and prove that missing upstream inputs cannot trigger regeneration. CLI tests cover automatic preparation and reloading the saved alignment; request tests cover changed sources and retained partial artifacts/logs, including failure before output.

Review regressions cover missing-CDS transcript identity/exports, isolated partial inspections and checksum validation, linked retries retaining original bytes, wrapped/embedded page layouts, and action activation after list shrinkage. All required checks passed again, including Python discovery with the existing pinned Snakemake runtime and real sequence tools.

- Passed lint, TypeScript tests/typecheck, build, local pack, and package verification.
- Passed Python discovery both with the default interpreter and the existing pinned Snakemake runtime. The latter ran direct workflow/reuse/inspection tests and real gffread/Parasail fixtures; environment-gated Conda provisioning and unavailable external tools remained skipped.
- Also exercised the complete DAG with synthetic LiftOn evidence and real sequence tools, checking generated citations and provenance.
- Browser-only tests found in the active tree were parked under the ignored `.parked-tests/browser/` archive; no browser-specific tests were maintained or run.
- Whole-cohort resource calibration and other optional follow-ups are tracked in `resources/later.md`.
- Automatic-preparation follow-up passed lint, TypeScript tests/typecheck, build, local pack, clean-package verification, and Python discovery with both the default interpreter and pinned runtime/tools. Tests cover verified refresh/reuse, unsafe-plan refusal, failures without retry loops, selection changes, cancellation cleanup on back/confirmed exit, adjacent unaligned rows, and resizing.
- Tabular-details follow-up passed lint, TypeScript tests/typecheck, build, local pack, clean-package verification, and Python discovery. UI regressions cover separate reference/target cells, exceptional coding diagnostics, wrapped table heights, compact layouts, and retained sequence/action visibility.
- Bottom-feedback/single-pair follow-up passed all required checks and clean-package verification. UI regressions cover fixed spinner position across selection changes/resizing, an empty reserved row after completion, direct single-pair entry/preparation, retained multi-pair selection, failures, and return navigation.
- Unified gene-details follow-up passed all required checks and clean-package verification. Tests cover initial Gene facts without sequence files/processes, lazy sequence tabs, direct return to the preserved protein list, gene scrolling/help/resizing, pair selection, and preparation completion/cancellation while visiting Gene.
- Marker-row spinner follow-up passed all required checks and clean-package verification. Tests cover bright/undimmed styling, in-place spinner-to-marker transitions in full/compact layouts, unchanged sequence/table/action positions, fallback feedback, responsive cache lookup navigation/back, and retained unaligned semantics.
- The real 14,372 × 14,468 alignment passed locally with `RUN_LARGE_SEQUENCE_COMPARISON_TESTS=1`; the GitHub Actions guard was also verified to skip it even with that flag. CI exercises long-pair policy with a mocked aligner, not a large traceback allocation.
