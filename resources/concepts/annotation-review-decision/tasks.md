# Annotation review decision — tasks

[Concept](concept.md). Steps affect this repository.

## Work

1. [ ] Kickoff: answer the [open questions](concept.md#open-questions) with the review view on a new representative transfer.
2. [x] Marking ([release 0.0.4](../../releases/0.0.4/done_04_annotation_review_marking.md)): the *Review* panel on every Gene details tab with *confirmed*, *rejected*, and *needs correction*, genomic, molecular and functional assessments and a note per gene, `n`/`p` through the list, each saved mark as the next `decisions/review-<n>.yaml` with its checksums and a per-verdict rating checksum for the earlier-rating report, verdicts in the review list and on the browser's item card, `v` from Gene details, and the external-editor suggestions in the result help. Tests for every verdict, a changed review list, and a verdict marked on an earlier rating.
3. [ ] Reviewed GFF3: the support-workflow request the researcher starts for the latest decision, the review rules, `annotation.reviewed.gff3`, `review.tsv`, validation, provenance, and the hidden reviewed track. Tests for every verdict and an unchanged raw GFF3.
4. [ ] Candidate choice: *corrected* with a Liftoff or miniprot model from `lifton_output/`, after the kickoff shows they can be matched to the transferred gene; identifier mapping and validation. Tests for a candidate replacement and an unmatched candidate.
5. [ ] Adopted verdicts ([release 0.0.4](../../releases/0.0.4/07_review_verdict_adoption.md)): the bulk adoption from a gene comparison into the next decision, with eligibility, conflicts, the required comparison record, recorded origin, staleness, and override. Tests for each ineligibility case, a conflict, an override, and a stale source.
