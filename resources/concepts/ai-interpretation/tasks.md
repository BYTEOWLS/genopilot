# AI-assisted interpretation — tasks

[Concept](concept.md). Steps affect this repository.

## Depends on

- Release 0.0.4: [gene comparison](../../releases/0.0.4/06_transfer_gene_comparison.md) for `compare_runs` patterns, [marking](../../releases/0.0.4/done_04_annotation_review_marking.md) for verdicts in `get_run` and the proposal format, and [adoption](../../releases/0.0.4/07_review_verdict_adoption.md) for recorded verdict origin.

## Work

- [ ] Kickoff: the implementation decision and the open questions.
- [ ] Map every summary key to its `results.md` item, with the test that keeps them equal.
- [ ] Prepared evidence: one support request, started from the TUI, that prepares the CDS and protein comparisons of every primary copy on a review list, after measuring its time, memory, and disk; and a per-gene difference summary TSV documented in `results.md`. Both are useful without an assistant and may move into a release.
- [ ] Record each run's upstream runs, the runs whose outputs it used as inputs.
- [ ] The read-only server with `list_runs`, `get_run`, `sequence_inventory`, `compare_runs`, `explain`, `query_table` with grouping and column choice, `feature_evidence`, and `read_log`; compact answers; resources and prompts; privacy handling.
- [ ] `locus_evidence`, after per-vote evidence.
- [ ] AI-proposed verdicts: drafting, their display in the review form, and their origin in decisions and the citation.
- [ ] Tests on a fixture run: each tool's output, limits on large tables, alignments, and logs, grouped counts, replaced paths, missing prepared evidence, an incomplete and a corrupt run.
- [ ] Verify candidate apps' local stdio support and account requirements, starting with Claude Desktop, ChatGPT desktop, and LM Studio, including that the tools reach ordinary chats; document researcher-facing setup, a connection check, troubleshooting, and the privacy notice in `docs/`.
