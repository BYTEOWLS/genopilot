# Genome annotation transfer

This workflow copies the gene annotation of a reference genome onto a target genome, such as a newly assembled or consensus genome of a related strain of the same species. It maps every reference gene model onto the target with LiftOn [1], keeps LiftOn's own output as evidence, checks the structure of the resulting GFF3, and reports how much of the annotation was transferred and how the transferred genes changed.

The result is a target annotation to review, not a curated one: genes the target lacks, gained copies, and changed proteins are reported rather than resolved. Every coding gene's protein is rated, and the genes that need a closer look are listed for review with their reasons. What every item of the result page means is explained in the workflow's [results page](results.md).

## Inputs

- **Reference**: a genome FASTA and its annotation GFF3 [2], either local files or a genome selected from the catalog. The selected provider must supply both files.
- **Target**: the genome FASTA to annotate, either a local file or a genome selected from the catalog.

Both are copied into the run directory with a SHA-256 checksum before any step reads them, so no later step depends on where an input came from. Catalog inputs snapshot the provider, pinned identifier, and parameters; reuse checks the required files and checksums. NCBI files use the Datasets REST API [8]; other providers use their own pinned routes through the same verified catalog cache. Download the reference FASTA and GFF3 in one catalog copy, and the target FASTA, before configuring a run. Workflow fields do not accept typed identifiers.

Fresh catalog annotation downloads can include provider-owned compatibility preparation. VEuPathDB preserves the raw source while normalizing exact coding-gene feature names and biotype attributes; see [VEuPathDB preparation](../../docs/provider-veupathdb.md). Input provenance retains its per-artifact policy, counts, and source/final checksums. Existing caches and runs are not rewritten: explicitly redownload and start a new run. These adaptations do not prove biological correctness or replace execution-health and sequence assessment.

Remote inputs save a pinned provider reference and a `reuse` or `refresh` cache decision. Reuse can snapshot a verified catalog copy from another output root; the resolver rechecks the role-required checksums and protects the files through copying. Missing files download through the same packaged REST implementation used by the catalog. Direct Snakemake execution needs Node on PATH or an absolute `GENOPILOT_NODE_EXECUTABLE`; managed execution supplies it. No Datasets CLI is installed or invoked. Input provenance records the reference, provider facts, Node version, checksums, and `downloaded`; verified reuse remains `imported`, not a computed or cached stage. Resolver command records use Snakemake's actual Python executable and the packaged script's absolute path. Saved configurations use schema 2; older configurations require a new run, not migration.

When reference and target name the same remote genome, Snakemake resolves them one at a time to avoid cache-lock contention. Different genomes remain parallelizable. The jobs stay independent, so missing reference annotation does not prevent target resolution under `--keep-going`.

## Parameters

| Parameter | Default | Meaning |
|---|---|---|
| LiftOn profile | same-species | Fixed: LiftOn's defaults for genomes of the same species. No tuning options are exposed. |
| Minimum protein identity | 99% | A coding gene whose transferred protein matches the reference protein less closely, in its least similar transcript, is listed for review. Up to two decimal places, such as 99.99. Only the summary step uses it. |

The output directory, run name and description, and CPU allocation are recorded with the run but do not change its results.

## Background

A **gene model** is the set of GFF3 features that describe one gene: the gene, its transcripts, and their exons and coding sequences (CDS), linked by `Parent` attributes. Transferring an annotation means finding where each reference gene model lies on the target genome and writing it in the target's coordinates.

LiftOn combines two aligners. Liftoff [3] aligns each gene's DNA sequence with minimap2 [4], which works well while the target's sequence stays close to the reference. miniprot [5] aligns the reference protein instead, which still finds a gene whose DNA changed but whose protein is conserved. LiftOn builds each transferred gene model from both alignments and keeps the one whose protein is closest to the reference, comparing proteins with parasail [6]. A gene can be placed more than once, for example after a duplication in the target; the extra placements are reported as additional copies. When the DNA lift placed a gene once, LiftOn can still add one model at a second locus where miniprot finds the gene's protein and no other model lies, which recovers the second copy of a duplicated gene; such a model is marked `lifton_rescue_second_locus=true` in the raw GFF3. Between strains of one species this rarely adds anything, but in a paralogous gene family the second locus can belong to a related gene, so review these copies before relying on them.

For every transferred transcript LiftOn compares the target's sequence and protein with the reference and records its identities and **mutation classes**, such as `synonymous`, `frameshift`, or `stop_codon_gain`. These say what changed in the protein, not whether the gene still works.

### Rating the transferred proteins

A transfer only moves coordinates. Comparing proteins tells whether a copied gene model still describes an intact protein in the target, which DNA identity cannot: many synonymous changes leave the protein unchanged, while a single inserted base can shift its reading frame. The summary step preserves LiftOn's ratings and independently checks literal equality of the existing gffread protein exports; it runs no additional alignments. It rates the gene's primary target copy, or the gene itself when LiftOn could not place it, and takes the gene's most changed transcript.

