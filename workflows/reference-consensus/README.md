# Reference-guided cohort consensus

Builds one consensus genome from the paired Illumina reads of many isolates. Every isolate's reads are called against one backbone assembly. The isolates' alleles, and optionally the backbone's, then vote at each position, and the winning allele by strict majority or plurality forms the cohort consensus.

Status: the initial cohort consensus is implemented. Every isolate gets its alignment, callable mask, normalized variants, and reference-guided FASTA. The votes of the backbone and the callable isolates are counted at every backbone position, and the configured voting method picks the winning allele or leaves the position unresolved. A saved cohort decision reruns only the cohort steps as a new iteration, for example to exclude an isolate (see *Iterations*). GenoPilot shows the results of every isolate and iteration, lists the ties and other unresolved loci with every isolate's vote, and saves and reruns such a decision.

## Inputs

- **Backbone**: one assembly FASTA, either a local file or a genome selected from any registered provider in the catalog. It supplies the coordinates and every base an isolate does not change. Catalog selections snapshot the provider, pinned identifier, and parameters, and reuse only verified genomic FASTA; protein/transcript/CDS files cannot substitute for it. Download genomic FASTA in the catalog before configuring a run; workflow fields do not accept typed identifiers.
- **Read sets**: explicitly selected paired-end Illumina sets from the isolate catalog. Each set holds one library and multiple R1/R2 file groups across lanes or chunks; several sets may share a confirmed library ID. The immutable snapshot records their paths, metadata, and resolved preprocessing. Later catalog edits never change a run.

Archive-renamed Illumina reads are supported using supplied library identity. Original Illumina headers contribute optional sequencing metadata, not proof of library identity. Unknown previous processing must be reviewed before execution. Other platforms/layouts are not supported.

Remote inputs save a pinned provider reference and a `reuse` or `refresh` cache decision. Reuse can snapshot a verified catalog copy from another output root; the resolver rechecks the role-required checksums and protects the files through copying. Missing files download through the same packaged REST implementation used by the catalog. Direct Snakemake execution needs Node on PATH or an absolute `GENOPILOT_NODE_EXECUTABLE`; managed execution supplies it. No Datasets CLI is installed or invoked. Input provenance records the reference, provider facts, Node version, checksums, and `downloaded`; verified reuse remains `imported`, not a computed or cached stage. Saved configurations use schema 2; older configurations require a new run, not migration.


## Parameters

| Parameter | Default | Meaning |
|---|---|---|
| Voting method | strict majority | Strict majority needs more than half of the votes cast; plurality needs the unique highest vote count. |
| Backbone vote | yes | Whether the backbone casts one vote next to the callable isolates. |
| Minimum callable isolates | 0 | Voting isolates a position needs; below it the consensus writes `N`. At most the number of selected isolates. |
| Unresolved single-base positions | N | How an unresolved single-base position (a tie or no majority) is written: `N`, or the IUPAC code of the bases that received votes. |
| Tie resolution | leave unresolved | How a tie is handled: left unresolved, or resolved with the backbone's base or the base of an isolate you trust. See *Ties*. |
| Trusted isolate | — | Only when ties use a trusted isolate's base: one of the selected isolates. |
| Tie resolution scope | only among the tied bases | Only when ties are resolved: whether that base must be one of the tied bases, or always wins. See *Ties*. |
| Ploidy | 1 | Fixed: isolates are called haploid. |
| Minimum read depth | 10 | Reads needed at a position, counted after the quality filters and without duplicates. |
| Minimum mapping quality | 20 | Reads mapped with a lower quality are not counted. |
| Minimum base quality | 20 | Only bases at this Phred score or higher count: 20 requires Q20 or higher, 30 requires Q30 or higher. |
| Minimum allele fraction | 0.8 | Share of usable reads that must agree on one allele; 0.8 means at least 80%. Must be above 0.5 and at most 1. |

### Per-isolate calling

The same calling settings apply to every selected isolate. They determine whether an isolate has enough trustworthy evidence to call an allele at a backbone position, including agreement with the backbone. Ploidy is fixed at 1: each isolate is treated as haploid, with one allele per position rather than a diploid genotype.

Mapping quality measures confidence in a read's alignment location; reads that match several repeats often have low mapping quality. Base quality measures confidence in an individual sequenced base. **Q20** means an estimated 1% chance that the base is wrong (99% accuracy); **Q30** means 0.1% (99.9% accuracy). Minimum base quality 20 counts only bases at Q20 or higher. A sequencing report's **% Q30** instead describes the percentage of bases reaching Q30, not a filtering setting.

With the default minimum depth of 10 and minimum allele fraction of 0.8, after quality filters and excluding marked duplicates:

- 18 A and 2 G reads: call A, because 90% agree.
- 12 A and 8 G reads: ambiguous, because neither allele reaches 80%.
- Only 7 usable reads: uncallable, regardless of their agreement.

