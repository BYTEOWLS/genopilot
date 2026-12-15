# Review verdict adoption

## Outcome

Verdicts reviewed in one annotation-transfer run are adopted, in one explicit bulk action, for genes that are identical in another compared run, so each gene is reviewed once across targets.

## Scope and contract

- Included: [annotation review decision](../../concepts/annotation-review-decision/concept.md), [task 5: adopted verdicts](../../concepts/annotation-review-decision/tasks.md). The concept's [*Adopted verdicts*](../../concepts/annotation-review-decision/concept.md#adopted-verdicts) section owns eligibility, conflicts with existing verdicts, the required comparison record, recorded origin, and staleness.
- Depends on [task 04](done_04_annotation_review_marking.md) for the decision format and the Gene details review panel, and on [task 06](06_transfer_gene_comparison.md) for the gene comparison and its export.
- Excluded: adoption between runs with different references; adopting candidate-model choices (concept task 4); adoption without the explicit bulk action.

## Acceptance criteria

- [ ] Only eligible genes adopt verdicts; each ineligibility case (sequence, placement, no source verdict) is tested.
- [ ] An existing target verdict is never overwritten and is shown as conflicting.
- [ ] Adoption without an exported comparison exports one first and records its checksum.
- [ ] Adopted verdicts carry their origin and checksums, show as adopted, and can be overridden before and after saving.
- [ ] A stale source decision or comparison is reported, never silently reused.
- [ ] Cancelling saves nothing; a failed save keeps earlier decisions.
- [ ] The workflow's result help explains adoption; `CHANGELOG.md` is updated; required verification passes.
