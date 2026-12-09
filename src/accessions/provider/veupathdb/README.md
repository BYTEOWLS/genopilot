# VEuPathDB provider

`sites.ts` owns supported hosts. One required API key serves all sites via HTTPS Bearer headers; redirects are refused and response bodies stay out of errors. Shared cache rules: `../../README.md`.

## Discovery and metadata

- `GET https://<host>/a/service` identifies the site/current release.
- `record-types/organism/searches/GenomeDataTypes/reports/standard` lists organisms. Request plain text, ascending primary-key order, and pages of 200; reject inconsistent totals, duplicates, incomplete pages, or release changes.
- Search locally matches every query word against organism name, source ID, or canonical ID, ignoring case. It covers the current release only, not native full-text or historical search.
- Identity is `<site>-<release>_<abbreviation>` with matching parameters. Historical metadata contains pinned parameters only; never substitute current facts.
- `metadata.ts` projects reported facts into shared fields and provider attributes. Missing/malformed optional facts stay unavailable; retrieval time is not an assembly/database date.

## Downloads

Construct pinned URLs; never use metadata URLs or fall back to current-release files:

```text
https://<host>/a/service/raw-files/release-<release>/<abbreviation>/<directory>/data/<site>-<release>_<abbreviation><suffix>
```

| Artifact      | Directory | Suffix                        |
| ------------- | --------- | ----------------------------- |
| Genomic FASTA | fasta     | `_Genome.fasta`               |
| Annotation    | gff       | `.gff`                        |
| Proteins      | fasta     | `_AnnotatedProteins.fasta`    |
| Transcripts   | fasta     | `_AnnotatedTranscripts.fasta` |
| CDS           | fasta     | `_AnnotatedCDSs.fasta`        |

A GFF 404 means unavailable only after confirming the pinned genome exists; other failures remain errors. Never publish an empty cache. Progress reports accumulated bytes, without an invented total.

## Mitochondrial exclusion

Download review defaults to exclusion. `exclude_mitochondrial: true` adds reserved `__nuclear` to identity, not source URLs.

- `mitochondria.ts` removes explicitly labeled mitochondrial genomic sequences, features, and sequence-region directives without changing retained coordinates. Unknown sequences remain; proteins/transcripts/CDS remain whole-genome. Embedded GFF FASTA or an empty resulting genome fails.
- Fetch the genomic pair for classification even when only one genomic artifact is selected. Publish selected derived artifacts and byte-identical sources under `original/`; record unselected classification inputs by digest.
- `facts.artifacts` owns per-artifact filtering evidence; the top-level summary covers the latest request. Preserve source/classification digests, excluded IDs/base counts, feature counts, and policy across partial refreshes. Do not rewrite reported metadata to describe filtered output.

## Annotation compatibility preparation

`sites.ts` requires each site to select an annotation policy or explicitly disable it. All supported sites initially use `veupathdb-gff3-normalization-v1`; shared naming is an assumption, not live verification of all sites.

`normalization.ts` streams selected GFF3 after mitochondrial exclusion: exact `protein_coding_gene` becomes `gene`; every feature with `ebi_biotype` gains absent `gene_biotype`. Rows without a biotype attribute pass unchecked. In rows with one, reject bare/empty interior tokens (allowing a trailing semicolon) rather than guessing truncated values. Preserve a leading byte-order mark. Compare decoded values, retain original escaping, and reject conflicts/ambiguous biotypes. Preserve unrelated bytes, CRLF, and final-newline absence. Never normalize classification-only input or repair gene models.

The coordinator reuses mitochondrial preparation's raw original, or retains it once for whole-genome annotation. Both records reference that same source; intermediates are staging-only. `facts.artifacts.gff3.annotation_preparation` owns site/policy/rules/counts and source/final digests; top-level preparation describes the latest request only. Cache publication already preserves unselected artifacts and their evidence. Failure/cancellation never publishes staging.

`mapMetadata` projects planned preparation, including reference-only reviews; `downloadSummary` emits separate multiline exclusion and normalization groups, explicitly attributes removed features to excluded mitochondrial sequences, and points to `genome.json`. Accession alerts preserve those line breaks while stripping other terminal controls. Saved-copy details read the same provider projection without writes, show each retained genomic artifact's own normalization/filtering evidence after partial requests (recorded, not reapplied), and expose the record's location. Opening/reusing does not prepare old files: explicit redownload and a new workflow run are required; no migration or backfill.

## Verification

Synthetic tests: `tests/accessions/veupathdb*.test.ts`. Opt-in live checks: `veupathdb-live.test.ts`. API evidence and response quirks: `resources/releases/0.0.4/done_veupathdb-api-evidence.md`.

- https://fungidb.org/service-api.html
- https://static-content.veupathdb.org/content/VEuPathDB/webServices.html
- https://static-content.veupathdb.org/documents/Using-Web-services-Dec2023.pdf
