# NCBI provider

Versioned assembly accessions use the Datasets REST API; the API key is optional and sent only in headers. Metadata lookup uses `dataset_report`; downloads request selected annotation types:

```text
GET /datasets/v2/genome/accession/{id}/download
    ?include_annotation_type=GENOME_FASTA
    &include_annotation_type=GENOME_GFF
    &include_annotation_type=PROT_FASTA

ncbi_dataset/data/assembly_data_report.jsonl
ncbi_dataset/data/{id}/{id}_{assembly_name}_genomic.fna
ncbi_dataset/data/{id}/genomic.gff
ncbi_dataset/data/{id}/protein.faa
```

- Accept only the requested assembly's selected files and exactly one matching report. Ignore other package members.
- Proteins are independently selectable and stored as `proteins.faa`; missing requested proteins fail with deselection guidance. Missing GFF3 is reported as unavailable.
- `zip.ts` supports classic/ZIP64 directories, ZIP64 member sizes even with classic end records, and streamed data descriptors. Enforce safe bounds and CRC checks.
- Shared cache validation/publication applies; see `../../README.md`.

Tests in `tests/accessions/` use synthetic ZIPs and injected HTTP responses, covering selection, malformed archives, validation, cancellation, preservation, and reuse.

## API references

- https://www.ncbi.nlm.nih.gov/datasets/docs/v2/api/rest-api/
- https://github.com/ncbi/datasets/blob/master/datasets.openapi.yaml
