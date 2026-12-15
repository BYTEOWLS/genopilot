# Annotation transfer results

This page explains every item of the annotation transfer result page, grouped by its tabs. The counts and their values are those of the pinned LiftOn release (see *Tools* in the README); how the transfer works is explained in the workflow's [README](README.md). The Run Details tab, the run files every workflow shows, and the derived files made from a finished run are explained in the general [run results](../../docs/run-results.md) page.

Resolved remote inputs remain imported. Their per-file provenance records the pinned provider reference, checksums, provider facts, Node version, and whether files were downloaded or reused from a verified copy. The run's resolver commands record the actual Snakemake Python executable and absolute packaged script path.

## Overview

Overview summarizes the run; ↑/↓ and PageUp/PageDown scroll it. The other tabs hold the evidence:

- **Run outcome:** a table of reference genome, reference annotation, and target genome, with Input, SourceDB, and Name. The Name column uses the remaining terminal width and wraps long values. SourceDB is the saved provider or Local file; Name is the saved accession identifier or local path, not a newly looked-up organism name. Execution failures, missing evidence, and a warning against using structurally invalid annotations stay visible. Saved completion status is on Run Details; structural status and counts are on Validation.
- **Transfer outcome:** mapped reference features out of the selected set, unmapped features, and additional target copies across reference features. Additional copies do not increase mapping coverage.
- **Protein outcome:** sequence-verified exact matches, near matches, genes needing review, and unverified evidence, with shares of all assessed reference coding genes. Older assessments without sequence-backed groups require explicit refresh. Only primary copies are rated. Predicted protein similarity is not biological validation.

Review reasons overlap and must not be added together. *Needs review* means automatically flagged, not unfinished human review. Raw report paths are on Files; whole-target unresolved-base totals are secondary context on Model Evidence.

### Input terminology

A *pinned annotation* means the annotation tied to a specific provider reference, including its release/version where the provider defines one; it does not mean a reviewed or biologically validated annotation. *Imported* describes provenance: the files came from outside this workflow, whether copied locally, downloaded, or reused from a checksum-verified download cache. They were not computed by this run. These terms are kept in reproducibility records rather than repeated in the overview.

### Run status

Run Details and Overview show structured LiftOn execution health separately from structural validation. A successful Snakemake process does not establish a successful transfer: LiftOn can retain partial output after internal failures. Existing runs also surface failures in their retained manifest, without rewriting results. Missing, unsupported, or contradictory evidence never confirms success. Neither execution success nor structural validity establishes biological correctness.

| Status | Meaning |
|---|---|
| `completed` | Transfer finished and the transferred GFF3 passed validation without warnings. |
| `completed-with-warnings` | Structural validation passed, but structural warnings need review or LiftOn execution health is unknown. |
| `validation-failed` | Structural errors must be resolved before downstream use. Evidence is retained. |
| `transfer-degraded` | LiftOn reported partial/failed execution or recorded failures. Results are partial, even if structurally valid. Simultaneous structural errors remain visible. |
| `assessment-incomplete` | An explicit refresh did not finish. Derived assessment files may be stale or mixed; retry before interpreting protein groups. |

## Refresh an existing assessment

On Run Details, press `r`, inspect the exact command, and explicitly start the refresh. Opening a run never starts it. A dry-run gate permits only assessment, provenance, and citation jobs. Configuration is checked by the application; retained upstream artifacts must match their recorded checksums and configuration. Missing or incompatible evidence is refused rather than triggering resolution, transfer, validation, or extraction. A refresh's own time is not counted in the run's duration, finish time, or peak memory, so refreshed and fresh runs compare alike.

Direct execution uses the same restricted workflow and unmodified application-saved configuration:

```bash
snakemake provenance/assessment-refresh.json \
  --snakefile <package>/workflows/annotation-transfer/assessment.smk \
  --directory <run-dir> --configfile <run-dir>/config.yaml \
  --cores <n> --use-conda --rerun-incomplete --keep-incomplete \
  --forcerun begin_assessment_refresh summarize_annotation_transfer
```

Refresh writes sequence-backed assessment, provenance, and citation records while preserving upstream bytes and timestamps. Previous derived reports and logs are retained under `logs/assessment-refresh/`. Completion records source/output checksums and assessment implementation checksums in `provenance/assessment-refresh.json`; like every assessment, it also records the implementation checksums in `provenance/run.json`. The pending guard remains after failure or cancellation, and protein groups stay unavailable until an explicit retry completes. Retry verifies retained evidence again; it does not repair or rerun LiftOn. This may improve the assessment of an NCBI-derived annotation too, without improving the annotation itself.

## Comparing runs

On the run list, press `c`, check two or more runs, mark the baseline with `b`, and choose **Compare runs**. The other runs follow in list order. Comparing only reads saved files.

| Item | Meaning |
|---|---|
| Required | The runs share the saved configuration apart from inputs, run details, resources, and the GenoPilot that saved it; the workflow version; the observed tool versions; and the assessment implementation checksums. Otherwise the comparison is refused, naming the differing field. |
| Not comparable | Runs with a degraded transfer, failed validation, or an incomplete or older assessment, and runs whose summary or provenance is missing or malformed. `r` refreshes the assessment of a run without implementation checksums. |
| Species | Compare runs of one species only; GenoPilot does not check this. Each run shows the organism and NCBI taxonomy ID its reference provider reported; local files have none. |
| Inputs | Per run: the reference and target sources, and the checksums of the resolved FASTA files and of the GFF3 LiftOn used. Yellow notes mark a reference or target that differs from the baseline, and runs with identical inputs. |
| Metrics | One table per result tab (Transfer, Model Evidence, Proteins, Validation, Run Details), with each run's difference from the baseline. `(=)` marks a difference below the shown precision. A value the run did not record shows as not recorded, never as zero. |
| Highlighting | ↑/↓ select a row, Enter or Space highlights it, and `s` shows the highlighted rows in one table. |
| Export | `e` writes `comparison.json`, with every row as `comparison.tsv` and `comparison.csv`, to a new `annotation-transfer-comparisons/<id>/` in the output root. On the highlighted rows, `t`, `c`, or `x` writes `selected-rows.tsv`, `.csv`, or `.xlsx` with its own `comparison.json`. |
| Exported files | `comparison.json` records the GenoPilot and comparison versions, the runs with their inputs and organism, the checksum of every file read, the checked values, and the metrics. A table lists each row's group, metric, and unit, each run's value in percent, seconds, bytes, or counts, and each run's difference from the baseline; an unrecorded value is empty. Exports are derived files, not workflow results: they never overwrite and never write into a run. |

