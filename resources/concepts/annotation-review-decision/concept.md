# Annotation review decision

## Goal

Let a researcher settle the genes the [annotation review](../completed/annotation-review/concept.md) lists: record a verdict per gene, or pick one of LiftOn's candidate models, in a decision saved in the CLI. A rule turns the decision into a reviewed GFF3; LiftOn's output stays unchanged.

This continues [Manual annotation review and correction](../../later.md#manual-annotation-review-and-correction): it keeps every provenance requirement listed there but edits no gene structure itself.

## Curation

Curation is a person checking a flagged gene model against evidence and deciding what is true. The researcher looks at the locus in a genome browser, at the reference protein aligned to the target and at any other evidence, and then:

- **confirms** the model, because the change is real (for example a confirmed frameshift: the gene is a pseudogene in this strain);
- **corrects** it: another exon boundary, start, or stop, or split or merged models;
- **rejects** the gene as a misplacement or an artifact of the data.

The decision and its evidence are recorded, and a curated GFF3 is written next to the unmodified LiftOn output. GenoPilot's planned initial decision supports confirming, rejecting, and correcting by choosing a model LiftOn already built. Drawing a new structure remains deferred; the [JBrowse genome workspace](../jbrowse-migration/concept.md#embedded-plugins-and-apollo-investigation) explores embedding Apollo rather than requiring the researcher to leave GenoPilot. This concept retains ownership of acceptance and reviewed outputs.

## What the researcher checks

The browser shows evidence only; the verdict is set in the CLI's review form, which the view follows. Per review reason, with what the [review view](../completed/annotation-review/concept.md#review-view) already offers:

| Reason | What to look at | Points to |
|---|---|---|
| disrupted (frameshift or stop) | Zoom into the CDS: the current viewer translates the transferred model and marks start and stop codons, so a premature stop shows inside an exon. The JBrowse migration must verify equivalent evidence. The reference's three-frame translation, in the display settings, shows which frame the sequence continues in after a frameshift. | a real change: *confirmed* |
| disrupted, on or next to an unresolved base | The unresolved-bases track marks an `N` or IUPAC code at or beside the break. | an artifact of the data: *rejected*, or resolve the target first, such as through a consensus iteration |
| LiftOn status not `Liftoff` (information, not a reason) | Compare the exons of the transferred, miniprot, and Liftoff models. Where miniprot follows the reference protein better, a splice site, start, or stop has moved in the target. | *corrected* with the fitting candidate, or *confirmed* |
| below threshold | The *Region* preset: does the gene sit among others of its family, so the copy may sit at the wrong member? | a misplacement: *rejected*; otherwise *confirmed* |
| unmapped or lost | Is there a gap at the expected place, and does the miniprot track place the reference protein anywhere nearby? | *needs correction*, or *confirmed* when the gene is absent in this strain |

Clicking a model shows LiftOn's recorded `protein_identity`, `mutation`, and `status` in the click details. These checks guide the researcher; they are never saved and decide nothing on their own.

## Verdicts

Per gene on the review list, drafted and saved in the CLI's review form; the browser shows the evidence and the saved verdicts but drafts nothing ([deferred](#deferred)):

| Verdict | Meaning | Note |
|---|---|---|
| confirmed | The transferred model stands; a disruption is real, for example a pseudogene in this strain. | required |
| rejected | A misplacement or an artifact of the data; the gene is left out of the reviewed GFF3. | required |
| corrected | The gene is replaced by one of LiftOn's candidate models (see below). | optional |
| needs correction | The model is wrong, and none of LiftOn's candidates fits. | optional |

A gene without a verdict stays as transferred and is reported as not reviewed. Only genes on the review list take a verdict.

For *needs correction*, the workflow's result help suggests external editors that read and write GFF3 with the genome, each linked to its website: [Artemis](https://www.sanger.ac.uk/tool/artemis/), [UGENE](https://ugene.net/), [Apollo](https://github.com/GMOD/Apollo3) (needs a server), and [Geneious Prime](https://www.geneious.com/) (commercial). Bringing the corrected gene back is the [deferred import](#deferred).

The list can change after a decision was saved, such as when a new threshold rewrites `feature-transfer.tsv`. The review form starts from the latest decision against the current table: verdicts of genes still listed are kept, newly listed genes have none, and genes no longer listed are shown as such with their verdicts, never dropped silently. Saving keeps or removes each of them as the researcher chooses, and the review rules apply only what the saved decision holds, so a decision whose table checksum no longer matches is reported as made on an earlier rating.

## Choosing a candidate model

LiftOn builds up to three structures per gene: the Liftoff model, lifted from the reference's DNA; the miniprot model, from the reference protein aligned to the target; and its own chained combination. It keeps one in its GFF3 and the others stay in its output directory. When the kept one is wrong but another fits the evidence, the researcher chooses that one: *corrected, use the miniprot model*. This is a choice among models that exist, like a vote, not an edit: no coordinate is typed in, and the chosen model is copied as LiftOn wrote it. The candidates come from the `liftoff/` and `miniprot/` intermediates the transfer run keeps in `results/annotation/lifton_output/`; choosing one never reruns the transfer.

The reviewed GFF3 keeps the transferred gene's `ID` and the reference's attributes, and takes the exons and CDS from the chosen candidate. The candidate's identifiers are mapped to the transferred gene's, and the result passes the same structural validation as LiftOn's GFF3.

## Saved decision and outputs

A decision is saved as `decisions/review-<n>.yaml`, numbered from 1. Each one is complete, starting from the previous one in the review form, so the latest decision alone describes the review; earlier ones stay as history. It records, per gene, the verdict, the chosen candidate, the note, the reviewer, and the time, and it names the checksums of the raw LiftOn GFF3 and of the `feature-transfer.tsv` it was made on.

The independent support workflow writes the reviewed annotation, as it prepares [sequence comparisons](../completed/annotation-sequence-comparison/concept.md): saving a decision starts its support request, with its own events, logs, and provenance, and the transfer run never reruns. It writes:

- `results/review/review-<n>/annotation.reviewed.gff3`: the transferred annotation with the verdicts applied: rejected genes left out, corrected genes replaced, and every reviewed gene marked with `genopilot_review=<verdict>`.
- `results/review/review-<n>/review.tsv`: every gene on the review list with its reasons, verdict, chosen candidate, and note.
- `results/review/review-<n>/validation.json`: the reviewed GFF3's structural validation, by the existing validation script.
- `provenance/review/review-<n>.json`: the decision's checksum, the inputs' checksums, and the outputs' checksums.

The raw LiftOn GFF3 and its output directory never change.

## Adopted verdicts

The same reference is often transferred onto several targets, and most genes are identical in them. A gene reviewed in one run need not be reviewed again in another: from a [gene comparison](../../releases/0.0.4/06_transfer_gene_comparison.md) of the two runs, an explicit bulk action adopts the source run's verdicts into the target run's next decision.

- A gene is eligible when it is on the target run's review list, its CDS and protein are identical to the source run's, its primary placement is unchanged, and the source run's latest decision has a verdict for it. Other genes stay unmarked: nothing is skipped without a verdict behind it.
- A gene that already has a verdict in the target run is never overwritten; it is counted and shown as conflicting.
- Adoption needs an exported comparison record; the action exports one first when none exists.
- Before saving, the action shows how many genes are eligible, adopted, conflicting, and skipped. Each adopted verdict records the source run and the checksums of the source decision and the comparison record (`comparison.json`). The review list shows it as adopted, and the researcher can override it.
- A source decision or comparison record that no longer matches its checksum is reported as stale, as a decision made on an earlier rating is.
- Adopted verdicts enter the reviewed GFF3 like any other verdict. Candidate-model choices are not adopted, and runs with different references never exchange verdicts.

## Review view

The decision extends the [review view](../completed/annotation-review/concept.md#review-view):

- **`v` in the review form** opens the view at the form's selected gene, as `v` on the *Proteins* tab does. The result screen keys its genome session by its mode, so entering the form detaches the tab's navigation and `v` in the form reopens the view on the form's list. Keeping one session across both, so the browser follows the researcher from the tab into the form without a reopen, is a refinement for when the form is built.
- **Reviewed track**: the reviewed annotation of the latest completed review run, `results/review/review-<n>/annotation.reviewed.gff3`, after the target view's tracks, hidden on opening and listed only once that run has finished. It is verified against `provenance/review/review-<n>.json`.
- **Item card**: the latest saved verdict with its candidate and note, beside the gene's facts.

## Deferred

- **Verdict actions in the browser**: *Confirm*, *Reject*, and *Needs correction* on the item, and *Use this model for the gene* on a candidate track, drafting into the review instead of the CLI form. This concept owns those actions and their verdict semantics; they wait for shared [decision-drafting infrastructure](../browser-view-follow-up/nice-to-have.md), which is held until researchers ask for it. When they come, the review draft moves from the review form into the result screen, which stays mounted while the view is open, as the [genome design](../completed/browser-view/genome.md#decision-drafting) describes for the cohort review.
- **Linked reference view**: the reviewed gene in the reference genome with its source GFF3, opened from the item card or the gene detail. Take it up when looking the gene up by its reference position in the Reference view proves too slow, and design how one screen offers two views under the one `v` key.
- **Accepting a corrected model** for genes marked *needs correction*: the [JBrowse concept](../jbrowse-migration/concept.md#embedded-plugins-and-apollo-investigation) explores embedded Apollo drafts. This concept must define acceptance into the saved decision before editing ships: validate the replacement GFF3, record its checksum as `imported`, show the difference, and produce reviewed outputs through Snakemake. [External corrected-model import](../../later.md#corrected-gene-model-import) remains the fallback; the initial candidate-choice decision does not depend on Apollo.
- **Typing a structure** in a CLI form, with CDS phases recalculated and validated: not planned; the import covers it.
- **Read evidence** for a consensus target, through the consensus run's backbone view.
- **Reviewing genes off the list**, such as an additional copy or an unchanged gene a researcher distrusts.

## Open questions

Answered in the kickoff with the review view on a representative same-species transfer:

- Show unmapped genes in the reference view of the transfer genome views?
- Can each gene's Liftoff and miniprot models be matched to the transferred gene, by ID or locus, and which attributes does the reviewed GFF3 take from them? If they cannot be matched reliably, the candidate choice waits and *needs correction* covers those genes.
- Does the reasons table catch the genes a researcher would curate? Walk the review list in the view with a researcher; their feedback also counts as the [browser follow-up](../browser-view-follow-up/concept.md)'s requirements collection.

## Work

See the [ordered tasks](tasks.md).