Ambiguous and uncallable positions become `N` in the isolate FASTA and cast no isolate vote in the cohort consensus. Higher thresholds generally mean fewer questionable calls but more missing positions.

## Background

This section explains the terms the rest of this page uses. Numbers in brackets, such as [1], refer to the *References* at the end.

### Reads and quality

Every isolate is sequenced with Illumina paired-end sequencing [1]: its DNA is broken into fragments a few hundred bases long, and each fragment is read from both ends. The two reads of a fragment land in two FASTQ files, R1 and R2 [2]. Every letter of a read carries a base quality, a Phred score for the chance that the letter is wrong [3]: 20 means 1 error in 100, and 30 means 1 in 1,000. Reads are trimmed only lightly [4] (see *Tools*).

### Alignment

Short reads cannot be assembled into a complete genome on their own, so each read is aligned, or mapped, to the backbone [5, 6] and stored in a BAM file [7]. The aligner reports a mapping quality: its confidence that the read belongs where it was placed. It is low when a read fits equally well in several places, as in repeats and duplicated genes, and such reads are not counted. **Depth**, or coverage, is the number of usable reads at a position. The best backbone is a telomere-to-telomere (T2T) assembly, complete from end to end and built from long reads [8].

### Haploid isolates

Isolates are called haploid: each has one copy of every position, so a clean isolate shows a single **allele**, one variant form of the position. Mixed reads at a position therefore point to contamination, a mixed culture, or reads of duplicated genes collapsed onto one copy, never to a heterozygous site as in a diploid organism. This is why a position with mixed reads is *ambiguous* rather than a call (see *Callability*).

### Variants

Variant calling lists where an isolate differs from the backbone, in a VCF file [9]:

- **single-base change (SNV)**: one base exchanged for another, for example backbone `C`, isolate `A`;
- **indel**: bases inserted or deleted;
- **multiallelic site**: more than two alleles at one position across the cohort, for example backbone `C`, one isolate `A`, another `T`.

Two related terms are often mixed up:

- An **SNV** (single-nucleotide variant) is a single-base change in one genome against a reference. It says nothing about other genomes.
- A **SNP** (single-nucleotide polymorphism) is a position that varies within a population: some members carry one base, others another.

One isolate's difference from the backbone is therefore an SNV. Many tools, bcftools among them, still count it as a "SNP", so GenoPilot shows it as a *single-base change*. A position where the isolates of a cohort carry different bases is a polymorphism within the cohort; the support table flags it `snp` (see *Flags*). An indel is a variant of one genome or a polymorphism alike; the word does not distinguish them.

Every variant is kept in the VCF with a filter result in its `FILTER` column. `PASS` means it passed every filter; otherwise the column names the filter it failed:

| FILTER | Meaning |
|---|---|
| `PASS` | enough reads, and the variant's allele reaches the minimum allele fraction |
| `LowDepth` | fewer reads than the minimum read depth |
| `LowAlleleFraction` | the allele does not reach the minimum allele fraction |

Only `PASS` variants enter the isolate FASTA, vote in the cohort, and are counted on the result page. Failed variants stay in the VCF as evidence. The filters use the same thresholds as the callable mask, so a `PASS` variant always lies on callable bases.

The same deletion in a repeat, such as one `A` removed from `AAAA`, can be written at several positions. **Normalization** writes every variant in one canonical form: shifted as far left as possible, with one record per alternative allele [10]. The same event then looks the same in every isolate and can be counted.

## Steps

The run display groups the scientific steps below into stages; **Build individual genomes** covers the per-isolate work. Before processing isolates:

1. **Prepare backbone genome**: copy the local FASTA or resolve the saved provider reference through the Datasets REST API [19], and record its checksum.
2. **Check genome and read files**: check the backbone FASTA's structure and that every read file can be read.
3. **Index backbone**: build the bwa and samtools indexes.

Then, for every read pair of every isolate:

4. **Validate read pair**: check every FASTQ record, quality length, mate name and count, derive optional sequencing metadata, generate the read group, and checksum both files.
5. **Trim**: fastp with the read set's resolved Illumina settings, or explicitly skip provider-trimmed groups and link their inputs unchanged.
6. **Align**: bwa mem with the pair's read group, then samtools fixmate and sort.

And for every isolate:

7. **Mark duplicates**: merge the isolate's read pairs and mark duplicates per library.
8. **Alignment metrics**: samtools stats, flagstat, and per-contig coverage.
9. **Call all sites**: bcftools mpileup and call, haploid, at every covered position.
10. **Classify callability**: decide for every backbone base whether it is callable, ambiguous, or uncallable.
11. **Filter and normalize variants**: mark every variant `PASS` or with a named filter, split multiallelic records, and left-align them.
12. **Build isolate consensus**: apply the `PASS` variants to the backbone and mask every base that is not callable with `N`.
13. **Summarize isolate**: metrics, provenance, and the promotion candidate.

Once every isolate is processed:

14. **Count isolate votes**: count the backbone's and the callable isolates' votes at every backbone position (see *Cohort support*).
15. **Build cohort genome**: pick the winning allele at every position with the voting method, and record every selected and unresolved site (see *Cohort consensus*).

Finally, **Save reproducibility records** writes the run's artifact index and provenance record, and **Prepare citation files** provides: the tools that ran with their versions and references, a draft methods paragraph, and BibTeX and RIS.

Isolates are processed independently and in parallel. A failing isolate is reported as a failed job while the others finish. The cohort steps then do not run, so an isolate never drops out of the vote unnoticed; leaving it out is a separate, reviewed decision.

The other isolates still finish, although the cohort steps wait, because:

- every failure shows up in one pass, instead of one per attempt, which matters when a run takes hours;
- finished isolates are kept, and the next attempt in the same run directory redoes only what is missing: the fixed isolate and the cohort steps;
- each isolate's results, such as its FASTA, variants, and callable mask, are valid on their own, also without a cohort consensus;
- an isolate that cannot be fixed can be excluded later with a reason, in the same run, without processing the others again.

## Read groups

A read group labels where reads came from: the sequencing run, lane, library, and sample. Every read in a BAM file carries its read group, so reads from different read pairs remain distinguishable after they are merged into one isolate alignment.

Every file group gets a generated unique read-group ID from the isolate ID, stable read-set ID, and group position. Library identity is supplied and confirmed by the researcher, never inferred from a filename or substituted with the isolate ID. An original Illumina read name looks like this:

```text
@A00123:45:HXYZ7DSX2:2:1101:1000:2000 1:N:0:ACGTACGT+TGCATGCA
```

Its fields are instrument (`A00123`), run (`45`), flowcell (`HXYZ7DSX2`), lane (`2`), tile and position, and, after the space, the barcode (`ACGTACGT+TGCATGCA`). The R1 file name follows the pattern `<sample>_S<n>[_L<lane>]_R1_<chunk>.fastq.gz`, for example `NID42_S7_L002_R1_001.fastq.gz`.

| Field | Meaning | Derived from | Example |
|---|---|---|---|
| `ID` | Unique key of the read group | generated from snapshot identities | `isolate-a.reads-a.1` |
| `PU` | Optional platform unit | header flowcell, single lane, consistent barcode | `HXYZ7DSX2.2.ACGTACGT+TGCATGCA` |
| `SM` | Sample | isolate ID | the isolate ID |
| `LB` | Library | user-confirmed library ID | `library-a` |
| `PL` | Platform | selected platform | `ILLUMINA` |

A lane-merged group has no single lane in `PU`. A barcode is used only when all header index comments agree; sequencing errors can make it unknown. Archive-renamed reads have no fabricated flowcell, lane, barcode, or platform unit. The report records whether metadata came from headers, explicit input, or generated identity.

A group fails on malformed FASTQ records, invalid qualities, mate-name/count disagreements, mixed original/archive formats, or inconsistent instrument/run/flowcell evidence. These checks also run for provider-trimmed groups. Empty records, which some trimmers leave behind, pass only in groups that fastp processes, because it drops them; a provider-trimmed group holding one fails. Libraries shared across read sets retain the same `LB`, so duplicate marking works across resequencing.

## Duplicates

PCR duplicates arise when one library preparation is amplified, so the same library sequenced in several runs can contain duplicates across those runs. Reads of different libraries are never duplicates of each other, even at identical coordinates.

Duplicates are therefore marked per library, using the read groups' `LB`. Each library's read pairs are merged and marked on their own, and the marked libraries are then merged into the isolate's alignment. samtools markdup alone would compare read groups, which are one per read pair, instead of libraries.

Duplicates are marked, never removed, and the variant caller ignores them [11]. Removing them has little effect on the accuracy of the calls [12], and marking keeps the evidence in the alignment.

## Callability

Every backbone base of an isolate gets one of three states, from the calls of bcftools [11, 13]. Depth is the number of reads at the position after the mapping-quality, base-quality, and duplicate filters.

| State | Meaning |
|---|---|
| callable | depth reaches the minimum read depth, and one allele reaches the minimum allele fraction |
| ambiguous | enough reads, but no allele reaches the fraction; in a haploid isolate this points to contamination, a mixed culture, or collapsed paralogs |
| uncallable | too few usable reads, including positions without any coverage and repeats where reads map with low quality |

Indels refine the bases they span. A callable deletion makes the backbone bases it removes callable, because the reads carry the deletion. An indel whose allele has more than `1 - fraction` but less than the fraction of the reads makes its span ambiguous. A smaller indel allele is treated as noise.

## Isolate FASTA

The isolate FASTA is the backbone with the isolate's `PASS` variants applied and every ambiguous or uncallable base replaced by `N`. It contains only `A`, `C`, `G`, `T`, and `N`, and keeps the backbone's sequence names and order. Lowercase soft-masking in the backbone is dropped, because it is annotation rather than sequence. A chain file maps backbone coordinates onto the FASTA's, and the callable mask says why a base is `N`.