With different references, differences can also come from the reference assembly, its annotation version, or the provider's gene models.

## Transfer

| Item | Meaning |
|---|---|
| Reference features selected for transfer | The top-level features of the reference GFF3 (usually genes) whose types LiftOn selected for transfer. Every other count on this page that mentions reference features uses this set as its unit and denominator. Child features such as transcripts, exons, and CDS are transferred with their parent and are not counted here. |
| Selected reference features by type | The selected reference features split by their GFF3 type. The types are chosen by LiftOn and recorded in the selected feature types report under source evidence. |
| Mapped reference features | Selected reference features that LiftOn placed at least once on the target assembly. A reference feature with several target copies is still counted once. |
| Unmapped reference features | Selected reference features for which LiftOn produced no target copy. They keep a row with empty target fields in the per-feature transfer TSV. |
| Mapped share of selected reference features | Mapped reference features divided by selected reference features. Additional copies do not increase this share, and transcripts are not counted separately. |
| Target copies (primary and additional) | Every feature copy LiftOn wrote to the target annotation: one primary copy for each mapped reference feature plus all additional copies. This is the unit of the transfer method and mutation class breakdowns. |
| Reference features with additional copies | Reference features that LiftOn placed more than once on the target assembly, for example after a duplication. Each such reference feature is counted once, however many additional copies it has. |
| Additional target copies | The number of target copies beyond the primary copy, summed over all reference features. In the per-feature TSV these rows have status `extra-copy` and a positive copy number. |
| Genes added by the miniprot rescue pass | Genes added by LiftOn's separate miniprot rescue pass: coding genes that the Liftoff DNA lift missed entirely and that the regular miniprot step also did not emit. The unit is genes as reported by LiftOn. Genes from the regular miniprot step are not included here; they appear under the transfer method `miniprot`. A gene the pass places at a second locus is counted as an additional target copy instead. |
| Target copies by transfer method | Target copies grouped by how LiftOn placed the gene; see *Transfer methods* below. The value comes from the gene-level `source` attribute; when that attribute is absent, the transcript-level `status` values are listed instead, joined by commas when a gene has several. |

### Transfer methods

| Value | Meaning |
|---|---|
| `Liftoff` | Placed by Liftoff, which aligns the reference gene sequence to the target assembly. As a transcript status it means LiftOn kept the Liftoff model rather than a chained or miniprot model. |
| `miniprot` | Placed from a miniprot alignment of the reference protein at a locus where Liftoff placed no gene, either by the regular miniprot step or by the rescue pass. An additional copy with this method may be a second-locus model, which the raw GFF3 marks with `lifton_rescue_second_locus=true`: a gene already placed once, added again where its protein aligns, as for the second copy of a duplicated gene. In a paralogous gene family that locus can belong to a related gene. |
| `LiftOn_chaining_algorithm` | Transcript status: LiftOn combined parts of the Liftoff and miniprot alignments to obtain a protein closer to the reference. |
| `LiftOn_miniprot` | Transcript status: LiftOn replaced the Liftoff model with the miniprot model because it gave a strictly higher protein identity. |
| `no_ref_protein` | Transcript status: no reference protein was available, so no protein-based refinement was possible. |

## Model evidence

| Item | Meaning |
|---|---|
| Coding reference features with a protein change or loss in the primary copy | Mapped protein-coding reference features whose primary target copy carries at least one mutation class other than `identical` or `synonymous`: its predicted protein differs from the reference, or the transcript or protein could not be aligned at all (`full_transcript_loss`, `no_protein`). Classes found only on additional copies do not count. |
| Target copies by mutation class | For each LiftOn mutation class (see *Mutation classes* below), the number of target copies with at least one transcript carrying it. These are not counts of individual mutation events, and one copy can carry several classes, so the counts can add up to more than the number of target copies. |
| DNA identity per transcript model | LiftOn aligns each transferred transcript sequence to its reference transcript and records the share of identical aligned positions as `dna_identity`. Like protein identity below, the summary reads it unrounded from `score.txt`. It gives the minimum, mean, and maximum over all transcript models carrying that value; 100% means the transcript sequence is unchanged. |
| Protein identity per transcript model | LiftOn translates each transferred coding transcript and records the share of identical aligned amino acids against the reference protein as `protein_identity`. Non-coding transcripts carry no value. The GFF3 attribute is rounded to three decimals, so `1.000` can hide a changed amino acid; the summary therefore reads the unrounded value from LiftOn's `lifton_output/score.txt`. A transcript model without a row there, added by LiftOn after it wrote that file, keeps the rounded value and is counted as *rounded to 0.1%*. The summary gives the minimum, mean, and maximum over all transcript models carrying it. Protein identity can stay at 100% while DNA identity is lower, because synonymous changes do not alter the protein. |

### Target sequence

| Item | Meaning |
|---|---|
| Target bases that are not A, C, G, or T | The target's bases written as `N`, where its sequence is unknown, and as other codes: IUPAC codes, where it is ambiguous, such as `R` for A or G, and gap characters (`-` or `.`). A codon containing one cannot be translated, so every gene whose coding sequence contains one is listed for review with the reason *unresolved bases* (see *Proteins* below). Lowercase bases, which some assemblies use to mark repeats, count as resolved. The input check warns about these bases before LiftOn runs; the count shown here is the summary step's, from the same target. |

