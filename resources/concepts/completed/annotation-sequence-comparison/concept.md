# Annotation sequence comparison

## Ownership

Extends the [annotation-transfer workflow](../annotation-transfer-workflow/concept.md) and [results](../annotation-transfer-results/concept.md). Snakemake prepares evidence; the Ink results screen reads it. No browser work. Breaking alpha workflow changes are allowed in place; keep workflow version 1. No migration or compatibility adapters are required for older results.

## Scientific contract

- gffread extracts reference and transferred transcript, CDS, and protein FASTAs, with coding-status diagnostics. Preserve raw LiftOn output; never repair, deduplicate, or filter models automatically.
- Standard genetic code only. Mitochondrial/alternative-code and exceptional translations are unsupported. Flag annotated exceptions rather than implying reliable translation.
- Reference coding genes remain selectable even when transfer failed. Retain all their transcript identities and available exports, including transcripts without CDS; describe missing CDS separately from missing transcripts. Match transcripts by recorded IDs and copy suffixes, never by order or sequence similarity alone. Expose all target copies; unresolved correspondence stays unavailable.
- Genomic DNA includes introns; CDS is spliced; proteins use one-letter codes. Starts/stops are evidence-backed boundaries, not inferred from methionine alone. Terminal stops do not count toward protein length.
- Normal runs extract evidence only, without invoking Parasail. The packaged `workflows/support/sequence-comparison/` workflow computes one explicitly requested transcript/copy and sequence mode. It is not discoverable as a main workflow and includes no upstream producers. Missing source evidence fails rather than rerunning transfer/extraction.
- Persist global pairwise alignments separately from LiftOn ratings. Exact identity includes gaps in its denominator; compatible ambiguity is not confirmed identity. Resource limits yield explicit unavailable results, not truncated alignments.
- Coordinates are 1-based inclusive: genomic positions for genomic DNA, spliced positions for CDS, residues for proteins. Gene-oriented negative strands decrease genomic coordinates; gaps consume no position.
- Missing transfers allow same-coordinate genomic inspection, never fabricated target CDS/protein. Propose contig correspondence from existing identifiers/header aliases and transferred placements; ambiguous or absent matches require explicit target selection. Same-coordinate locations remain unverified even after contig confirmation. Record choice origin and clipping.
- Sequence preparation depends on raw mapping evidence, not the threshold-dependent review report. A review-threshold change reuses existing comparisons.
- Saved provider metadata currently contains aggregate assembly facts, not contig aliases. Suggestions therefore use resolved FASTA identifiers/header aliases and existing transferred placements; no additional provider network calls are needed.
- Inspection readiness requires matching completion provenance and output checksum. Invalid/partial comparison artifacts remain visible as incomplete without blocking the gene's normal evidence. A retry saves a new decision linked to the old one; preserve the old decision and all partial artifacts byte-for-byte.
- Model-comparison keys cover extracted gene checksum, reference identity, option, mode, and the support implementation (including its environment). Immutable requests and unique attempts live under the originating run. Compatible completed results are reused; changed inputs/settings require a new key. Incomplete attempts get linked retries without replacing any original file.
- New inspection choices are immutable YAML decisions. The same independent support workflow prepares their evidence and local provenance; opening an unprepared model comparison automatically starts its support request. Preview only the requested support rule, keep incomplete artifacts, and isolate support events/logs/timing/citations from the initial run. Record source/output checksums, commands, observed tool/runtime versions, and comparison-specific methods/references.

## Presentation

The Proteins tab lists all rated reference coding genes with review filters. Gene details open a transcript/copy comparison chooser. Shared Section, SelectableList/Table, Page, and TabBar patterns own navigation. Synchronized alignment windows have Previous/Next actions, coordinates, lengths, and non-color mismatch/gap/ambiguity markers. DNA bases have consistent colors, with bright blue for C to improve dark-terminal contrast; amino acids are one-letter symbols. Color highlights problems but is never their sole indication. Shared Page/EditPage metrics include wrapped shortcuts, form actions, and surrounding application chrome. Compact secondary information or request more space rather than overflowing; keep focused actions visible and activate by stable action ID when the available list changes.

The comparison view automatically prepares an opened pending model selection through Snakemake, showing only a spinner rather than logs or start controls. One support process stays active across selection changes; subsequent preparation waits for it. Completion reloads verified saved evidence automatically. Failures remain visible without continuous retries; reopening permits a linked retry. Back/confirmed exit cancels and waits for process/log cleanup. Compatible later visits read saved comparisons without a process. Coordinate labels sit above adjacent Ref/Tgt rows, including unavailable comparisons; only aligned rows have difference markers. Shared tables separate reference/target lengths and coding diagnostics from alignment metrics and window columns. Marker interpretation stays in Help. Measure table height, including wrapped values; narrow or short views prioritize sequences and actions over secondary tables. The bounded 250-million-cell traceback policy budgets roughly 1 GiB per pair, supporting longer transcripts without unbounded genomic work. Large-memory real-tool tests require local opt-in and never run on GitHub Actions. Support and workflow READMEs own invocation and interpretation.

Workflow results help documents IUPAC nucleotide symbols, amino-acid one-/three-letter/full names, ambiguous/special amino-acid symbols, starts/stops, markers, coordinates, and inspection uncertainty.

## Scope

Required: gffread extraction/citation/provenance, bounded persisted comparisons, all-gene TUI comparisons, metadata/placement contig suggestions, manual target-contig inspection, documentation and tests. Deferred: locus searches, synteny/neighbors, read evidence, mitochondrial translation, gffcompare, browser views, imported reference proteins. Optional work is tracked in [later](../../../later.md#annotation-sequence-follow-up).

## Verification

Synthetic fixtures cover sequence extraction contracts, phases/strands/ambiguity, transcript-copy correspondence, alignment coordinates/limits, inspection choices/clipping, provenance/citation, cancellation, UI navigation/resizing and no-color markers. Standard repository checks and Python workflow tests are required; real-tool tests are environment-gated.