The FASTA is checked before anything depends on it: samtools must index it, its sequences must match the backbone's in name and order, and it must contain no other characters.

## The backbone's role

Short reads cannot be assembled into a complete genome on their own, so every isolate is read against the backbone. The backbone supplies the coordinates, so a position such as `chr1:1100` means the same base in every isolate, and it supplies the genome's structure: its chromosomes, their order, and its repeats. A complete telomere-to-telomere (T2T) assembly, built from long reads, is the best available choice [8].

This has known limits, which apply to every result of this workflow:

- **Reference bias**: regions where an isolate differs strongly from the backbone map poorly and become uncallable, so the consensus leans towards the backbone there [14].
- **Structural variation is not seen**: sequence the isolates have but the backbone lacks, such as extra genes or large insertions, and rearrangements do not appear. The consensus has the backbone's architecture with the cohort's alleles. Pangenome graphs are designed to represent such variation [15].
- **Backbone-only regions**: where no isolate is callable, as in repeats, the backbone's vote is the only evidence, or there is none when the backbone does not vote.
- **The backbone is one strain**: its vote counts like one more isolate. When the backbone's strain is also among the isolates, that strain votes twice.

## Cohort support

Before a winner is chosen, the evidence is counted like ballots at every backbone position:

- the backbone casts one vote when the backbone vote is on, but not where its own base is not `A`, `C`, `G`, or `T`, such as `N` in an assembly gap;
- every isolate that is callable at the position casts one vote: for its variant allele when it has a `PASS` variant there, and for the backbone allele otherwise;
- an ambiguous or uncallable isolate casts no vote, so missing evidence never counts as agreement with the backbone;
- read depth never adds votes: an isolate with 200 reads counts the same as one with 20.

The votes come from each isolate's normalized variants and callable mask, not from its FASTA. In the FASTA, indels shift the positions, so the same position number means different bases in different isolates, and `N` no longer says whether the reads disagreed or were missing.

### Overlapping variants

A variant covers one or more backbone bases: a SNP covers one base, a deletion covers the bases it removes plus the base before them, and an insertion covers the base it follows. Two variants overlap when they cover a common base. Within one haploid isolate this should not happen, but variants of different isolates often do. For example, around `chr1:2200`:

```text
position  2200 2201 2202 2203 2204
backbone    A    T    C    C    T
isolate 1   A    -    -    -    -     deletion of TCCT
isolate 2   A    T    C    C    T     no variant
isolate 3   A    T    G    C    T     single-base change C to G at 2202
```

Counted base by base, isolate 1 has no base at 2202 at all, so it could neither vote for `C` nor for `G`, although its reads clearly show the deletion. Overlapping variants of different isolates therefore form one **locus**, and every voter chooses one complete version of it:

| Allele of 2200–2204 | Voters | Votes |
|---|---|---|
| `ATCCT` | backbone, isolate 2 | 2 |
| `A` | isolate 1 | 1 |
| `ATGCT` | isolate 3 | 1 |

Every voter casts at most one vote at a locus, and it votes only when every base of the locus is callable for it. Such a locus is flagged, so it can be reviewed. Most loci are a single base and are unaffected. This is how the evidence is written down, not a choice between scientific methods, so it is not a parameter.

### Flags

| Flag | Meaning |
|---|---|
| `snp` | a single base where the voters differ, a polymorphism within the cohort; no isolate's variant there is an indel |
| `indel` | at least one isolate's variant or allele is longer or shorter than the backbone allele |
| `multiallelic` | more than two alleles, the backbone's included, for example backbone `C`, one isolate `A`, another `T` |
| `overlapping` | variants of different isolates with different spans were merged into this locus |
| `competing_indel` | an indel competes with at least one other non-backbone allele |
| `unsupported` | an isolate's variants could not be applied, for example its own variants overlap or its allele is not written in `A`, `C`, `G`, and `T`; it casts no vote. A base change and an indel at the same position, which the caller reports as two variants, are combined and supported |
| `backbone_not_acgt` | the backbone's allele has another base than `A`, `C`, `G`, or `T`; the backbone casts no vote |

## Cohort consensus

The consensus counts the ballots of the support table. At every locus, and in every run of bases outside the loci, it decides in this order:

1. **No votes**: nobody voted, because the backbone does not vote and no isolate is callable. The position is unresolved.
2. **Too few callable isolates**: fewer isolates voted than the minimum of callable isolates. The position is unresolved, also when the backbone voted.
3. **The voting method**: with strict majority, an allele wins with more than half of the votes cast; with plurality, the allele with the unique highest count wins. Otherwise the position is unresolved, as a tie when several alleles share the highest count, and as no majority otherwise. A tie can be settled instead; see *Ties*.

