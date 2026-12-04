# Sequence comparison

Prepare one selected reference–target sequence comparison without repeating annotation transfer or sequence extraction. Opening an unprepared model comparison starts this workflow automatically, with spinner-only feedback and automatic result reload. Snakemake provisions the pinned Parasail environment; the application only saves requests and reads results.

## Inputs and selection

Run inside the originating run directory, using an unmodified application-saved JSON-compatible YAML request:

- **Model comparison:** one reference gene, transcript/target-copy option, and sequence type: genomic DNA including introns, spliced coding DNA, or protein.
- **Unverified region inspection:** the reference gene interval and a researcher-selected target contig. This inspects the same numeric interval and strand; it does not locate a corresponding gene or establish target CDS/protein.

Requests record the extracted gene artifact path/checksum and the packaged support implementation fingerprint. Model comparisons read that artifact only. Region inspections also read the resolved reference and target FASTAs. Missing inputs fail: this workflow contains no producers for upstream evidence. Source or implementation changes after saving a request are refused before alignment.

Only standard-code evidence is supported. Extraction retains missing-CDS and unsupported-translation diagnostics rather than inventing protein sequences.

## Method and limits

Parasail performs bounded global `nw_trace_scan_32` alignment with nuc44 for DNA, BLOSUM62 for proteins, and gap-open/extension penalties 10/1. J/O/U score as X, with original letters restored afterwards. Identical sequences bypass pair alignment. The `EMBOSS` output format does not introduce an EMBOSS dependency.

Limits are defined in [sequence_alignment.py](scripts/sequence_alignment.py): maximum sequence length, matrix cell product, and per-pair time. The 250-million-cell budget allows roughly 15-kb pairs and budgets about 1 GiB of traceback memory per comparison. Longer pairs can still exceed it. Excessive or timed-out comparisons are explicitly unavailable, never silently truncated. Failures retain their logs and partial artifacts.

Exact identity excludes ambiguous matches and includes alignment gaps in its denominator. A terminal stop is displayed as a marker, not counted as a protein residue. Alignments support inspection; they do not prove gene function, correct transfer, or absence.

## Outputs and reuse

Model requests live at `decisions/sequence-comparisons/<key>/<attempt>.yaml`; results at `results/sequence-comparisons/<key>/<attempt>/`. The key covers the source checksum, gene, option, mode, and support implementation—including the pinned environment. Changed sources/settings use a different key.

Region choices remain under `decisions/sequence-inspections/` and `results/sequence-inspections/`.

Each attempt writes:

- `comparison.json`: the saved request, selected pair, alignment or unavailable reason, and effective scoring/limits. Region results explicitly identify their location as unverified.
- `provenance.json`: source and output checksums, support fingerprint, exact tool commands, observed tool/runtime versions, generated origin, references, and a comparison-specific methods paragraph. These do not modify the main run's citation.

A result is prepared only when its completion provenance matches the request and output checksum. Completed model results are reused on later visits without a process. Incomplete attempts remain unchanged; reopening the model comparison saves a new linked attempt. Failures are not retried continuously within one visit. Support stdout/stderr, events, and timing records stay in attempt-specific log directories, separate from the main run's progress and citation artifacts.

## Direct execution

Use the approved Snakemake runtime, the same working directory as the original run, and an absolute installed support Snakefile path. Substitute an application-saved request path:

```bash
snakemake --snakefile /installed/genopilot/workflows/support/sequence-comparison/Snakefile \
  --directory /path/to/original-run \
  --configfile /path/to/original-run/decisions/sequence-comparisons/<key>/<attempt>.yaml \
  --cores 1 --use-conda --keep-incomplete
```

The request selects the default target. A saved region-inspection request works with the same command. GenoPilot additionally previews structured job events and refuses any plan beyond the requested support rule. Do not edit saved requests or force an old attempt to rerun if its evidence must be retained; save a new linked attempt instead.

## Tools

| Tool | Purpose | Definition | Reference |
|---|---|---|---|
| Parasail | Global pairwise alignment | [Pinned environment](envs/alignment/environment.yaml) | [1] |
| Snakemake | Scheduling, environment provisioning, and process ownership | [Runtime workspace](../../../runtime/pixi.toml) | [2] |

Python handles requests and provenance using only its standard library; its pin is in the alignment environment. Machine-readable references and the methods template live in [citation/](citation/references.json).

## References

1. Daily J. Parasail: SIMD C library for global, semi-global, and local pairwise sequence alignments. BMC Bioinformatics 17:81 (2016). https://doi.org/10.1186/s12859-016-0930-z
2. Mölder F, Jablonski KP, Letcher B, et al. Sustainable data analysis with Snakemake. F1000Research 10:33 (2025). https://doi.org/10.12688/f1000research.29032.3
