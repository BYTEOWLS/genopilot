# Support workflows

Small, independently executable Snakemake workflows for explicit operations on existing run evidence. They are packaged but do not appear in the main workflow chooser: discovery reads only manifests directly below `workflows/`, and this directory has no manifest.

- Use a purpose-named child directory, with its own Snakefile, README, scripts, and pinned environments.
- Read an application-saved request as configuration; do not include a main workflow or resolve, download, or regenerate upstream inputs.
- Keep scientific inputs, selection, checksums, settings, and provenance explicit. Save results and attempt-specific logs under the originating run.
- Reuse compatible completed evidence. Preserve failed/incomplete attempts rather than replacing them.
- Keep shared implementation pieces under `workflows/shared/`; this directory owns executable support workflows, not general utilities.

Available: [Sequence comparison](sequence-comparison/README.md).