A coding reference feature is one LiftOn categorizes as `coding`, or one explicitly typed `protein_coding_gene` in the reference GFF3. LiftOn can label the latter `other`; that reported category stays unchanged in the transfer table, but does not suppress its protein rating. Other non-coding and pseudogene features are not rated unless LiftOn categorizes them as coding.

Each rated gene gets one **protein category**, the most severe that applies:

| Category | When |
|---|---|
| unmapped | LiftOn placed the gene nowhere on the target. |
| lost | No protein could be aligned to the reference protein (`full_transcript_loss`, `no_protein`, or no protein identity at all). |
| disrupted | A frameshift, a premature stop codon, a missing stop codon, or a lost start (`frameshift`, `stop_codon_gain`, `stop_missing`, `start_lost`). |
| in-frame indel | An insertion or deletion that keeps the reading frame (`inframe_insertion`, `inframe_deletion`). |
| substitutions | Amino-acid substitutions only (`nonsynonymous`). |
| unchanged | LiftOn reports no protein change (`synonymous`, `identical`, or no mutation class). This label alone does not establish exported protein equality. |

The categories come from the mutation classes rather than from identity, because a frameshift near the end of a protein still leaves a high identity. A gene is **listed for review** with one or more reasons:

| Reason | When |
|---|---|
| unmapped or lost | The category is unmapped or lost. |
| disrupted | The category is disrupted. |
| below threshold | The protein identity lies below the minimum protein identity. |
| unresolved bases | The gene's coding sequence contains target bases that are not A, C, G, or T. |
| sequence disagreement | LiftOn reports an unchanged protein, but a supported exported primary-copy protein differs. |

An **unresolved base** is an `N`, written where the target's sequence is unknown, or another IUPAC code, written where it is ambiguous, such as `R` for A or G. A codon containing one cannot be translated, so the protein looks changed, or its frame broken, without any real change in the target: such a finding may be an artifact of the data rather than biology. The input check counts the target's unresolved bases before LiftOn runs and warns about them, and the summary step counts them per gene and writes their intervals as a BED file.

LiftOn's transcript status, which says whether LiftOn kept the Liftoff model, chained it with miniprot, or replaced it, is recorded for every rated gene but is not a review reason: LiftOn rebuilds a model to obtain a protein closer to the reference, and most rebuilt genes end up with an almost identical protein.

Protein groups are disjoint, in this order: existing review reasons (including sequence disagreement), unverified sequence evidence, exact equality, then near matches. Exact equality requires supported matching primary-copy proteins for every reference coding transcript, with no unmatched additional transcripts; stop symbols remain significant. Missing exports, ambiguous correspondence, and unsupported translations are unverified, not biological disruptions. Equality never clears a review reason. Older assessments without sequence-backed groups require an explicit refresh; opening a run never migrates them.

LiftOn execution health is read separately from its structured manifest. Internal pipeline failures or partial execution make the transfer degraded even when its GFF3 is structurally valid. Unknown health never establishes success. Partial reports remain available; GenoPilot does not repair LiftOn's models or infer provider compatibility from structural input validity.

The rating ranks genes for a closer look; it does not predict their effect. Identity is not function: a single substitution in an active site can matter more than many conservative ones, and "changed" means different from the reference, not wrong.

## Steps

1. **Prepare genome files**: copy local files or resolve pinned catalog references, reusing verified files or downloading the required artifacts, and record their checksums.
2. **Check reference and target**: check the structure of the FASTA and GFF3 files and that the reference annotation's sequence names exist in the reference FASTA, and count the bases that are not A, C, G, or T, warning about those in the target. LiftOn starts only when this check passed; otherwise the report stays in place with every problem it found.
3. **Map reference annotations**: LiftOn maps the reference gene models onto the target. Its raw GFF3 and its complete output directory are kept unmodified.
4. **Check transferred gene models**: check the structure of LiftOn's GFF3: the version header, coordinates, strand, CDS phase, identifiers, and parent relationships. A failed check is kept as a scientific result for review, not treated as a failed run.
5. **Extract DNA and proteins**: gffread [9] exports reference and target transcript, CDS, and protein FASTAs and coding-status attributes without filtering or correcting models. No pairwise alignments run here. Structurally invalid target annotations skip extraction with an explicit reason.
6. **Assess transferred genes**: the per-feature transfer table with LiftOn's rating, exported protein equality and its evidence, the metrics, the target's unresolved bases, and a completion summary separating execution health from structural validation. LiftOn may emit a reference `protein_coding_gene` as `gene`; copies are matched by reference ID and copy number, while reported feature types remain the reference types.
7. **Save reproducibility records**: the run's artifact index and provenance record.
8. **Prepare citation files**: how to cite the run, from its provenance: the tools that ran with their versions and references, a draft methods paragraph, and BibTeX and RIS.