### Mutation classes

| Value | Meaning |
|---|---|
| `identical` | The transcript sequence is identical to the reference. |
| `synonymous` | The transcript sequence differs, but the predicted protein is identical. |
| `nonsynonymous` | The protein differs through amino-acid substitutions only; it still ends at a regular stop codon and no other class applies. |
| `frameshift` | An insertion or deletion in the coding sequence whose length is not a multiple of three shifts the reading frame. |
| `start_lost` | The first amino acid of the predicted protein differs from the reference and is not methionine. |
| `inframe_insertion` | The protein differs, no coding frameshift was found, and the target transcript has extra bases somewhere in its alignment, including the UTRs. LiftOn does not check that the insertion lies in the coding sequence or that its length is a multiple of three. |
| `inframe_deletion` | The protein differs, no coding frameshift was found, and the target transcript lacks bases somewhere in its alignment, including the UTRs. LiftOn does not check that the deletion lies in the coding sequence or that its length is a multiple of three. |
| `stop_missing` | The predicted protein has no stop codon. |
| `stop_codon_gain` | A premature stop codon truncates the predicted protein. |
| `non_coding` | The reference transcript is non-coding, so no protein was compared. |
| `full_transcript_loss` | The transcript sequence could not be aligned to the reference at all. |
| `no_protein` | The transcript aligned, but no protein could be aligned to the reference protein. |

## Proteins

The summary step rates every coding gene's protein and lists the genes that need a closer look; the workflow's [README](README.md) explains why and how. The tab shows the rating's counts and lists the genes with any problem; filters show one review reason or all rated coding genes, including unchanged and untransferred ones; a warning replaces the list when the per-feature table is missing or cannot be read.

Assessments split rated genes into four disjoint groups, in the precedence order below. They add up to all rated genes; independent review reasons remain visible even when equality is unverified. Older assessments missing the required evidence are rejected rather than reinterpreted; refresh them explicitly from retained evidence.

| Item | Meaning |
|---|---|
| Needs review | At least one review reason, regardless of equality/completeness. Equality never clears a reason. |
| Unverified | No review reason, but a coding transcript, export, supported translation, or unambiguous correspondence is missing. This is not a biological disruption. |
| Exact match | No review reason, and every reference coding transcript has an identical supported primary-copy protein; no unmatched additional transcripts. Stop symbols are significant. |
| Near match | Supported exports differ, without a review reason; LiftOn's identity is at or above the configured threshold. |

Each group's count is followed by its share of the rated genes; the table ends with the rated genes and the minimum protein identity.

| Item | Meaning |
|---|---|
| Coding genes rated | Every reference feature categorized by LiftOn as `coding` or explicitly typed `protein_coding_gene` in the reference GFF3, even if LiftOn calls it `other`: its primary target copy, or the gene itself when it was not placed. Additional copies and other non-coding features are not rated. |
| Minimum protein identity | The run parameter: a gene whose protein identity lies below it is listed with the reason *below threshold*. |
| Showing | The filters with their gene counts; `›` marks the one the list shows. The list opens on *any problem*: every gene with a review reason or unverified proteins. Press `f` for the next filter: one review reason, *unverified proteins*, or *all coding genes*. One gene can have several reasons, so the reason counts can add up to more than *any problem*. |

The list puts the genes most likely to carry a real change first: those that are disrupted, lost, or unmapped and contain no unresolved base. The rest follow. Within each group the genes are ordered by protein identity, lowest first, with genes that have no protein at the top. The *Verdict* column shows the saved verdict. Press Enter for a gene's detail: its reference and target IDs, its reference and target positions, reasons, category, protein identity, mutation classes, LiftOn status, transfer method, and the unresolved bases in its coding sequence. You mark the gene there.

### Protein categories

| Category | Meaning |
|---|---|
| unmapped | LiftOn placed the gene nowhere on the target. |
| lost | The gene was placed, but no protein could be aligned to the reference protein. |
| disrupted | A frameshift, a premature stop codon, a missing stop codon, or a lost start changes the protein's end or reading frame. |
| in-frame indel | Amino acids were inserted or deleted without shifting the reading frame. |
| substitutions | The protein differs by amino-acid substitutions only. |
| unchanged | LiftOn reports no protein change. Inspect exported equality separately; these can disagree. |

When a gene has several transcripts, the most severe category among them counts, and its protein identity is the lowest among them.

### Review reasons

| Reason | Meaning | What to check |
|---|---|---|
| unmapped or lost | No target copy, or no protein could be aligned. | Is there a gap at the expected place, and does the miniprot annotation place the reference protein anywhere nearby? The gene may be absent in this strain. |
| disrupted | A frameshift, premature stop, missing stop, or lost start. | Whether the break is real or lies on an unresolved base; a real one can make the gene a pseudogene in this strain. |
| below threshold | The protein identity lies below the minimum protein identity. | Whether the gene sits among related genes, so the copy may sit at the wrong member of its family. |
| unresolved bases | The coding sequence contains bases that are not A, C, G, or T. | Whether an unresolved base explains the change; resolving the target first, for example with deeper sequencing, gives a cleaner rating. |

Sequence disagreement means LiftOn reported an unchanged protein but a supported exported protein differs. Inspect the literal sequences and CDS boundaries; do not strip stops or interpret this discrepancy as a confirmed biological mutation. Gene facts retain LiftOn's original identity, category, and mutation classes beside the equality evidence. The unverified filter shows genes in the unverified group; it does not hide independent review reasons.

The *Proteins genome review* section below explains how to check each reason in the browser.

### Review verdicts

Mark a listed gene on Gene details once you have checked it. Verdicts show in the list's *Verdict* column and on the gene's item card in the browser.

| Verdict | Meaning | Note |
|---|---|---|
| confirmed | Accept the transferred model. This does not establish function. | required |
| rejected | A misplacement or an artifact of the data, such as a break on an unresolved base. | required |
| needs correction | The model is wrong. | optional |