| Votes | Strict majority | Plurality |
|---|---|---|
| `A=6, C=4` | `A` | `A` |
| `A=5, C=5` | unresolved (tie) | unresolved (tie) |
| `A=4, C=3, G=3` | unresolved (no majority) | `A` |
| `A=4, C=4, G=2` | unresolved (tie) | unresolved (tie) |

A winning allele replaces the locus's whole backbone span. When a deletion wins, the consensus becomes shorter, and when an insertion wins, longer, so a position in the consensus can differ from the same position in the backbone. The consensus sites table lists both coordinates.

An unresolved position never becomes a concrete base:

- **An unresolved single-base position**, where every allele that received a vote is one base, is written as `N`, or as the IUPAC ambiguity code of those bases [16] when *Unresolved single-base positions* is set so. Each isolate's own call there is clear; it is the isolates that disagree. For example, `A=5, G=5` becomes `R` (`A` or `G`), and `A=4, C=3, G=3` becomes `V` (`A`, `C`, or `G`). Some tools and submission checks do not accept every IUPAC code, so `N` is the default.
- **An unresolved indel** is always written as `N` for every backbone base of the locus, because no IUPAC code can say "`ATCCT` or `A`". The consensus therefore keeps the backbone's length there. For example, in the locus of *Overlapping variants* (backbone `ATCCT` at `chr1:2200–2204`), when the backbone does not vote, the three isolates vote `A`, `ATCCT`, and `ATGCT` once each, and the consensus holds `NNNNN` there.
- **Positions without enough votes** are written as `N` for every base.

A base where only the backbone voted keeps the backbone base when the minimum of callable isolates is 0. Such bases, for example in repeats no isolate can be called in, are counted as *backbone only* in the summary. With a minimum of 1 or more, they become `N` instead. A backbone base that is not `A`, `C`, `G`, or `T`, such as `N` in an assembly gap, stays `N`. Lowercase soft-masking is dropped, as in the isolate FASTA.

### Ties

A tie means two or more alleles got the same, highest number of votes, for example 5 voters say `A` and 5 say `G`. By default the position stays unresolved and is written as `N` (or an IUPAC code, see above). You can instead resolve ties with one of these bases:

- **The backbone's base**, also when the backbone does not vote.
- **The base of an isolate you trust**: the base it voted for, for example a well-characterized lab strain in the cohort. It must be one of the voting isolates.

*Tie resolution scope* says when that base is used:

- **Only among the tied bases**: the base wins only if it is one of the tied bases. Otherwise the tie stays.
- **Always**: the base wins, even when it is not one of the tied bases, so with fewer votes or none at all.

| Votes | Base used for ties | Only among the tied bases | Always |
|---|---|---|---|
| `A=5, G=5` | `A` | `A` (tie resolved) | `A` (tie resolved) |
| `A=4, G=4, C=2` | `C` | unresolved (tie) | `C` (tie overridden) |
| `A=4, G=4` | none: the trusted isolate is uncallable here, or the backbone has `N` | unresolved (tie) | unresolved (tie) |

Only ties are settled. Positions with no votes, too few callable isolates, or no majority stay unresolved; plurality and a minimum of 0 callable isolates address those. A settled tie is selected even when its allele has half of the votes or fewer, also with strict majority.

A settled tie is written like any other base. Later steps, such as the annotation transfer, cannot tell it apart and do not warn about it. The consensus sites table keeps its votes and its reason, `tie_resolved` or `tie_overridden`, and the result page counts both.

The result is a cohort consensus: the backbone's structure with the cohort's most supported alleles. It can combine alleles that no single isolate carries together. It is not the genome of one individual and not an assembly.

## Iterations

After a run, the researcher may decide that an isolate should not vote, for example because its coverage turned out too low, or that another voting method fits better. Such a change touches only the cohort steps, so it is made in the same run directory as a new iteration instead of a new run, and no isolate is aligned or called again. The first cohort, in `results/cohort/initial/`, is iteration 1 and stays unchanged, as does every later iteration.

A decision is saved as `decisions/iteration-<n>.yaml`, numbered from 2, and names:

- the isolates that vote and the isolates excluded from voting, which together are the run's selected isolates; at least one isolate votes;
- the cohort settings: the voting method, the backbone vote, the minimum of callable isolates (at most the number of voting isolates), the representation of unresolved single-base positions, and how ties are settled (a trusted isolate must vote);
- the reason for the decision and when it was made.

Excluding an isolate applies to the whole genome, never to single positions. Wild-type status and lineage can inform the decision but never make it. A change to the calling thresholds, the backbone, or the reads still needs a new run, because every isolate's results depend on them.

The iteration runs by asking Snakemake for its provenance record, `provenance/cohort/iteration-<n>.json`. It aggregates the support of the voting isolates only, generates the consensus with the decision's settings, and records the result, all in `results/cohort/iteration-<n>/`, with the same files as the first cohort. GenoPilot dry-runs it first and runs it only when it plans nothing but `aggregate_support`, `generate_consensus`, and `record_iteration_provenance`; dry-run it the same way when running Snakemake directly. If it plans more, the per-isolate results are out of date, for example after an update of the workflow, and the change needs a new run.

