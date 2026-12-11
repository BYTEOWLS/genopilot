# Deferred and optional work

Unscheduled, deferred, and optional work. Scheduled outcomes live in the [release plans](releases/README.md); implementation steps live with their [concepts](concepts/README.md). Move an item into its owning plan when it is selected.

## Browser view follow-up

The current document and genome views are sufficient for the next release. Collect researcher requirements before resuming browser work. Remaining features, visual verification, and restoration of parked browser tests are deferred in the [follow-up checklist](concepts/browser-view-follow-up/concept.md). Release bundling stays in the active packaging tasks.

## Reruns of existing runs

A rerun action on existing runs, a link from a new run to the run it came from, reusing a source run's unchanged artifacts, forced recomputes of selected isolates, and a comparison view are designed in the [reruns concept](concepts/reruns/concept.md). Its implemented basics are recorded in consensus Tasks 5.1 and 5.3; the rest waits for a concrete use case. Comparing annotation-transfer runs is scheduled in [release 0.0.4](releases/0.0.4/done_05_transfer_run_comparison.md).

## Cohort decision preview

Consensus [Task 5.3](concepts/completed/consensus/5c-review-and-rerun.md) saves and runs a cohort decision without previewing it. A preview would show, before saving, how many unresolved loci and `N` bases a proposed decision creates or resolves, computed from the support tables of an aggregated cohort whose voters include every proposed voter.

- It needs the voting rule of `generate_consensus.py` a second time in TypeScript; share its test cases with the Python tests so the two cannot drift.
- It cannot be exact at a locus where a removed voter's own variant joined overlapping records of others: without that voter, the locus may split. Count such loci as "computed by the rerun" instead of guessing.
- Turning the backbone vote on cannot be previewed from a table built without it outside the loci, where the backbone bases are not recorded.
- The intervals table grows with the cohort, so the preview streams it on request rather than on every change.

## Performance review

Performance is a non-functional requirement: a run should finish in a time and within a disk and memory budget a researcher can plan for, also on machines much slower than a developer's. The initial release needs no deep performance review; obvious problems are fixed when they show up, as in cohort aggregation (consensus Task 4.2), and expectations are set by the [systems check](concepts/completed/systems-check/concept.md).

A later review should start from measurements, the job benchmarks every run already writes, on real cohorts and slower machines, and consider:

- **Disk**: about 1.1 GB is kept per isolate of a 30 Mb genome, mostly the alignment and the all-sites calls. Options are CRAM instead of BAM, which is typically much smaller but needs the backbone to read, and keeping the all-sites calls only as long as a later step needs them. Both change what a run preserves as evidence and need a provenance decision.
- **Cohort support tables**: the sites table has one column per isolate and the intervals table one letter per isolate and row, so their size grows faster than the cohort. Measure them on a large real cohort before changing the format again.
- **Single-threaded steps**: aggregation, callability classification, and the other Python scripts use one core. Per-contig parallelism is possible where a step's output can be concatenated, and `bgzip` accepts threads.
- **Scheduling**: Snakemake group jobs or resource declarations (memory, disk) could keep many small jobs from overloading a small machine.

## Annotation formats other than GFF3

