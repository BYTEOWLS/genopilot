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

## Verification

Synthetic tests: `tests/accessions/veupathdb*.test.ts`. Opt-in live checks: `veupathdb-live.test.ts`. API evidence and response quirks: `resources/releases/0.0.4/done_veupathdb-api-evidence.md`.

- https://fungidb.org/service-api.html
- https://static-content.veupathdb.org/content/VEuPathDB/webServices.html
- https://static-content.veupathdb.org/documents/Using-Web-services-Dec2023.pdf