**An isolate that failed**, for example because its reads are unusable, stops the first cohort, so the run cannot complete. When the failure cannot be fixed, a decision that excludes it creates the first cohort as iteration 2, from the other isolates' existing results. The failed isolate's logs and partial results stay in place, and the iteration's provenance records it as excluded and `incomplete`, and that the first cohort was never aggregated.

## Annotating the consensus

The consensus is not annotated: this workflow transfers no annotation and keeps only the FASTAs and chains. To annotate it, run the [annotation transfer](../annotation-transfer/README.md) next, as a new run, with:

- **target**: the active iteration's `consensus.fasta`, in `results/cohort/initial/` or `results/cohort/iteration-<n>/`, as a local file;
- **reference**: the backbone and a GFF3 annotation of it, either the same catalog genome with its matching annotation available from the provider, or the local backbone FASTA with a matching GFF3.

The consensus keeps the backbone's sequence names, but every winning insertion or deletion shifts the coordinates after it, so the backbone's GFF3 cannot be reused directly and has to be lifted.

Unresolved positions carry over. Settled ties do not: they are ordinary bases for the transfer. Every base the consensus writes as `N` or as an IUPAC code is an unresolved base for the transfer: it warns about them before LiftOn runs, and every gene whose coding sequence contains one is listed for review, because a codon with such a base cannot be translated and looks changed without any real change. Resolving loci first, for example through an iteration that excludes a poorly covered isolate, or with deeper sequencing, gives a cleaner rating. A later iteration writes a new consensus, so an annotation transferred onto an earlier one describes that earlier sequence.

## Outputs

Paths are inside the run directory. Positions in the support tables are 1-based and inclusive, like in a VCF.

| Path | Content |
|---|---|
| `resolved/backbone.fasta` | the resolved backbone and its indexes |
| `results/input-validation.json` | backbone and read-file validation |
| `results/isolates/<isolate>/pairs/<n>/read-validation.json` | read group, sequencing run fields, and checksums of read pair `n` |
| `results/isolates/<isolate>/pairs/<n>/fastp.json`, `fastp.html` | read QC and trimming report |
| `results/isolates/<isolate>/alignment.bam` | merged, duplicate-marked alignment and index |
| `results/isolates/<isolate>/markdup.json` | duplicates per library |
| `results/isolates/<isolate>/samtools-stats.txt`, `flagstat.json`, `coverage.tsv` | alignment metrics |
| `results/isolates/<isolate>/all-sites.bcf` | calls at every covered position, the evidence behind the mask |
| `results/isolates/<isolate>/callable-mask.bed` | the state of every backbone base |
| `results/isolates/<isolate>/consensus-mask.bed` | the ambiguous and uncallable intervals only |
| `results/isolates/<isolate>/callability.json` | bases per state, per contig and in total |
| `results/isolates/<isolate>/variants.vcf.gz` | normalized variants, each `PASS`, `LowDepth`, or `LowAlleleFraction` |
| `results/isolates/<isolate>/consensus.fasta` | the isolate FASTA, its index, and `consensus.chain` |
| `results/isolates/<isolate>/metrics.json` | the isolate's metrics |
| `results/isolates/<isolate>/provenance.json` | the isolate's read pairs, parameters, tool versions, and checksums |
| `results/isolates/<isolate>/promotion-candidate.json` | what is needed to copy the isolate FASTA into the isolate catalog |
| `results/cohort/initial/support-sites.tsv.gz` | one row per variant locus: the backbone allele and its vote, the alleles and their votes, flags, and every isolate's allele or state; indexed with tabix |
| `results/cohort/initial/support-intervals.tsv.gz` | every backbone base in runs with the same voters: the backbone vote, the number of callable, ambiguous, and uncallable isolates, and every isolate's state as one letter (`c` callable, `a` ambiguous, `u` uncallable) in the order of the `## isolates:` header line, so `cau` means the first isolate is callable, the second ambiguous, and the third uncallable; inside a locus, the sites table is authoritative; indexed with tabix |
| `results/cohort/initial/support-summary.json` | voters, the backbone vote, input checksums, bases by number of votes, loci per flag, the allele frequency spectrum, and per-isolate counts |
| `results/cohort/initial/consensus.fasta` | the cohort consensus, with the backbone's sequence names and order, and its index |
| `results/cohort/initial/consensus-sites.tsv.gz` | one row per locus of the support table with its decision (`selected` or `unresolved`), reason (`tie`, `no_majority`, `no_votes`, `few_callable` when unresolved; `tie_resolved` or `tie_overridden` for a settled tie), selected allele, the sequence written, its span in the backbone and in the consensus, votes, and flags; and one row per run of unresolved bases outside the loci (`kind` `region`), which are `N` throughout; indexed with tabix |
| `results/cohort/initial/consensus-summary.json` | the voting method, the minimum, the representation of unresolved single-base positions, the tie settings, voters, checksums of the inputs and the FASTA, sequence lengths, loci by decision and reason (also per support flag and by total votes), and bases written from the backbone alone, as IUPAC codes, and as `N` per reason |
| `decisions/iteration-<n>.yaml` | a saved cohort decision (see *Iterations*) |
| `results/cohort/iteration-<n>/` | the support tables, consensus, and summaries of iteration `n`, with the same files as `results/cohort/initial/` |
| `provenance/cohort/iteration-<n>.json` | the GenoPilot that saved the configuration, the decision's checksum, the voting isolates with the checksums of what they voted with, every excluded isolate as `completed` or `incomplete`, whether the first cohort was aggregated, the iteration's checksummed outputs, and its commands |
| `artifacts.yaml` | every artifact of the run with its checksum and origin |
| `provenance/run.json` | the GenoPilot version and build that saved the configuration, configuration, inputs, tool versions, and commands of the whole run; with `artifacts.yaml`, the record of the first cohort |
| `citation/` | how to cite the run: `CITATION.md` with the GenoPilot version, the tools that ran with their versions and references, a draft methods paragraph built from the configuration of the first cohort, and the references as BibTeX and RIS, also as `references.bib` and `references.ris` |
| `logs/` | the log and benchmark of every step |

