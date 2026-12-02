# Annotation transfer: maintainer notes

## Sequence evidence

`sequence_evidence.py` owns gffread exports, model/copy correspondence, and coding diagnostics; it never invokes Parasail. `workflows/support/sequence-comparison/` owns one explicitly requested model comparison or unverified-region inspection, never upstream preparation. `model-comparisons.ts` owns selection/source/implementation keys and immutable attempts; `sequence-support.ts` owns support commands, isolated events, and completion checks. `sequences.ts` owns extraction/inspection readers and choices; `prepare-comparison.ts` owns automatic model preparation, support-only preview gating, verified completion, and attempt timing. The results screen starts preparation when an unprepared selection opens, keeps one support process active while its selection changes, and waits for cancellation cleanup on back/confirmed exit. Review-threshold changes must reuse sequence outputs. Index transcript identity independently of CDS: absent CDS is retained diagnostic evidence, not an absent transcript. Inspection readiness requires matching completion provenance/checksum. Partial artifacts are retained and retried through new linked decisions, not overwritten by the application.

Provider snapshots currently expose aggregate assembly facts, not contig aliases. Suggestions use resolved FASTA identifiers/header chromosome labels and consistent transferred placements, without provider network calls. Ambiguous choices remain explicit.

Large-memory alignment tests are local opt-in only: set `RUN_LARGE_SEQUENCE_COMPARISON_TESTS=1` with the pinned sequence tools on PATH. They always skip on GitHub Actions; normal tests use a mocked aligner for long pairs. A synthetic 14,372 × 14,468 pair used about 800 MiB peak RSS with the pinned Parasail; the bounded cell budget allows it without making genomic comparisons unbounded.

Recheck pinned tools against the synthetic fixtures after updates, especially first-CDS-phase trimming, omission of the terminal stop after internal stops, and the CLI's alignment output. Parasail's CLI treats readable stdin as another input; an empty pipe held open during execution avoids this independently of Snakemake's stdin. EMBOSS is only an output-format name here, not a dependency.

A local macOS arm64 probe with 5,000 nt on each side and one substitution (random seed 67) took about 0.19 seconds including CLI startup, with about 99 MiB child peak memory. This supports the per-pair work limit in the script, not a cohort-wide estimate. Genomes, annotation indexes, and exports also occupy Python memory; whole-stage benchmarks remain needed for large/isoform-rich inputs. Never turn these timings into test assertions.

Verification: Python `test_sequence_evidence.py` has dependency-free command adapters and an environment-gated real-tool case. Direct-Snakemake tests cover dependency order, extraction-only normal runs, application-written support requests, source/implementation compatibility, missing upstream inputs, threshold-only reuse, inspection targets, no-op reruns, interruption, and retained validation failures. CLI tests cover saved evidence, decisions, modes, paging, resizing, help, failures, and non-color markers. No browser tests are maintained for this feature.

## Updating LiftOn

A LiftOn update changes the pin in the [`lifton`](envs/lifton/environment.yaml) environment, and additionally requires re-verifying everything that depends on the exact files and values LiftOn writes. Check the release notes and the LiftOn source for the new version, then update any changed behavior in:

| File | Depends on |
|---|---|
| `workflows/annotation-transfer/rules/transfer_annotation.smk` | Output layout; the declared `lifton_output/` directory must contain every file LiftOn writes (older releases wrote `liftoff/` and `miniprot/` beside it) |
| `workflows/annotation-transfer/scripts/collect_transfer_metrics.py` | Emitted gene-type normalization, explicit coding reference types classified as `other`, copy-ID conventions, and mutation classes that count as unchanged proteins |
| `workflows/annotation-transfer/results.md` | Gene `source`, transcript `status`, and mutation-class values explained on the result help page |
| `resources/concepts/completed/annotation-transfer-results/concept.md` | The documented metric and value contract |

Then run the full verification including the per-rule Conda integration tests, as described under *Updating a pinned version* in the repository README. Their expected coordinates on the synthetic fixtures detect changes in transfer results.
