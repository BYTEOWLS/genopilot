# Annotation review marking

## Outcome

A researcher works through the genes an annotation-transfer review still lists and marks each one *confirmed*, *rejected*, or *needs correction* with a note, saved in the run. The marks show in the review list and in the genome view, and genes that need a hand-made correction point to suitable external editors.

## Scope and contract

- Included: [annotation review decision](../../concepts/annotation-review-decision/concept.md), [task 2: marking](../../concepts/annotation-review-decision/tasks.md). The concept owns verdict meaning, the saved decision `decisions/review-<n>.yaml`, and the review view.
- Depends on [task 02](done_02_annotation_transfer_assessment.md): marking applies to the review list its assessment produces. The concept's kickoff questions are answered on a transfer with that assessment.
- Excluded: the reviewed GFF3 and its support workflow (task 3), *corrected* with a LiftOn candidate (task 4), verdict actions in the browser, and importing corrected genes from an external editor. These stay in the concept and [later.md](../../later.md#corrected-gene-model-import).
- A saved decision is never rewritten; a changed review list or rating table is reported, not silently reconciled.

## Acceptance criteria

- [ ] Every gene on the review list can be marked *confirmed*, *rejected*, or *needs correction*, with a note where the concept requires one, and the decision is saved as the next `decisions/review-<n>.yaml` with the checksums it names.
- [ ] Reopening the run shows the latest verdicts in the review list and on the browser's item card; `v` from the review form opens the selected gene.
- [ ] Genes no longer listed keep their verdicts visibly, newly listed genes have none, and a decision made on an earlier rating is reported as such.
- [ ] Cancelling the form saves nothing; a failed save keeps the draft and the earlier decisions.
- [ ] The workflow's result help explains the verdicts and links the suggested external editors.
- [ ] Required repository verification passes; browser-specific tests remain parked.