Existing alignments, indexed variants, and masks can be inspected against the backbone in a read-only local browser view. A cohort consensus is inspected as its own reference, never with evidence in backbone coordinates. No visualization-only outputs or conversions are created; the [results guide](results.md) explains opening and interpreting these views.

Trimmed reads and per-pair alignments are temporary: the isolate's alignment keeps every read, and the fastp reports record what trimming did.

## Disk space

Before a run, the start page estimates its disk need from the size of each isolate's read files and of the backbone FASTA, with the factors in [`manifest.yaml`](manifest.yaml). They were measured on 9 isolates of a haploid genome of about 30 Mb, with 1.4–2.5 GB of gzipped reads each:

| Part | Kept |
|---|---|
| Duplicate-marked alignment | 0.47–0.62 × the isolate's read bytes; the estimate uses 0.62 |
| All-sites calls, isolate FASTA, and reports | about 9 × the backbone's bytes, per isolate |
| Resolved backbone with its index, and one cohort | about 3.6 × the backbone's bytes, per run |

While an isolate is aligned, its trimmed reads and per-pair alignments also need about 1.6 × its read bytes, for as many isolates as the effective CPUs align at once (8 CPUs each). The factors are per byte, so they carry over to other genomes and coverages; the estimate is a rough guide and may be up to a quarter too high. A remote backbone counts once it is in the download cache; before its first download, the estimate says it leaves it out. Once a run has completed on the same machine, its measured size, duration, and peak memory replace these factors, scaled by the size of the new run.

## Tools

Every scientific step runs in one pinned environment; Snakemake schedules the steps. The versions are pinned only in the files linked below and recorded in every run's provenance.

| Tool | Role | Pinned in | Reference |
|---|---|---|---|
| Snakemake | scheduling, per-step environments, reruns | GenoPilot runtime ([`pixi.toml`](../../runtime/pixi.toml)) | [17] |

| fastp | read QC and light adapter trimming | [`short-read-calling`](envs/short-read-calling/environment.yaml) | [4] |
| bwa mem | read alignment | [`short-read-calling`](envs/short-read-calling/environment.yaml) | [5, 6] |
| samtools | sorting, duplicate marking, alignment statistics, FASTA indexes | [`short-read-calling`](envs/short-read-calling/environment.yaml) | [7, 11] |
| bcftools | pileup, haploid calling, normalization, isolate FASTA | [`short-read-calling`](envs/short-read-calling/environment.yaml) | [11, 13] |
| htslib (bgzip, tabix) | compressed, indexed support and consensus tables | [`short-read-calling`](envs/short-read-calling/environment.yaml) | [11, 18] |

Callability, cohort support, and consensus generation are small scripts that read these tools' outputs. Scripts of steps without their own environment run on the Python pinned with Snakemake in the GenoPilot runtime, and each run records its version.

Publications that use this workflow's results should cite the tools above, next to the GenoPilot version that produced them. Every run lists the tools it ran, with their versions and references, in `citation/CITATION.md`; the references are also kept machine-readable in [`citation/references.json`](citation/references.json), which must match the lists here.

Every option that changes a result is set explicitly rather than left to a tool default:

