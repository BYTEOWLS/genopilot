# Workflow stage presentation

## Ownership and contract

Extends the generic manifest/progress contract in [Annotation-transfer workflow](../annotation-transfer-workflow/concept.md). Each packaged manifest owns its stage wording; shared UI never names a workflow or tool.

- Stage names are short, researcher-facing actions. Descriptions add the purpose, evidence, output, or method rather than paraphrasing the name.
- Running and failed stages show their descriptions; pending, completed, reused, and unavailable stages remain compact. Missing descriptions have no substitute; an exact duplicate of the name is omitted.
- Preserve descriptions when folding structured Snakemake events. Events alone determine state; descriptions never imply scheduling or completion.
- Keep counters visible when names are truncated. Measure the stage block, including wrapped descriptions, when sizing the live log.
- Wording changes do not change stage IDs, workflow versions, rule grouping, scientific execution, artifacts, or saved decisions. Splitting scientific steps is separate work.

## Verification

Progress-model tests cover description retention. CLI execution tests cover running/failed descriptions, omission after completion, wrapping and resizing. Browser tests remain parked.