Annotation-transfer reads GFF3 only. When a researcher needs GTF, GenBank, or another format, convert it to GFF3 at the input ([concept](concepts/annotation-formats/concept.md#when-a-format-is-needed)).

## Annotation sequence follow-up

Follow-ups to [annotation sequence comparison](concepts/completed/annotation-sequence-comparison/concept.md):

- Mitochondrial/alternative genetic codes and exceptional translations, with explicit per-sequence code provenance.
- Missing-locus investigation using existing alignments, neighboring genes, additional DNA/protein-to-genome searches, and optional read evidence. Same-coordinate inspection is not a substitute.
- Imported reference protein FASTA when extraction from the reference annotation is insufficient.
- Cohort-scale time, memory, and disk calibration for many isoforms/copies; current conservative disk factors and single-pair measurements are not a whole-stage benchmark.

## Comparing LiftOn GFF3 files

LiftOn outputs for two assemblies of the same genome, such as an initial assembly and a later consensus, are retained but do not require semantic comparison in the first implementation. Per-gene sequence and rating comparison between runs, including mapping changes, is scheduled in [release 0.0.4](releases/0.0.4/06_transfer_gene_comparison.md); coordinate shifts, exon or transcript structure changes, and duplicated, split, or merged candidates below stay deferred. A later comparison should match features by stable transformed IDs rather than line-by-line text comparison.

Potential classifications include:

- unchanged;
- coordinate shift only;
- exon or transcript structure changed;
- CDS sequence changed;
- protein sequence changed;
- premature stop introduced or repaired;
- newly mapped or no longer mapped;
- duplicated, split, or merged candidate.

A possible report contains:

```text
feature_id
mapped_initial
mapped_consensus
coordinate_change
exon_structure_change
cds_sequence_change
protein_sequence_change
initial_protein_status
consensus_protein_status
review_status
```

## Saved annotations in the isolate catalog

Builds on the [saved isolate sequences](concepts/saved-isolate-sequences/concept.md).

- **Saved sequence as a target.** Annotation transfer gains a third target source next to a local FASTA and an NCBI accession: a sequence saved in the isolate catalog. The run records the sequence's ID and checksum and resolves it like any other imported input, so it stays runnable without the TUI.
- **Saving the GFF3.** From an annotation-transfer result whose target was a saved sequence, the transferred GFF3 can be saved back to the catalog. It belongs to that exact sequence, because its coordinates are only valid on that FASTA, so it is stored under the sequence rather than beside it:

  ```text
  isolates/sequences/<sequence-id>/annotations/<annotation-id>/annotation.gff3
  ```

  with a record under the sequence's entry in `isolates.yaml`: its origin (`generated`), the producing run and workflow, the reference it was transferred from, its checksum, and the checksum of the sequence it annotates. Saving refuses a GFF3 whose run targeted another sequence or another checksum.
- **One sequence, several annotations.** A sequence can hold annotations transferred from different references or with different settings, each named like a saved sequence.
- **Removal.** Removing a sequence removes its annotations, after confirming both.
- **Final IDs.** Take this up after the [GFF3 find-and-replace](concepts/completed/annotation-id-rewriting/concept.md), so a researcher can save an annotation with rewritten IDs rather than raw LiftOn IDs.

## VEuPathDB record-type selection

Keep `organism` with `GenomeDataTypes` for genome discovery now. Later, offer a provider-declared record-type list after site selection, using the same chooser pattern. Each supported type needs its own search, result fields, downloadable artifacts, and catalog identity; chromosome/contig or gene records must not masquerade as whole-genome inputs. Verify supported API descriptions and behavior before exposing a type.

## Researcher-entered organism and taxon

A run compares species from the organism and NCBI taxonomy ID its reference provider reported, recorded in `provenance/reference.fasta.json` when the run resolves its inputs. Local references and providers without these facts leave them missing, so every comparison involving them asks for a species confirmation. Let the researcher enter organism and taxon where the provider has none: on an accession in Manage accessions, and on a local reference in the run form. Record them as researcher-entered, distinct from provider facts, and apply them when a new run resolves its inputs. Existing runs need no backward compatibility. Decide whether an entered value may override a provider's.

## Sequence selection for inputs

A run could use only some sequences of an input genome, such as one chromosome for a quick test or excluding organelles from local/other-provider inputs. VEuPathDB's provider-specific mitochondrial exclusion is implemented in the download review; this deferred item covers arbitrary sequence lists across all input sources. Download and verify the whole genome as usual, then filter the resolved FASTA and GFF3 to listed sequence IDs in a run step that records the list and the checksums before and after. This works for every input source.

## Sequence ID renaming

The [GFF3 find-and-replace](concepts/completed/annotation-id-rewriting/concept.md) leaves sequence IDs (column 1) alone. Renaming them, for example assembler contig names to chromosome names or to a submission's naming rules, has to rewrite the FASTA header IDs and the GFF3 seqid column together, so the annotation keeps matching its genome.

## Reads without Illumina headers

Reference-consensus derives each read pair's read group from Illumina read headers (`@<instrument>:<run>:<flowcell>:<lane>:…`) and fails a pair whose headers do not follow that form. Reads downloaded from a public archive often lost those headers: `fasterq-dump` from the NCBI Sequence Read Archive renames them `@SRR1234567.1`, `@SRR1234567.2`, and so on, so flowcell, lane, and barcode are gone.

Supporting such reads needs its own design: where the read group comes from (for example, the run accession and the archive's run metadata), how libraries are identified for duplicate marking, and how the substitute is recorded in provenance so it is never mistaken for header-derived evidence.

## Open question: IUPAC codes in isolate FASTAs

**Question:** Should an isolate's ambiguous positions be visible in a FASTA as IUPAC codes rather than only as `N`?

Reference-consensus writes only `A`, `C`, `G`, `T`, and `N` into `results/isolates/{isolate}/consensus.fasta` (consensus Task 4.1). An ambiguous position (enough reads, but no allele reaching `min_allele_fraction`) and an uncallable position (too few reads) both become `N`, so the FASTA alone loses that distinction and the competing alleles: a biallelic SNP with `A=55%, G=45%` could be written as `R`. The run keeps this evidence in `all-sites.bcf` (per-allele depth) and `callable-mask.bed` (the reason for every `N`), and cohort aggregation reads those rather than the FASTA, so nothing is lost for voting. The gap only affects someone who uses the isolate FASTA on its own.

Take this up only when a concrete downstream use needs it. A likely answer is a separate diagnostic `consensus.iupac.fasta` beside the unchanged `A/C/G/T/N` FASTA, restricted to biallelic ambiguous SNPs, because IUPAC cannot express indels, a three-allele code says little, and downstream tools treat IUPAC codes inconsistently in a haploid sequence. The cohort consensus already lets the researcher choose `N` or IUPAC codes for unresolved single-base positions ([Task 4.3](concepts/completed/consensus/4c-combined-consensus-generation.md#kickoff-decisions)); an isolate FASTA option would follow the same rule.

## Per-vote evidence and per-locus overrides

**Status:** waiting for requirements from researchers who have reviewed real unresolved loci.

Two related extensions of the cohort review, discussed during the [browser view](concepts/completed/browser-view/genome.md#reviewing-an-unresolved-locus) concept. Neither is needed for the genome view, which shows the reads themselves.

**Per-vote evidence.** The support table records only which allele each voter chose, not how strongly. The values exist: every isolate's `all-sites.bcf` holds allele depths at every covered position, including where it voted for the backbone allele and has no variant record. A likely design: after aggregation has formed the loci, one step per voter reads its `all-sites.bcf` at those loci with the pinned `bcftools query`, and a join writes a separate `support-evidence.tsv.gz`, one row per locus and voter, so evidence never changes vote counting. Values: depth, the voted allele's fraction next to the threshold, and per-strand counts (`ADF`/`ADR`, which mpileup does not annotate today, so adding them reruns calling). Mapping quality per isolate is not available; reads below the minimum are already excluded. Loci of several bases take the indel record's depths where one exists and the weakest base otherwise. Shown in the Sites detail and the genome view's item card, without a new "weak vote" classification, which would be a hidden scientific rule.

**Per-locus override.** Choosing the allele at one locus, such as where one isolate's call is an artefact but the isolate is sound elsewhere. A likely design: a list in the cohort decision with the locus span, the backbone allele as an identity check, the choice, and a required reason; read only by the consensus step, so a rerun recounts no votes; the choice limited to alleles present at the locus or keeping `N`/IUPAC; `consensus-sites.tsv.gz` records `decided_by` (`vote` or `override`) and the summary counts overrides. Excluding an isolate can change a locus's span, so the consensus step records each override as applied or not applicable, and the result screen lists those that no longer match. It does not scale: many unresolved loci usually have a systematic cause that a cohort-level change fixes reproducibly.

Questions for researchers:

- How do they decide a tie today, and which values do they look at?
- Are depth and allele fraction enough, or do they need strand balance (which reruns calling) or other values?
- How many unresolved loci do they review one by one, and from how many onwards do they look for a systematic cause?
- Should an override be limited to unresolved loci, or may it overrule a locus the vote decided?
- Should an override that no longer matches its locus after an exclusion be reported and kept, or stop the iteration until it is decided again?
- Is evidence needed for every locus, or only for unresolved and flagged ones?

## Consensus chain file

The cohort consensus FASTA is shorter or longer than the backbone wherever a deletion or insertion won (consensus Task 4.3). Its sites table gives every locus's backbone and consensus span, which is enough to relate the two by hand. A chain file, like the isolate FASTA's `consensus.chain`, would let tools such as liftover tools map any backbone coordinate or annotation onto the consensus. Add it when a downstream step needs coordinate mapping that LiftOn's own alignment does not provide.

## Annotation transfer from a consensus result

A result-page action on a consensus iteration that starts a new annotation transfer with the iteration's `consensus.fasta` as target and the backbone as reference, prefilled. It needs a way for one workflow to hand inputs to another without shared code naming either; until then the consensus documentation suggests the transfer ([concept](concepts/completed/annotation-review/concept.md#reference-consensus)).

## Advanced LiftOn controls

The first annotation-transfer workflow uses one pinned same-species profile without researcher-facing LiftOn tuning. Revisit advanced controls only if baseline results demonstrate a concrete need.

Potential controls include minimum alignment coverage, minimum sequence identity, extra-copy search, selected feature types, and chromosome correspondence. Before exposing any of them, verify the exact semantics and defaults of the pinned LiftOn release, define how the setting affects Liftoff- and miniprot-derived evidence, and preserve rejected or additional mappings as diagnostic candidates rather than automatic biological conclusions.

## Genome-view controls and teaching aids

Follow-ups to the read-only [genome view](concepts/completed/browser-view/genome.md), deferred from its first release:

- [ ] **Codon wheel.** Amino-acid names/abbreviations and translation caveats are implemented in genome help. Add a codon wheel (the “coding sun”), identifying the genetic code it represents and its relationship to the viewer's translation; do not imply one code applies to every organism.
- [ ] **IGV upgrade verification.** Before upgrading IGV, recheck the [documented canvas paint rules and geometry assumptions](concepts/completed/browser-view/canvas-colors.md), discover additional paints with the opt-in local diagnostics, and visually verify nucleotide/quality cues and translation markers. Palette, glyph, geometry, and lifecycle separation is implemented; browser tests remain parked.
Circular annotation overview exploration has moved to the [JBrowse genome workspace](concepts/jbrowse-migration/concept.md#circular-overview-investigation). It no longer targets an IGV overlay.

## Browser-based HTML reports

Interactive charts, tables, and genome views in a browser tab that the CLI opens and leads, with downloads, are designed in the [browser view](concepts/completed/browser-view/concept.md) concept. What stays deferred here is static, self-contained report files that open without GenoPilot.

Static browser reports are deferred until workflow selection, configuration, execution, progress, live logs, completion metrics, and result presentation work reliably in the TUI.

A later reporting layer may use React and Chart.js to present summaries for completed runs, reusing the browser view's kinds. It must consume the same versioned JSON and TSV metrics produced for the TUI rather than reimplementing scientific calculations in JavaScript. Reports should be self-contained static artifacts where practical, retain links to authoritative result and provenance files, and clearly identify generated, imported, and cached inputs.

Potential capabilities include:

- per-stage duration and resource charts;
- LiftOn mapped, unmapped, duplicated, rescued, and validation summaries;
- comparisons between compatible run directories;
- report opening and export from the TUI;
- links into the browser view's [genome kind](concepts/completed/browser-view/genome.md) for specialist genome views.

## Future TUI capabilities

### General

- [ ] Offer manual installation instructions followed by a `Check again` action.
- [ ] Add a `Repair tooling` path for previously installed but missing or incompatible tooling.
- [ ] Add explicit approval and coherent-bundle validation before supporting external tooling from `PATH`.

### Workflow cancellation

- [ ] Propagate cancellation to Snakemake, wait for child-process cleanup, and preserve logs before exiting.

Deferred rather than unstarted: `executeSnakemakeRun` already spawns Snakemake
detached as its own process group and, on abort, sends `SIGTERM` to that group
with a `SIGKILL` fallback, closing and flushing both log streams either way. The
execution screen aborts on unmount, so quitting the application does terminate a
running workflow.

What is missing is the deliberate part: no key cancels a run from the execution
screen, and the application does not wait for Snakemake to finish unlocking its
working directory and cleaning up partial outputs before the process exits. A
run interrupted that way can therefore leave a stale `.snakemake` lock that the
next run must recover from.

Take this up with resume, since the two share the same question of what an
interrupted run directory should look like when it is opened again.

### Interactive-decision manifest contract

The first decision boundary, the reference-consensus cohort iterations, needed no manifest fields: a saved decision file and an explicit Snakemake target per iteration are enough ([consensus Task 5.1](concepts/completed/consensus/5a-cohort-iterations.md)). Workflow-manifest schema version 1 therefore still contains no interactive-decision fields. Revisit this when a second workflow needs decisions and the TUI would otherwise hard-code its targets. Snakemake must remain the execution authority; the TUI must not become a second scheduler.

Potential additions after the core run/resume/presentation interface works:

- direct GFF3 correction and review screens;
- integration with an external genome-annotation editor;
- field-level curated-claim review;
- catalog search and Git source management;
- source and target FASTA validation dashboards;
- richer resource monitoring;
- local and HPC profiles;
- container execution;
- immutable demonstration snapshots for teaching and presentations.

Interactive decisions remain outside Snakemake rules. The TUI saves decisions, and deterministic commands or rules apply them.

### Managed tooling version updates

- [ ] Detect newer releases of the Snakemake, Conda, and Pixi versions pinned in `src/tooling/policy.ts` and `runtime/pixi.toml`. Dependabot covers npm, GitHub Actions, and the conda environments under `workflows/shared/envs/`, but cannot read these pins; a scheduled check or a custom update manager could propose bumps that still require validation.
- [ ] Remove superseded managed tooling. Setup never deletes it: each lock change adds a `tooling/runtime/<lock checksum>` directory (about 1 GB), each Pixi update a `tooling/runtimes/pixi/<version>`, and changed rule-environment pins new `tooling/conda-envs/` entries. After a successful setup, and only while no run is active, remove runtime and Pixi directories the current lock and policy no longer use. Older runs may still need their Conda environments for a rerun, so removing those stays an explicit choice in Manage tooling.

### Isolate catalog

Follow-ups from the review of the first isolate-catalog implementation:

- [ ] Detect one read file reached through different paths across isolates, not only within one: symlinks and hard links, and differently cased paths on case-insensitive filesystems such as the macOS default.
- [ ] Replace fixed keystroke delays in `tests/ui/isolates-screen.test.tsx` with waits on injected callbacks or rendered state, so the suite does not become flaky on slower CI runners.

### Illumina import: provider processing reports

The Illumina importer (consensus Task 1b) suggests raw or trimmed reads from read lengths only. Parsing BaseSpace processing reports was implemented, evaluated against a real delivery, and dropped because read lengths alone classified every pair correctly and no current delivery needs more. Findings for a later attempt:

- A processing app writes `ReportStats.json`, `ReportMetadata.json`, `Readme.txt`, and `ResourceUsageLog.txt` into a dataset folder named after the **input** sample (`<input>-ds.<hex id>`), without FASTQ files. The processed FASTQ files sit in a separate dataset folder named after the **output** sample (`<output>-ds.<hex id>`, e.g. an `adq30ft` suffix), and keep the input's file names.
- `ReportMetadata.json` explicitly names `inputSampleName` and `outputSampleName`; this, not `ReportStats.json`, is the reliable link to the processed dataset folder.
- `ReportStats.json` holds `version`, `command`, a `parameters` object (`fastq`/`fastq2` input paths and every trimming and filtering option, with empty strings and `"False"` for unused ones), read and base counts before and after processing (`inputreadpairs`, `outputreadpairs`, …), and per-length histograms.
- The app merges all lanes of a sample into one output file per mate while keeping a single-lane name such as `_L001_`. In a multi-lane delivery the importer would then treat that file as a copy of lane 1 although it holds every lane; choosing it together with raw reads of another lane would count those reads twice. A report whose input files differ from the processed pair's names detects this.
- Output sample names repeat across deliveries, so linking must prefer a report in the same parent folder as the processed dataset and flag ambiguous matches.
- File sizes are not evidence: processed copies were about 15% smaller here, but gzip compression settings change sizes as much.

Revisit when a multi-lane delivery with processed copies appears, or when raw reads are already adapter-trimmed during demultiplexing so that read lengths no longer tell raw and processed copies apart.

## Result triage

Order warnings, unresolved loci, and genes listed for review by documented, visible criteria, such as whether a coding sequence is affected and how, so a researcher knows what to inspect first. Each workflow explains its criteria in its `results.md`; no hidden score decides the order. Design it from researchers' reviews of real results.

## AI-assisted interpretation

A read-only MCP server lets AI assistants answer questions about runs from their recorded results and documentation, and later propose decisions for the researcher to save. Comparison and triage stay in GenoPilot. Designed in the [AI-assisted interpretation concept](concepts/ai-interpretation/concept.md); it builds on the [run export](concepts/run-export/concept.md) and the [workflow modules](concepts/workflow-modules/concept.md).

## Run verification command

Researchers should be able to inspect and rerun a released workflow without repository access. Every run records package and workflow versions, workflow checksums, effective configuration, input/output checksums, reference versions, tool versions, commands, logs, events, timestamps, and platform.

A later verification command may distinguish:

1. integrity verification through checksums;
2. reproduction with the same inputs and versions;
3. scientific inspection of readable methods and parameters.

npm distributes software; it does not replace transparent workflows, provenance, pinned environments, or access to required scientific inputs.

## Manual annotation review and correction

Any LiftOn-produced GFF3 may require review for genes that appear shifted, inserted, deleted, split, merged, duplicated, or structurally changed. These are candidate interpretations, not automatic conclusions:

- a coordinate shift can result from an upstream insertion or deletion rather than biological gene movement;
- an unmapped LiftOn feature is not automatically a confirmed gene deletion;
- LiftOn transfers known genes but does not discover genuinely novel genes;
- short-read coverage loss is evidence but not proof of gene absence;
- repetitive regions make gene and transposon placement difficult.

The [annotation review](concepts/completed/annotation-review/concept.md) is the first step: a rating and review list, shown in the genome view. The [annotation review decision](concepts/annotation-review-decision/concept.md) adds verdicts and a choice among LiftOn's candidate models. The [JBrowse genome workspace](concepts/jbrowse-migration/concept.md) explores embedding Apollo for new structures; external specialist editing and corrected-model import remain the fallback. Any correction workflow must preserve:

- the unmodified LiftOn output;
- exact assembly and GFF3 checksums;
- the affected feature IDs;
- the original and selected structures or values;
- reviewer, timestamp, rationale, and supporting evidence;
- valid GFF3 IDs, `Parent` relationships, coordinates, strands, and CDS phases;
- reproducible export of the corrected GFF3.

Manual corrections must never modify the nucleotide consensus without independent sequencing evidence.

## Corrected gene model import

For genes the [annotation review decision](concepts/annotation-review-decision/concept.md#deferred) marks *needs correction*: the researcher corrects the gene in an external specialist editor, and GenoPilot imports the replacement GFF3 for that gene into the next review decision. Embedded Apollo exploration belongs to the [JBrowse concept](concepts/jbrowse-migration/concept.md#embedded-plugins-and-apollo-investigation); this external-file route remains deferred and is its fallback. The import is validated like LiftOn's GFF3, recorded with its checksum as `imported`, and shown as a difference to the transferred model before it is saved.

## Optional curated annotation from external workbooks

Curated Excel data may improve a LiftOn GFF3 after the final consensus exists. The core workflows must remain complete if such files never arrive.

Final coordinate-based integration requires:

- the resolved consensus FASTA that will receive the annotation;
- the original workbook or source annotation;
- the exact source assembly FASTA on which coordinates are based;
- source assembly metadata and checksums;
- permission to use unpublished or restricted data;
- recorded mappings and review decisions.

Do not assume one workbook layout before representative files exist. A contributor may provide one record per gene, separate sheets for genes and transcripts, only names and functions, coordinates, proteins, transcripts, free-text notes, or meaningful formatting.

### Responsibility boundary

```text
Researcher
  -> interactive importer/TUI
  -> immutable source package and saved mapping decisions
  -> deterministic normalization
  -> Snakemake annotation integration
  -> reviewed GFF3 export
```

The interactive application interprets ambiguous source structure with the researcher. Snakemake consumes already recorded decisions and runs deterministic normalization, integration, validation, and export.

### Source packages

Use one portable package per contributed dataset:

```text
curation/sources/<dataset-id>/
├── original/
│   └── curated-genes.xlsx
├── metadata.yaml
├── mapping.yaml
├── reviewed-decisions.tsv
└── checksums.sha256
```

A package may contain several related files if all are listed in its metadata. Preserve original workbooks unchanged because formulas, comments, colors, hidden sheets, or merged cells may carry meaning.

Example metadata:

```yaml
schema_version: 1

dataset:
  id: CURATION-0001
  title: Curated nitrogen-metabolism genes
  labels:
    - aspergillus-nidulans
    - nitrogen-metabolism
    - gene-structure
    - experimentally-validated

files:
  - path: original/curated-genes.xlsx
    sha256: "..."
    role: primary-annotation

contributors:
  - id: person-jane-smith
    name: Jane Smith
    orcid: 0000-0000-0000-0000
    roles:
      - curator
      - data-provider
    affiliation:
      name: University of Example
      ror: https://ror.org/...

organism:
  scientific_name: Aspergillus nidulans
  taxon_id: 162425

annotation_context:
  assembly_accession: null
  assembly_version: null
  coordinate_system: unknown
  chromosome_naming: unknown
  access: restricted

license: CC-BY-4.0
contact: jane.smith@example.org
```

Labels are user-defined search metadata and should use normalized lowercase kebab-case where practical. Organism, assembly, contributor, institution, licence, and access remain dedicated structured fields rather than labels alone.

### Catalog and Git federation

Treat source packages as a searchable catalog. Keep authoritative metadata beside each source and generate a disposable search index. A local catalog may combine project-local packages and multiple Git repositories.

```text
Local catalog
├── project-local packages
├── University A repository
└── University B repository
```

The TUI may later add, clone, fetch, pin, remove, search, and verify repositories. Index by labels, organism, contributor, institution, source assembly, annotation category, validation status, licence, publication, and received date.

A curation repository may contain:

```text
curation-repository/
├── curation-catalog.yaml
├── sources/
│   ├── CURATION-0001/
│   └── CURATION-0002/
└── README.md
```

Record remote URL and exact Git commit. Excel files can be committed when permitted and reasonably small. If Git LFS is used, validation must detect missing LFS objects rather than interpreting pointer files as workbooks.

Remote repositories and workbooks are untrusted data. Do not execute macros, formulas, Git hooks, or repository scripts during catalog loading. Reject path traversal, handle symbolic links cautiously, and require explicit trust before executing external code.

### Public and restricted sources

Support `public`, `restricted`, `embargoed`, and `local-only` access. Never put unpublished source genomes, workbooks, or other restricted material in public Git or npm without permission.

Public software can contain schemas, synthetic fixtures, workflows, and permitted checksums. Restricted data belongs in collaborator-controlled repositories, institutional storage, or local paths. Without authorized access to the exact source FASTA, another researcher can inspect methods and integrity records but cannot reproduce coordinate transfer.

### Deferred validation

Workbook and metadata validation can occur before a source or target FASTA exists. Validate readability, checksums, worksheets, headers, mappings, identifier syntax, coordinate shape, strand normalization, duplicates, and internal parent-child relationships.

Mark sequence-dependent checks as blocked until the correct FASTA exists: sequence-ID existence, coordinate bounds, sequence extraction, CDS phase and translation, start and stop codons, assembly gaps, and coordinate transfer.

Every check and subcheck has a structured result:

```yaml
status: blocked
reason: Coordinate validation requires the exact source FASTA.
code: source_reference_missing
checked_at: 2026-08-31T10:15:00Z
validator:
  name: coordinate-validator
  version: 2026.8.0
prerequisites:
  - source_fasta
issues: []
```

Persisted statuses are `pending`, `blocked`, `passed`, `failed`, and `skipped`. Warnings are structured issues rather than statuses. Store reports separately because results depend on source checksum, mapping, Git revision, FASTA, validator version, and time. Mark old reports stale when that context changes.

### Interactive mapping and canonical claims

The importer should inspect workbook sheets, columns, sample values, formulas, merged cells, comments, and hidden content. It may suggest mappings, but the researcher confirms column meanings, chromosome aliases, identifier types, strands, coordinate conventions, and exclusions.

Do not convert every row directly to GFF3. Normalize into a genome-agnostic intermediate claim model:

```text
claim_id
dataset_id
source_file
source_sheet
source_row
source_assembly
target_gene
property
value
feature_type
parent_id
seqid
start
end
strand
phase
contributor_id
evidence_type
publication_id
comment
```

Classify claims as structural annotation, functional annotation, identifier mapping, sequence evidence, review note, or unresolved data. Missing information is never invented.

### Multiple sources, collisions, and attribution

Normalize each source independently before merging:

```text
Excel A -> claims A --┐
Excel B -> claims B --+-> conflict review -> integrated annotation
Excel C -> claims C --┘
```

Detect duplicate IDs, missing parents, unknown sequences, out-of-bounds coordinates, incompatible models, one-to-many and many-to-one mappings, conflicting names/functions, invalid strands, and invalid CDS phase/frame.

Preserve field-level provenance because structure, name, function, and status may come from different scientists:

```text
final_feature_id
field
value
dataset_id
claim_id
contributor_id
evidence_type
decision_id
```

Conflict decisions record selected and rejected claims, reviewer, date, and rationale. Rejected claims remain preserved. Compatible support from multiple sources credits every contributor.

The GFF3 `source` column may say `integrated`, and compact source IDs may appear in custom attributes, but companion provenance files remain authoritative because GFF3 cannot fully represent field-level attribution.

Possible exports:

```text
exports/
├── integrated/
│   ├── annotation.gff3
│   ├── feature-provenance.tsv
│   ├── contributors.tsv
│   ├── decisions.tsv
│   └── unresolved-conflicts.tsv
└── by-source/
    ├── CURATION-0001.gff3
    └── CURATION-0002.gff3
```

A workbook containing only functions or notes may not support a standalone GFF3 but can still enrich unambiguously linked integrated features.

Contributor metadata supports names, ORCID, roles, affiliations, laboratories, ROR, publications, licences, and citations. Generate attribution suitable for acknowledgements, publication citations, and `CITATION.cff`; do not infer publication authorship automatically.

### Reproducible merge manifests

Labels help discovery, but a merge freezes exact dataset IDs, repository revisions, and checksums:

```yaml
schema_version: 1
merge:
  id: ANIDULANS-ANNOTATION-2026-01

target:
  fasta: references/consensus.fasta
  sha256: "..."

sources:
  - dataset_id: CURATION-0001
    repository: https://example.org/curation-a.git
    revision: 4d08e4c
    workbook_sha256: "..."
```

Never define a reproducible merge as whichever datasets currently carry a label.

## Advanced comparative genomics

A comparison workflow needs its own concept first. Its first contract should define only the compatibility fields needed to compare two runs (input checksums, workflow and tool versions, effective scientific parameters, and standardized metrics) and then add its manifest; browser visualization is deferred. Comparing annotation-transfer runs needs no concept; it is scheduled in [release 0.0.4](releases/0.0.4/done_05_transfer_run_comparison.md).

The first comparison remains intentionally small. Possible later analyses include:

- semantic initial-versus-final GFF3 comparison;
- gene presence/absence with explicit evidence categories;
- split, merged, duplicated, or novel gene candidates;
- isolate-level structural-variant calling;
- isolate-specific transposon insertion candidates;
- copy-number changes;
- richer synteny and rearrangement visualization;
- comparative biosynthetic-cluster boundary and gene-content analysis;
- miniprot evidence for divergent or unmapped source proteins;
- BRAKER-based de novo gene-model confirmation when justified by suitable evidence.

Short Illumina reads provide limited evidence in repetitive regions and for large novel insertions. Candidate structural differences should not be described as confirmed without suitable evidence or isolate assemblies.

## JOSS paper

A paper in the [Journal of Open Source Software](https://joss.theoj.org) would be a citable description of GenoPilot next to the version DOIs. GenoPilot becomes eligible only when:

- the repository has been public for more than six months, with development spread over that time; reviewers check for sustained development rather than a short burst of generated code;
- a published paper or preprint, or another research group, shows GenoPilot in research use; JOSS does not publish papers for software that is not yet used.

Already in place: the OSI license, tests and CI, a tagged release and changelog, `CONTRIBUTING.md` and a code of conduct, installation and usage documentation, and the author's ORCID and affiliation. Still needed then:

- `paper.md` and `paper.bib` with a summary, statement of need, state of the field (compared with nf-core, Galaxy, the Snakemake workflow catalog, and similar), software design and its trade-offs, a research impact statement, and references;
- an AI usage disclosure naming the tools and models with versions, where they were used, and that the author reviewed and validated their output;
- a statement of need and the target audience in the README;
- usage examples on real data: the [worked examples](concepts/project-website/concept.md#worked-examples-on-public-data);
- where to ask questions, for example GitHub Discussions, next to reporting problems in `CONTRIBUTING.md`;
- at acceptance, a tagged release archived on Zenodo with a DOI ([Zenodo release archiving](concepts/zenodo-release-archiving/concept.md)).

Check the [submission requirements](https://joss.readthedocs.io/en/latest/submitting.html) and the [review checklist](https://joss.readthedocs.io/en/latest/review_checklist.html) again before starting; they change.

## Unscheduled work

Concept links below are pointers, not duplicate checklists. Their task files own progress and implementation order; unassigned work remains here without a release commitment.

## Workflows

- [Annotation-format validation](concepts/annotation-formats/tasks.md).
- [Saved isolate sequences](concepts/saved-isolate-sequences/tasks.md).
- [Annotation review decisions](concepts/annotation-review-decision/tasks.md).
- [INSDC submission preparation](concepts/insdc-submission/tasks.md): genome and isolate reads.

## Application

- [ ] Add non-interactive `--help` and `--version` output.
- [Incomplete-run resume](concepts/reruns/tasks.md), together with [workflow cancellation](#workflow-cancellation).
- [ ] Add continue-from-stage, rerun-stage, and presentation-mode actions.
- [Workflow modules](concepts/workflow-modules/tasks.md).
- [Run evidence export](concepts/run-export/tasks.md).
- [Race-free stale-lock recovery](backlog/03_stale_lock_recovery.md).
- [Catalog reload after a save conflict](backlog/04_catalog_conflict_reload.md); depends on stale-lock recovery.
- [Shorter run-review summaries](backlog/05_run_review_summaries.md).

## Integration and packaging

- [Guided installation and first-run setup](backlog/06_guided_installation_setup.md): convenience installer, tooling setup, and optional provider credentials including direct VEuPathDB key entry.
- [ ] Add a direct-Snakemake cancellation test that checks cleanup and complete logs; success, failure, and resume are covered, and cancellation is covered only with an injected process.
- [Public-release preparation](concepts/public-release/tasks.md).
- [Remote execution](concepts/remote-execution/tasks.md).
- [Project website and worked examples](concepts/project-website/tasks.md).

## Tooling

- [ ] Save complete tooling-check logs outside the Ink render output; setup logs are already preserved.
- [ ] Pin LiftOn's pip dependencies with `==` in its rule environment; they are declared only as lower bounds upstream and installed from PyPI when the environment is created.
- [ ] Record each rule environment's explicit conda package list and `pip freeze` in run provenance.
- [ ] Lock the rule environments' conda dependencies with Snakemake's per-platform pin files (`<environment>.<platform>.pin.txt`).
- [ ] Run real installation smoke tests on each supported platform/architecture and record the tested versions.

## Windows support (last)

- [ ] Add and validate Windows support through WSL2; native Windows execution is out of scope.