### Sequence comparisons

The Proteins tab offers genomic DNA (gene span including introns), spliced CDS, and amino acids for each reference coding gene, transcript, and target copy. Transcript correspondence follows IDs and recorded copy suffixes; unmatched transcripts stay visible but unpaired. A transcript without CDS retains its identity and available transcript export; missing CDS/protein is explicit, never treated as a missing transcript. Predicted sequences are not proof of expression or function.

Only the standard genetic code is supported. Known alternative-code, organelle, and exceptional-translation annotations are flagged and their protein comparisons are unavailable; their raw standard-code gffread exports must not be interpreted as supported translations. Mitochondrial translation is deferred. Coding diagnostics and structural validation answer different questions; neither overrides LiftOn's ratings.

Comparisons use Parasail global affine-gap alignment, nuc44 for DNA and blosum62 for proteins, with gap-open/extension penalties 10/1. J/O/U score as X but retain their original symbols in the view. Identical sequences bypass alignment. Work, sequence-length, and per-pair time limits are recorded with each requested comparison. Traceback permits up to 250 million cells (roughly 1 GiB for one pair); longer comparisons remain bounded by the [support policy](../support/sequence-comparison/scripts/sequence_alignment.py). Exceeding a limit yields an unavailable comparison, never a partial alignment. Exact identity counts unambiguous exact matches over all columns, including gaps and displayed stops; paired fraction counts columns occupied in both rows over all columns. These are not LiftOn identity scores.

For untransferred genes, choose a target chromosome/contig to inspect the reference interval at the same numeric coordinates. Suggestions use FASTA identifiers/header chromosome aliases and consistent transferred-gene placements; ambiguous or absent matches require manual choice, never file order. Confirming a contig does not verify the gene's location. Insertions, deletions, and rearrangements can move it elsewhere; no match here is not evidence of absence. Only genomic DNA is established, not CDS or protein. Intervals extending beyond the target end are explicitly marked clipped.

Pairwise alignments run only for opened comparisons: choose a transcript/copy and sequence type to start preparation automatically in the background. The packaged [support workflow](../support/sequence-comparison/README.md) runs only that selection with Parasail [6], records its inputs/settings, and saves the result for later visits. Compatible saved alignments need no process; changed source evidence or support settings require a new comparison.

Each same-coordinate inspection is an explicit decision followed by that separate support workflow. The execution screen shows the exact command and refuses a dry run beyond the requested comparison. Missing upstream evidence fails rather than rerunning LiftOn or gffread. Pending inspections can be resumed. Incomplete comparison/provenance pairs remain visible and do not block other evidence; the application saves a new linked retry decision without replacing any original decision or partial artifact. Direct execution uses the support Snakefile and its application-saved request as configuration; see the support README for the command. Inspection evidence and provenance remain separate from the initial run's artifact index.

## Outputs

Paths are inside the run directory.

