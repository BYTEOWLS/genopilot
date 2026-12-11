# Annotation-transfer gene comparison

## Outcome

For compared runs with the same reference, a researcher sees per gene whether its transferred sequence and rating differ between runs, so the genes whose result depends on the target can be listed and inspected.

## Scope and contract

- Depends on [task 05](done_05_transfer_run_comparison.md): selection, compatibility, and the export action.
- Available only when all selected runs have identical `resolved/reference.fasta` and `resolved/reference.gff3` checksums. Otherwise the gene level says why and offers no partial join; the researcher can compare a subset of runs that share a reference.
- Join `results/feature-transfer.tsv` by `reference_id`, primary copy only; additional copies are a count per run. The rated coding-gene set must be equal in all runs; missing or duplicated primary rows are reported as inconsistencies. Non-coding features compare mapped or unmapped only.
- Main signal, per gene against the baseline: `identical`, `CDS differs, protein same`, `protein differs`, or `not comparable` (missing export, ambiguous transcript correspondence). It is literal equality of the retained gffread exports under `results/sequences/`, as in [task 02](done_02_annotation_transfer_assessment.md): stops are significant and nothing is normalized. It shows differences between targets even where every run differs from the reference in the same way.
- Explanation per run: mapped, `protein_category`, mutation classes, `review_reasons`, `protein_match_group`, `unresolved_bases`, `minimum_protein_identity`, and target seqid and coordinates, which are shown but not compared. A different primary placement (seqid or copy count) is flagged, not compared as if it were the same copy.
- Genes are grouped by pattern: sequence result plus per-run rating. The default view lists genes that differ from the baseline in sequence or rating; a filter shows unchanged genes. Counts add up to all rated genes. No interpretation labels or scores: `workflows/annotation-transfer/results.md` explains reading patterns with a generic worked example of two targets of one genome, one with a few corrected bases.
- A gene opens the existing gene details (`src/ui/run-results-screen/gene-details.tsx`) of a chosen run; returning keeps filter and selection.
- The export adds `gene-patterns.tsv`, one row per rated gene with per-run columns in comparison order; its checksum is recorded in `comparison.json`.
- Linear: one pass per TSV and export file, with maps keyed by reference ID and transcript.
- Excluded: matching genes across different references; evidence from outside the transfer runs, such as read coverage; placement or synteny analysis; GFF3 structural comparison; triage ordering; review verdicts.

## Acceptance criteria

- [ ] Synthetic same-reference runs produce the expected sequence results and pattern groups, including a gene already flagged on the baseline whose target protein changes, a synonymous-only change, a gene unmapped in one run, extra copies, and unresolved bases.
- [ ] Different references disable the gene level with the reason; a same-reference subset works.
- [ ] Missing exports and ambiguous transcripts are `not comparable`, never equal or different.
- [ ] Inconsistent rated sets and missing or duplicated primary rows are reported per run.
- [ ] The default and unchanged views add up to all rated genes; the exported `gene-patterns.tsv` matches them.
- [ ] Gene details open and return with filter and selection kept; paging and resizing are tested.
- [ ] The `results.md` worked example and `CHANGELOG.md` are updated; required verification passes.