To correct a gene, use a GFF3 editor: [Artemis](https://www.sanger.ac.uk/tool/artemis/), [UGENE](https://ugene.net/), [Apollo](https://github.com/GMOD/Apollo3) (needs a server), or [Geneious Prime](https://www.geneious.com/) (commercial). GenoPilot cannot import the corrected gene yet.

Each mark records three independent, gene-level assessments. They describe the whole gene, not individual events, transcripts, or copies. Nothing is inferred from the automated rating or the annotation verdict.

**Genomic variation — what differs in the target DNA relative to the reference?** Select all that apply.

| Genomic variation | Meaning |
|---|---|
| SNV | One base differs at the same position. |
| MNV | Two or more adjacent bases are replaced together. |
| Insertion | The target has extra DNA between matching flanks. |
| Deletion | The target lacks DNA between matching flanks. |
| Duplication | A segment occurs in an extra copy. |
| Inversion | A segment is reverse-complemented; its flanks are not. |
| Translocation | A segment has moved to a different genomic location. |
| Other | The change is not listed. Describe it in the note. |
| Uncertain | The type of DNA change is unclear. |

**Molecular consequence — how does the change affect the transcript or predicted protein?** Select all that apply.

| Molecular consequence | Meaning |
|---|---|
| Synonymous | Different codon, same amino acid. Not necessarily neutral. |
| Missense | A codon change replaces one amino acid with another. |
| Frameshift | The reading frame shifts, changing downstream codons. |
| In-frame insertion | Amino acids are added; the downstream frame is unchanged. |
| In-frame deletion | Amino acids are lost; the downstream frame is unchanged. |
| Start lost | The original start codon no longer signals initiation. |
| Stop gained | A new stop codon ends translation early. |
| Stop lost | The original stop codon no longer ends translation. |
| Splice-related | The change may affect how the transcript is spliced. |
| Other | The consequence is not listed. Describe it in the note. |
| Uncertain | The molecular consequence cannot be determined. |

**Functional consequence — what do you predict about gene function?** Choose one. A prediction is not experimental confirmation.

| Functional consequence | Meaning |
|---|---|
| Not assessed | You have not evaluated function. |
| Likely preserved | The gene likely retains its usual function. |
| Possibly altered | Function may differ, but how or how much is unclear. |
| Predicted partial loss of function | Some activity is likely lost and some retained. |
| Predicted loss of function | The gene is unlikely to retain its usual function. |
| Uncertain | Evidence for function is insufficient or conflicting. |

An empty selection means no finding recorded, not evidence of no change. Saving *none* removes the whole mark, including its assessments and note, from the latest decision. The raw GFF3 stays unchanged.

Each saved mark writes a new complete decision, `decisions/review-<n>.yaml`; earlier ones stay unchanged. It records the checksums of the raw LiftOn GFF3 and of `results/feature-transfer.tsv`, and per verdict the note, the time, your user name on this computer, and the rating it was marked on.

When the rating changes, verdicts stay: one marked on an earlier rating is flagged, a gene no longer listed can only keep or lose its verdict, and a newly listed gene has none. If the latest decision cannot be read, GenoPilot names the file and saves no mark until it is fixed.

### Gene details and sequence comparison

On the Proteins list, press Enter to open Gene details. One shared tab bar contains Gene, Genomic DNA, CDS DNA, and Amino acids; Tab/←/→ switches between them. `n` and `p` open the next or previous gene of the list and keep the tab; the heading shows the gene's place in the list and the filter, such as `2/357 filtered for "any problem"`. `v` opens the gene in the browser: target and reference in two tabs that follow `n` and `p`, or only the reference when the gene was not transferred. The initial Gene tab shows the gene's facts, with ↑/↓ and PageUp/PageDown scrolling on small terminals. Sequence tabs open a sole transcript/target-copy pair directly; multiple pairs use a chooser within the same page and retain a pair-switching action. Every recorded coding gene is accessible, including unchanged and untransferred genes. Missing or unmatched transcripts are explicit choices, not silently substituted isoforms. Transcripts without CDS stay selectable: their identity, available transcript export and length, and genomic comparison are retained. CDS/protein views explicitly report that the transcript has no annotated CDS; this is not reported as a missing transcript.

The *Review* panel shows the saved mark on every tab. Press `m` and choose an annotation verdict with Space or ←/→. Tab or ↑/↓ moves between fields. On Genomic and Molecular, browse with ←/→ and toggle with Space. The checkbox refers to the current option; *Selected* lists all choices in that field. The line below explains the current option. On Functional, Space or ←/→ changes the selection. Enter a note if needed, then choose *Save mark*. Esc cancels; a failed save keeps your input.

Sequence evidence is loaded only after opening a sequence tab; Gene facts remain available if it is missing. Extraction runs with the transfer, but alignments do not. Opening an unprepared selection automatically starts the separate support workflow for only this transcript/copy and sequence type. A bright spinner between Ref and Tgt indicates preparation; saved alignment markers replace it in the same row when finished. Sequence rows, tables, and actions stay in place, with “—” for alignment metrics until the result is verified. Loading/background feedback on other tabs or before sequences are available uses the reserved bottom row. There are no manual start controls or live logs on this page. The saved comparison appears automatically when finished. Commands, complete logs, and provenance remain attached to the request. A compatible saved result opens without another process. The heading says whether the sequences are aligned, aligning, or not aligned because one is missing. Unaligned rows do not imply paired positions or differences. A table above the rows gives each sequence's contig, its full location, the shown window, and the strand; the reason a sequence is missing appears once, above the Review panel. Failed preparation is reported on the page without an automatic retry loop; reopening it permits a new linked attempt. Esc from a main tab returns directly to the protein list, cancelling unfinished preparation and waiting for cleanup first; so do `n` and `p`. The list retains its filter and selection. Genomic DNA includes introns; CDS is spliced. Select Previous/Next window with the usual list keys and activate with Enter. The two rows move together through saved global alignment columns; the window fills the terminal width. Switch back to Gene without interrupting background preparation. `?` opens help without losing the comparison selection. Layout budgets include wrapped shortcuts and the surrounding application banner/footer. Comparison details use tables: reference/target lengths and coding boundaries are separate from length change, exact identity, paired fraction, and window columns. Marker meanings are in `?` Help. Smaller views omit secondary tables while keeping the sequences and selected action visible; if controls cannot fit, enlarge the terminal. Stored evidence is never removed by resizing.

Coordinates are 1-based inclusive: genomic positions for genomic DNA, exported spliced positions for CDS, and residue positions for proteins. gffread removes the first CDS phase's incomplete leading codon bases from its CDS export; diagnostics retain the starting phase and both annotated CDS length (sum of segment lengths) and exported CDS length. Exported CDS coordinates start at 1 after that trimming. *Location* is written as in the browser, such as `3,153,539-3,159,350`, lowest position first. *Window* gives the shown rows' first and last position in reading order. A reverse-strand (−) sequence is shown as the gene reads: reverse-complemented, from its highest position down, so *Window* counts down. In the browser, left to right is always the forward strand. A reverse-strand gene therefore opens with the sequence reverse-complemented, showing the gene's own bases; read them right to left to match the CLI. *Settings* switches back to the forward strand. Bases keep the assembly's case, as in the browser: lowercase marks repeats (soft masking), not uncertainty, and compares equal to the same base in capitals. Gaps consume no position; protein stop markers are not residues and consume no residue position. A window containing only gaps/stops has no residue range.

Lengths show reference → target and their difference, in nucleotides or amino acids. Protein length excludes stop markers. Spliced transcript lengths include UTRs when annotated. Exact identity is unambiguous exact matches divided by all alignment columns, including gaps and displayed stops. Paired fraction is columns occupied in both rows divided by all columns; it does not establish homology or biological correctness. Neither number replaces LiftOn's ratings.

A vertical bar marks an exact match, `:` compatible ambiguity, `.` an incompatible mismatch, and `-` an alignment gap in either sequence. A shared ambiguous symbol is still uncertain, not confirmed identity. DNA uses A green, C bright blue, G yellow, T red, and ambiguity magenta. Mismatches have problem highlighting; the marker row and literal symbols remain meaningful without color.

Amino acids use one-letter codes. An underlined first residue marks an annotated CDS beginning in phase zero with ATG; methionine elsewhere does not establish a start. Coding-boundary diagnostics state present versus missing-or-partial starts/stops and count internal stops. A supported terminal stop is displayed as `*` even when omitted from gffread's protein FASTA; internal stops are problem-highlighted. Standard-code stop codons are TAA, TAG, and TGA in frame. Partial models and ambiguous codons can make a boundary uncertain. Only the standard genetic code is supported; mitochondrial and exceptional translations are deferred.

For missing transfers, choose a target chromosome/contig and save the inspection decision. Suggestions use names/header aliases and consistent transferred placements; users can choose any target contig. The execution screen shows the exact Snakemake command. Only the inspection may run. A prepared inspection requires a matching comparison and completion provenance with a valid output checksum. A missing, truncated, or inconsistent artifact is shown as incomplete without blocking other inspections or the gene's ordinary comparisons. Pending inspections can be resumed. Selecting an incomplete inspection offers a new linked retry decision; the original decision and all partial files remain unchanged. The same retention rule applies to automatically retried model comparisons when reopening their page. Requests are keyed by source evidence, selection, and the support implementation/settings, so changed inputs do not silently reuse old alignments.

**Target location unverified** means the target sequence was taken from the same numeric interval, not a mapped corresponding gene. A contig choice does not verify the location. Out-of-range intervals are unavailable; an interval extending past the target end is marked clipped. No match here does not prove gene loss. Such an inspection establishes genomic DNA only, never a target CDS or protein. Return to transferred-model evidence to inspect annotated sequences.

### IUPAC nucleotide symbols

| Code | Meaning |
|---|---|
| A | Adenine |
| C | Cytosine |
| G | Guanine |
| T | Thymine |
| R | A or G; purine |
| Y | C or T; pyrimidine |
| S | G or C |
| W | A or T |
| K | G or T |
| M | A or C |
| B | C, G, or T; not A |
| D | A, G, or T; not C |
| H | A, C, or T; not G |
| V | A, C, or G; not T |
| N | Any base; unknown |

A versus R is compatible but uncertain; C versus R is incompatible. Literal assembly gap symbols are not inferred bases; an interval containing unsupported symbols is unavailable rather than silently altered.

### Amino-acid symbols

| One letter | Three letters | Full name |
|---|---|---|
| A | Ala | Alanine |
| R | Arg | Arginine |
| N | Asn | Asparagine |
| D | Asp | Aspartic acid |
| C | Cys | Cysteine |
| E | Glu | Glutamic acid |
| Q | Gln | Glutamine |
| G | Gly | Glycine |
| H | His | Histidine |
| I | Ile | Isoleucine |
| L | Leu | Leucine |
| K | Lys | Lysine |
| M | Met | Methionine |
| F | Phe | Phenylalanine |
| P | Pro | Proline |
| S | Ser | Serine |
| T | Thr | Threonine |
| W | Trp | Tryptophan |
| Y | Tyr | Tyrosine |
| V | Val | Valine |
| B | Asx | Aspartic acid or asparagine (D/N) |
| Z | Glx | Glutamic acid or glutamine (E/Q) |
| J | Xle | Isoleucine or leucine (I/L) |
| X | Xaa | Unknown amino acid |
| U | Sec | Selenocysteine; exceptional translation, not supported here |
| O | Pyl | Pyrrolysine; exceptional translation, not supported here |
| * | — | Stop codon, not an amino acid |
| - | — | Alignment gap, not an amino acid |

## Validation

Validation follows Proteins in the tab bar. It shows structural status and counts, then every saved finding separately, with Log Level and Message columns. Repeated messages are not grouped; original line numbers and report order within each level are retained, with errors before warnings. All findings come from the transferred-GFF3 validator, so no redundant Source column is shown. ↑/↓ selects a finding; PageUp/PageDown moves by a page. Only visible rows are rendered, including after resizing. Files links the raw report. Missing or inconsistent reports are marked unavailable; saved counts remain visible.

| Item | Meaning |
|---|---|
| Status | Result of the structural check of the transferred GFF3: passed or failed. It checks the GFF3 version header, coordinates, strand, CDS phase, identifiers, and parent relationships, not biological correctness. A failed check is a scientific result that is kept for review, not a failed workflow execution. |
| Errors | Structural problems in the transferred GFF3 that make it unsafe for downstream use. Any error sets the run status to `validation-failed`. The validation report lists each error. |
| Warnings | Structural findings in the transferred GFF3 that should be reviewed but do not block downstream use. Warnings without errors ordinarily set `completed-with-warnings`; degraded execution takes precedence and remains separately visible. |

### Common warnings and their causes

These warnings describe GFF3 structure, not confirmed biological changes. The raw LiftOn output is retained unchanged.

| Warning | Cause and interpretation | What to check |
|---|---|---|
| `phase should be '.' for non-CDS feature 'exon'` | GFF3 column 8 is a coding phase only for CDS rows. Exons, genes, and transcripts should use `.`. A numeric value on an exon can arise when an exporter carries a CDS phase onto another feature type. The warning alone does not establish which tool introduced it, a frameshift, or an incorrect protein. | Inspect the reported line and compare the reference and raw transferred GFF3. In a reviewed derivative, use `.` for non-CDS rows; do not erase valid CDS phases or overwrite raw evidence. |
| `ID 'cds-example' is used by 2 feature lines (valid for a shared multi-part feature)` | One discontinuous feature, such as a CDS split across exons, can validly share its ID across several rows. The validator warns whenever an ID repeats; it does not establish whether those rows truly belong to one feature. This is not a count of duplicated genes. | Check that the rows are compatible parts of the same feature: type, sequence, strand, and parent relationships. Keep a legitimate multi-part ID shared; unrelated features with colliding IDs need distinct IDs and consistent Parent references in a reviewed derivative. |
| `feature has no ID attribute` | A non-exon row has no ID. Some unreferenced features can omit it, but a feature named by another row's Parent must have a matching ID; a missing parent match is an error. | Check the feature's role and parent/child relationships before assigning an ID in a derivative. |

## Files

The run directory and the run's own files are explained in the general run results page.

### Input files

Reference genome FASTA, reference annotation GFF3, and target genome FASTA are listed as run copies under `resolved/`, relative to the run directory. These are the files the workflow used, for both local and remote inputs. Original local source paths are also shown when recorded. Each path is checked independently and marked missing if unavailable; a removed original does not make its retained run copy unavailable.

### Derived files

Rewrites of this run's GFF3 made with find and replace, listed under the run directory. Press `g` to rename IDs or other attribute values in the raw LiftOn GFF3 or in an earlier rewrite that is not outdated: the result goes to a new folder in the run's `derived/` folder, and the run's own files stay unchanged. A rewrite is marked *outdated* when its source changed since. The general run results page and [Find and replace in GFF3](../../docs/gff3-find-and-replace.md) explain the details.

### Generated reports

| Item | Meaning |
|---|---|
| Per-feature transfer table (TSV) | One row per selected reference feature and per target copy, with LiftOn's target identifiers, coordinates, transfer method, lowest identities, and mutation classes. Feature types are the reference types, even when LiftOn emits a coding feature as `gene`. |
| Metrics (JSON) | All metrics shown on this page with their persisted one-line definitions, in machine-readable form. |
| Completion summary (JSON) | The entry point read by this application: run status, the metrics, and links to all reports and evidence. |
| Sequence evidence | `results/sequences/index.json` links extracted per-gene sequences and diagnostics. The directory also holds transcript/CDS/protein FASTAs, gffread coding-status derivatives, and extraction commands. Requested alignments live in `results/sequence-comparisons/`; unverified region inspections in `results/sequence-inspections/`. Each has its own immutable decision and completion provenance, separate from the initial run. |
| Validation report (JSON) | Every structural validation error and warning found in the transferred GFF3. |
| Target unresolved bases (BED) | The target's intervals of bases that are not A, C, G, or T, in 0-based BED coordinates: the evidence behind each gene's count of unresolved bases, readable in any genome browser. |

### Source evidence

A path marked *missing* does not exist in the run directory now.

| Item | Meaning |
|---|---|
| Raw LiftOn GFF3 | The unmodified GFF3 written by LiftOn. It supplies coordinates, identities, and mutation classes for the per-feature table, but LiftOn's structured reports stay authoritative for the counts. |
| LiftOn output directory | The complete LiftOn output directory, including statistics, intermediate files, and its own logs. |
| LiftOn run manifest | LiftOn's machine-readable record of its run, including the counts cross-checked against the other reports. |
| LiftOn completeness by feature type | LiftOn's per-type table of selected, lifted, missed, and additional features. |
| LiftOn mapped features | LiftOn's list of mapped reference features with their copy count and category. |
| LiftOn mapped transcripts | LiftOn's list of mapped reference transcripts with their copy count and category. |
| LiftOn unmapped features | LiftOn's list of reference features it could not place on the target assembly. |
| LiftOn extra-copy features | LiftOn's list of reference features placed more than once, with their copy count. |
| LiftOn selected feature types | The top-level feature types LiftOn selected for transfer from the reference GFF3. |

## Proteins genome review

On the Proteins tab and on Gene details, press `v` to open the selected gene in the browser: target and reference in two tabs, or only the reference when the gene was not transferred. Walk the listed genes from there. On the other result tabs, `v` offers *Proteins* next to *Target* and *Reference*, which opens the target view at the gene selected on the Proteins tab. Both views list the genes as items, in the same order and with the same filter as the tab: the target view (see *Target genome view* below) at their target positions, the reference view at their reference positions. Each item card shows the gene's facts and saved verdict; marking updates it. The browser's previous and next move the selection on the Proteins tab too, and selecting another gene on the tab moves the browser. Choosing another filter closes the views; press `v` again to open them for the new list. An unmapped gene has no target position, so the target tab keeps its last gene.

Two presets set the zoom. Both show bases around the gene, so the browser's location is wider than the gene's; the gene itself is highlighted.

| Preset | Shows |
|---|---|
| Gene ± 500 bases | The gene with 500 bases on each side, so the neighbouring genes show whether the locus belongs to a gene family or a rearranged region. |
| Region ± 10,000 bases | 10,000 bases on each side of the gene, to see a cluster of listed genes or a gap. |

The view has the target view's tracks, with two differences from the plain target view:

- **The Liftoff and miniprot annotations are shown on opening.** The reference annotation lies in the reference genome's coordinates and cannot be drawn on the target, but these two bring the reference gene into the target's coordinates: the Liftoff annotation is the reference gene's structure lifted by its DNA, under the reference's IDs, and the miniprot annotation is the reference protein aligned to the target, with its frameshifts and stops. Compare both with the transferred model to see what changed.
- **The Unresolved bases track** marks every stretch of bases that are not A, C, G, or T. It is shown on opening and is checked against its recorded checksum like the transferred annotation. When the target has no such base, its file is empty and Tracks lists it as an empty file that cannot be switched on.

The **Genes to review** track above them is not a file: it marks each listed gene at its target position. Click a marker to select that gene and see its facts in the details panel; *Gene details* above the viewer shows the same facts for the selected gene, including its reference position. To see the gene as it is in the reference, open the Reference view and enter that position. A track you show or hide keeps that choice when you move to the next or previous gene.

What to look at for each reason; the browser only shows evidence, and nothing it shows is saved:

| Reason | What to look at | Points to |
|---|---|---|
| disrupted | Zoom into the coding sequence: a stop mark inside an exon is a premature stop codon. For a frameshift, switch on the three-frame translation and see which frame the sequence continues in. | a real change, such as a pseudogene in this strain |
| disrupted, on or next to an unresolved base | The Unresolved bases track marks an `N` or IUPAC code at or beside the break. | an artifact of the data; resolve the target first |
| below threshold | The *Region* preset: does the gene sit among related genes? Compare the miniprot annotation's model whose `Target` names this gene. | the copy may sit at the wrong member of a gene family |
| unmapped or lost | A lost gene: is there a gap at its place, and does the miniprot annotation place the reference protein nearby? | the gene may be absent in this strain, or its structure changed |
| unresolved bases | The Unresolved bases track inside the gene's exons. | the finding may be an artifact of the data |

A gene's LiftOn status says how LiftOn built its model; it is not a review reason. Where it is not `Liftoff`, switch on the Liftoff and miniprot annotations and compare their exons: where miniprot follows the reference protein better, a splice site, start, or stop has moved in the target.

## Transfer genome views

Press `v` on the result page and choose *Target* or *Reference* to look at the transfer in the browser; *Proteins* opens the target view with the genes listed for review (see *Proteins genome review* above). Open this guide from the `?` help menu while a view is open. The views only show what the run produced; they change nothing.

A gene lies at different coordinates in the reference and the target, because the assemblies differ in length and order. The two views therefore cannot be shown on top of each other; open the other view to compare, which replaces the current one. `v` on a listed gene is the exception: it opens both, in separate browser tabs. The assemblies and the reference and transferred annotations are checked against their recorded checksums before a view opens, and a view whose file changed is refused.

## Reference genome view

The reference view shows the reference assembly that the annotation was transferred from, with two rows of tracks: the DNA sequence at the top, and below it the reference annotation, the source of every transferred gene.

**The long bar across the whole sequence.** An annotation downloaded from NCBI starts each chromosome or contig with a `region` record. It is drawn as one bar from the first to the last base, labelled with the sequence's name or number, and clicking anywhere on it shows the sequence's general metadata, such as the strain, the collection date, and where the sample was collected. It is not a gene. It is shown by default; to hide it, open Settings, choose the reference annotation, and switch off Show `region` records. A local reference annotation may have no such record.

**Genes in two rows.** The genes below the bar may take two rows, the second holding fewer genes, mostly on the reverse strand. Both rows are one annotation track: a gene moves to a second row only where it overlaps its neighbour, so that neither hides the other. In compact genomes such as fungi, neighbouring genes on opposite strands often share their ends; a gene on the forward strand followed by one on the reverse strand is the most common case, and the later of the two moves down. The row carries no meaning. Choose the collapsed layout in Settings to draw the track in one row, with overlapping genes on top of each other.

Use the reference view to see a gene as it was before the transfer: its exons, its coding sequence, and its attributes in the click details. Then find the same gene in the target view at its target position; see *Finding a gene* below.

## Target genome view

A **model** is a proposed structure for one copy of a gene at one place in the genome: where its exons lie, which part of them codes for protein, and so which protein the gene makes. It is a prediction from evidence, not an observation. In the browser, one model is one drawn transcript, with boxes for exons, thin lines for introns, and thick parts for the coding sequence; in a GFF3 file it is an `mRNA` record with its `exon` and `CDS` records. For one gene, the target view can show up to three models at the same place: Liftoff's suggestion, miniprot's suggestion, and LiftOn's final choice. When they agree, the transfer was straightforward; when they differ, the transferred model shows which suggestion LiftOn chose.

The target view shows the target assembly with three annotations below the DNA sequence, and the target's unresolved bases below them. All three are GFF3 files of the same kind, holding gene models; they differ in which program made them and in their role. Each track's label says both:

| Track | File | What it holds | Shown on opening |
|---|---|---|---|
| Transferred annotation · GFF3 · LiftOn result | `results/annotation/lifton.raw.gff3` | LiftOn's final result, the annotation this run produced: one model per gene copy. | yes |
| Liftoff annotation · GFF3 · LiftOn intermediate | `lifton_output/liftoff/liftoff.gff3` | LiftOn's first step: Liftoff lifts each reference gene by its DNA sequence, one model per gene where the gene was placed. | no |
| miniprot annotation · GFF3 · LiftOn intermediate | `lifton_output/miniprot/miniprot.gff3` | LiftOn's second source: miniprot aligns each reference protein to the target. | no |
| Unresolved bases · BED | `results/target-unresolved.bed` | The stretches of target bases that are not A, C, G, or T. | yes |

LiftOn starts from the Liftoff annotation and uses miniprot only to repair a protein or to add a missing gene; see *Transfer methods* above. The transferred annotation is therefore the Liftoff annotation for almost every gene: the two differ only where a transcript's `status` in the click details is not `Liftoff`, that is where LiftOn chained Liftoff and miniprot parts (`LiftOn_chaining_algorithm`), replaced the Liftoff model (`LiftOn_miniprot`), or added a gene from miniprot (`miniprot`). The transferred annotation also carries LiftOn's `protein_identity`, `dna_identity`, `mutation`, and `status`, which the Liftoff annotation lacks.

Both intermediate annotations therefore start hidden; switch them on in Tracks to compare a gene whose `status` is not `Liftoff` or whose protein changed. The miniprot annotation needs care: miniprot aligns every reference protein on its own to its best match anywhere in the target, without knowing where its gene lies. A protein whose own gene is missing or changed in the target therefore lands on a related gene's locus, even on another chromosome, and related proteins stack up there with different lengths and exons. LiftOn uses a miniprot model only together with the Liftoff model of the same transcript at the same place, or as a new gene where Liftoff placed none; the other miniprot models are not part of the result. At a gene, the miniprot model whose `Target` names that gene's own transcript is the one to compare.

Like the reference annotation, each track places overlapping genes in a second row; the rows are still one track. The target tracks have no `region` bar, because LiftOn does not transfer these records.

The intermediate files are part of LiftOn's output directory, whose checksum covers the directory as a whole; their tracks are therefore labelled *unverified*. An intermediate file missing from the run stays listed in Tracks with its problem.

Zoom in on a gene until the exons show their amino acids. Each model draws its start codon and its stop codon as marks inside its exons:

- **Same exons in the transferred, Liftoff, and miniprot models**: the transfer kept the reference structure, as for most genes.
- **A stop mark well before the end of the gene**: a premature stop codon truncates the protein (`stop_codon_gain`).
- **No stop mark at the end**: the protein has no stop codon (`stop_missing`).
- **A frameshift**: switch on the three-frame translation of the reference sequence in the display settings. After an insertion or deletion whose length is not a multiple of three, the coding sequence continues in another of the three frames. A model that keeps the old frame soon meets a stop codon there; a model with a short extra intron or gap at that place has stepped around the shift to stay in frame.
- **Exons that differ between the miniprot and the Liftoff model**: the two methods disagree about the gene structure here. miniprot follows the protein and may place a different splice site or skip a short exon; Liftoff follows the DNA of the whole gene. The transferred model shows which one LiftOn chose.

Click a transferred transcript to see LiftOn's attributes:

| Attribute | Meaning |
|---|---|
| `protein_identity` | The share of identical aligned amino acids between the transferred and the reference protein, rounded to three decimals: 1.000 means at least 0.9995. |
| `dna_identity` | The share of identical aligned bases between the transferred and the reference transcript, rounded to three decimals. |
| `mutation` | The transcript's mutation classes, separated by commas; see *Mutation classes* above. |
| `status` | How LiftOn obtained the transcript; see *Transfer methods* above. |

A miniprot model is the alignment of one reference protein to the target. miniprot does not know genes, so it numbers its models in the order it finds them, such as `MP000001`, and the browser labels them by that ID. Click a model to see which protein it aligned and how well:

| Attribute | Meaning |
|---|---|
| `Target` | The aligned reference protein and the part of it covered, as `<protein> <first> <last>`: amino-acid positions, counted from 1 with both ends included. The protein is named by its reference transcript's ID, the same ID as in the other tracks. LiftOn's reference proteins end with the stop sign `*`, so a protein of 440 positions has 439 amino acids and its stop. `1 440` on such a protein means the whole protein aligned, its stop included; a range that starts after 1 or ends before the protein's length means part of it found no match here. On a CDS, the range is the part of the protein that this exon encodes; consecutive exons continue each other's range, and a gap between them marks residues that did not align. |
| `Identity` | The share of identical amino acids in the aligned part, from 0 to 1. Unaligned parts of the protein are not counted, so read it together with the `Target` range. |
| `Positive` | The share of amino acids that are identical or similar in their chemistry; at least as high as `Identity`. |
| `StopCodon` | How many stop codons lie inside the alignment. Because the reference protein ends with its stop, a complete model normally has 1: the regular end. More than 1 means a premature stop codon in the target; on a CDS it marks the exon that contains a stop. |
| `Frameshift` | How many frameshifts miniprot placed to keep the protein aligned: an insertion or deletion whose length is not a multiple of three. Absent when there is none. |
| `Donor`, `Acceptor` | A splice site that is not the usual `GT` at the start or `AG` at the end of an intron, with the two bases found instead, such as `GC`. Some such sites are real minor splice sites; they are also a place to check for an alignment artefact. |
| `Rank` | 1 for this protein's best alignment in the target, 2 and higher for further alignments elsewhere, such as the copy of a duplicated gene or a related gene. |

## Finding a gene

The Region field accepts positions, not names. To find a gene, look up its position in the per-feature transfer table (see *Generated reports* above): it lists each reference feature with its target coordinates. Enter the target position in the target view, or the reference position, from the reference annotation, in the reference view. A transferred transcript keeps its reference ID, so it carries the same `ID` in the click details of both views; an additional copy adds a suffix such as `_1`.

To compare a gene with an additional copy, enter both positions separated by a space; the target view shows them side by side.