| Path | Content |
|---|---|
| `resolved/` | the checksummed copies of the reference FASTA and GFF3 and the target FASTA |
| `results/input-validation.json` | the structural check of the inputs |
| `results/annotation/lifton.raw.gff3` | the transferred annotation exactly as LiftOn wrote it |
| `results/annotation/lifton_output/` | LiftOn's statistics, intermediate files, and its Liftoff and miniprot outputs |
| `results/validation.json` | the structural check of the transferred annotation |
| `decisions/sequence-comparisons/` | immutable selected-pair/type requests, in JSON-compatible YAML |
| `results/sequences/` | gffread reference/target FASTAs, coding-status GFF3 derivatives, indexed transcript/copy sequence pairs, diagnostics, extraction commands, and tool versions |
| `decisions/sequence-inspections/` | immutable user-confirmed target-contig choices, in JSON-compatible YAML |
| `results/sequence-comparisons/` | explicitly requested transcript/copy/mode comparisons and checksummed provenance |
| `results/sequence-inspections/` | separately requested same-coordinate genomic comparisons and their checksummed provenance |
| `decisions/review-<n>.yaml` | Optional manual [review decisions](results.md#review-verdicts) with annotation verdicts, gene-level assessments and notes. These do not modify the transferred GFF3. |
| `results/feature-transfer.tsv` | one row per selected reference feature and per target copy, with the reference feature's position, and each coding gene's protein category, LiftOn status, unresolved bases, and review reasons |
| `results/target-unresolved.bed` | the target's intervals of bases that are not A, C, G, or T |
| `results/metrics.json` | the transfer metrics and the counts of the protein rating, with their one-line definitions |
| `results/summary.json` | the run status, the metrics, and links to every report |
| `artifacts.yaml` | every file's checksum and whether it was generated or imported |
| `provenance/run.json` | the GenoPilot version and build that saved the configuration, the effective configuration, commands, tool versions, resources, input checksums, and the checksums of the assessment scripts |
| `citation/` | how to cite the run: `CITATION.md` with the GenoPilot version, the tools that ran with their versions and references, a draft methods paragraph built from the configuration, and the references as BibTeX and RIS, also as `references.bib` and `references.ris` |
| `logs/` | the log and benchmark of every step |

Existing runs can explicitly refresh assessment from Run Details without repeating transfer or extraction. See [assessment refresh](results.md#refresh-an-existing-assessment) for the retained-evidence requirements and direct Snakemake command.

## Disk space

Before a run, the start page estimates disk need from the reference FASTA/GFF3 and target FASTA, using the conservative factors in [`manifest.yaml`](manifest.yaml). They include resolved genomes/indexes, LiftOn evidence, gffread exports, and saved comparisons. These allowances are provisional: overlapping genes, many isoforms, or additional copies can exceed them; a complete sequence-enabled cohort benchmark is still needed.

No step declares temporary files, so the estimated peak equals what the run keeps; scratch files a tool writes and deletes while it runs are not measured. A remote genome counts once it is in the download cache; before its first download, the estimate says it leaves it out. Once a run has completed on the same machine, its measured size, duration, and peak memory replace these factors, scaled by the size of the new run.

## Tools

The versions are pinned only in the files linked below and recorded in every run's provenance.

| Tool | Role | Pinned in | Reference |
|---|---|---|---|
| Snakemake | scheduling, per-step environments, reruns | GenoPilot runtime ([`pixi.toml`](../../runtime/pixi.toml)) | [7] |

| LiftOn | annotation transfer | [`lifton`](envs/lifton/environment.yaml) | [1] |
| minimap2 | DNA alignment inside Liftoff | [`lifton`](envs/lifton/environment.yaml) | [4] |
| miniprot | protein-to-genome alignment | [`lifton`](envs/lifton/environment.yaml) | [5] |
| parasail | protein and sequence comparison | [`lifton`](envs/lifton/environment.yaml) | [6] |
| gffread | transcript, CDS, and protein extraction; coding diagnostics | [`sequences`](envs/sequences/environment.yaml) | [9] |
| parasail_aligner | optional, on-demand global DNA/protein comparisons | [support workflow](../support/sequence-comparison/envs/alignment/environment.yaml) | [6] |

LiftOn drives minimap2, miniprot, and parasail itself, so they are pinned together in one environment. Input checks, validation, and the summaries are small scripts that read the tools' outputs. Scripts of steps without their own environment run on the Python pinned with Snakemake in the GenoPilot runtime, and each run records its version.

Publications that use this workflow's results should cite the tools above, next to the GenoPilot version that produced them. Every run lists the tools it ran, with their versions and references, in `citation/CITATION.md`; the references are also kept machine-readable in [`citation/references.json`](citation/references.json), which must match the lists here.

## References

1. Chao KH, Heinz JM, Hoh C, Mao A, Shumate A, Pertea M, Salzberg SL. Combining DNA and protein alignments to improve genome annotation with LiftOn. Genome Res 35:311–325 (2025). https://doi.org/10.1101/gr.279620.124
2. The Sequence Ontology. Generic Feature Format Version 3 (GFF3), specification 1.26. https://github.com/The-Sequence-Ontology/Specifications/blob/master/gff3.md
3. Shumate A, Salzberg SL. Liftoff: accurate mapping of gene annotations. Bioinformatics 37:1639–1643 (2021). https://doi.org/10.1093/bioinformatics/btaa1016
4. Li H. Minimap2: pairwise alignment for nucleotide sequences. Bioinformatics 34:3094–3100 (2018). https://doi.org/10.1093/bioinformatics/bty191
5. Li H. Protein-to-genome alignment with miniprot. Bioinformatics 39:btad014 (2023). https://doi.org/10.1093/bioinformatics/btad014
6. Daily J. Parasail: SIMD C library for global, semi-global, and local pairwise sequence alignments. BMC Bioinformatics 17:81 (2016). https://doi.org/10.1186/s12859-016-0930-z
7. Mölder F, Jablonski KP, Letcher B, et al. Sustainable data analysis with Snakemake. F1000Research 10:33 (2025). https://doi.org/10.12688/f1000research.29032.3
8. O'Leary NA, et al. Exploring and retrieving sequence and metadata for species across the tree of life with NCBI Datasets. Sci Data 11:732 (2024). https://doi.org/10.1038/s41597-024-03571-y
9. Pertea G and Pertea M. GFF Utilities: GffRead and GffCompare [version 1; peer review: 3 approved]. F1000Research 2020, 9:304 (https://doi.org/10.12688/f1000research.23297.1)