- **fastp**: adapters detected for paired-end reads; quality filtering off, because the aligner soft-clips and the caller weighs base qualities; reads shorter than 30 bp dropped. Poly-G trimming is Auto / On / Off per read set, with a fixed minimum of 10 bases when enabled. Chemistry records four-colour SBS, two-colour SBS, one-channel SBS, or unknown. Auto enables poly-G trimming for two-colour and disables it for four-colour. One-channel has no validated Auto default; it and unknown chemistry require an explicit On/Off choice if trimming will run. Off explicitly disables fastp's own poly-G auto-detection. These are Illumina-specific defaults [4], not general recommendations for other technologies. Read-quality filtering is separate from the caller's base-quality threshold.
- **bwa mem**: a fixed batch size, so alignments do not depend on the number of threads.
- **bcftools mpileup**: maximum depth 10000; unmapped, secondary, QC-failed, and duplicate reads skipped; indel candidates need at least 2 reads and a 5% share. Base-alignment quality stays at the pinned default, which the recorded command and version document.
- **bgzip and tabix** (HTSlib): compress and index the support and consensus tables.

Provider-trimmed file groups skip fastp; their input files are linked unchanged for alignment. Their JSON/HTML reports explicitly state that trimming was skipped and contain no invented fastp measurements. Unknown processing state requires review. Untrimmed input is preferred because aggressive provider trimming can discard usable evidence. Snapshots and provenance record the source state, resolved settings and source, and whether preprocessing was generated or skipped on imported inputs. Changing trimming cannot resolve intrinsically non-unique mapping in repeats; fewer Ns alone does not establish better defaults.

## References

1. Bentley DR, et al. Accurate whole human genome sequencing using reversible terminator chemistry. Nature 456:53–59 (2008). https://doi.org/10.1038/nature07517
2. Cock PJA, Fields CJ, Goto N, Heuer ML, Rice PM. The Sanger FASTQ file format for sequences with quality scores, and the Solexa/Illumina FASTQ variants. Nucleic Acids Res 38:1767–1771 (2010). https://doi.org/10.1093/nar/gkp1137
3. Ewing B, Green P. Base-calling of automated sequencer traces using Phred. II. Error probabilities. Genome Res 8:186–194 (1998). https://doi.org/10.1101/gr.8.3.186
4. Chen S, Zhou Y, Chen Y, Gu J. fastp: an ultra-fast all-in-one FASTQ preprocessor. Bioinformatics 34:i884–i890 (2018). https://doi.org/10.1093/bioinformatics/bty560
5. Li H, Durbin R. Fast and accurate short read alignment with Burrows–Wheeler transform. Bioinformatics 25:1754–1760 (2009). https://doi.org/10.1093/bioinformatics/btp324
6. Li H. Aligning sequence reads, clone sequences and assembly contigs with BWA-MEM. https://arxiv.org/abs/1303.3997 (2013).
7. Li H, et al. The Sequence Alignment/Map format and SAMtools. Bioinformatics 25:2078–2079 (2009). https://doi.org/10.1093/bioinformatics/btp352
8. Nurk S, et al. The complete sequence of a human genome. Science 376:44–53 (2022). https://doi.org/10.1126/science.abj6987
9. Danecek P, et al. The variant call format and VCFtools. Bioinformatics 27:2156–2158 (2011). https://doi.org/10.1093/bioinformatics/btr330
10. Tan A, Abecasis GR, Kang HM. Unified representation of genetic variants. Bioinformatics 31:2202–2204 (2015). https://doi.org/10.1093/bioinformatics/btv112
11. Danecek P, et al. Twelve years of SAMtools and BCFtools. GigaScience 10:giab008 (2021). https://doi.org/10.1093/gigascience/giab008
12. Ebbert MTW, et al. Evaluating the necessity of PCR duplicate removal from next-generation sequencing data and a comparison of approaches. BMC Bioinformatics 17(Suppl 7):239 (2016). https://doi.org/10.1186/s12859-016-1097-3
13. Li H. A statistical framework for SNP calling, mutation discovery, association mapping and population genetical parameter estimation from sequencing data. Bioinformatics 27:2987–2993 (2011). https://doi.org/10.1093/bioinformatics/btr509
14. Günther T, Nettelblad C. The presence and impact of reference bias on population genomic studies of prehistoric human populations. PLoS Genet 15:e1008302 (2019). https://doi.org/10.1371/journal.pgen.1008302
15. Eizenga JM, et al. Pangenome graphs. Annu Rev Genomics Hum Genet 21:139–162 (2020). https://doi.org/10.1146/annurev-genom-120219-080406
16. Cornish-Bowden A. Nomenclature for incompletely specified bases in nucleic acid sequences: recommendations 1984. Nucleic Acids Res 13:3021–3030 (1985). https://doi.org/10.1093/nar/13.9.3021
17. Mölder F, Jablonski KP, Letcher B, et al. Sustainable data analysis with Snakemake. F1000Research 10:33 (2025). https://doi.org/10.12688/f1000research.29032.3
18. Li H. Tabix: fast retrieval of sequence features from generic TAB-delimited files. Bioinformatics 27:718–719 (2011). https://doi.org/10.1093/bioinformatics/btq671
19. O'Leary NA, et al. Exploring and retrieving sequence and metadata for species across the tree of life with NCBI Datasets. Sci Data 11:732 (2024). https://doi.org/10.1038/s41597-024-03571-y
