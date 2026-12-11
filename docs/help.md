# Using GenoPilot

GenoPilot helps you configure and run curated Snakemake workflows. It saves your settings, tracks progress, and shows results. Saved runs also work directly through Snakemake without GenoPilot.

## Runs

Choose a workflow and configure it. You can open its documentation from the workflow selection. The review shows available disk space, CPUs, and memory. Where supported, it estimates disk needs and warns if space may be insufficient. After the same workflow has completed on this machine, estimates use that run's measurements and include duration and peak memory. The review names the source run.

Start a dry run to preview Snakemake's jobs, or execute the workflow. Nothing is saved until a dry run or execution starts. Each run has its own directory with its configuration, results, and complete logs. Its provenance records commands, tool versions, checksums, and effective settings.

Open existing runs to view their results or delete them. Where a workflow supports it, press `c` on the run list to compare runs. The workflow list shows run counts, and the run list shows durations. Press `?` on a result page to learn what it shows.

Files copied into a run from outside are marked **imported**. Files the run computes are **generated**. Stages whose results are reused from elsewhere instead of computed are **cached**.

**Find and replace in GFF3** renames IDs and other attribute values in any GFF3 file, with a preview; see [Find and replace in GFF3](gff3-find-and-replace.md).

## Catalogs

- **Isolates** store identity and lineage independently of sequencing data. Their read sets record a library, platform, layout, and multiple file groups. Confirm library identity during import; workflows explicitly select compatible read sets and snapshot their effective settings.
- **Accessions** store provider-scoped identifiers, metadata, and verified download locations. Download and inspect genomes before creating a run; see [Managing accessions](genome-sources.md) for keys, provider credentials, and current workflow-integration limits. Incompatible catalogs are refused without being overwritten; there is no migration.

See [Managing isolates](isolates.md) for the list, edit form, read sets, and library identity. Each supported sequencing technique has its own help file and tab, currently [Illumina](illumina.md). Press `?` in the list or on an edit-form choice or button to open these tabs.

The isolate list shows a wild-type badge only when true. Successful read checks have no badge; pending checks, read problems, and recorded parent lineage remain visible.

Catalogs are stored locally for your user. Runs save snapshots of the catalog entries they use, so later catalog edits do not change those runs. Removing an isolate from the catalog never deletes its read files. Older catalog and run structures are unsupported after the read-set change: discard and re-import catalogs and create new runs. Existing files are not automatically deleted or rewritten.

## Tooling

At launch, GenoPilot checks that Pixi, Conda, Snakemake, and Python match its requirements. With your consent, it installs them in its own data directory without administrator rights. Snakemake creates each workflow step's pinned environment when first needed.

Manage tooling has separate Tooling and Accession Providers tabs. Provider credentials do not determine runtime readiness. Press `?` on the provider list or a provider setup save button for its help. The same pages are tabs in Help: [NCBI](provider-ncbi.md) and [VEuPathDB](provider-veupathdb.md), including FungiDB API-key instructions, website links, and exact discovery/search choices. The tooling page shows GenoPilot's version. Development builds also show the Git commit and its date when known, with a warning if the build included uncommitted changes. This distinguishes development builds that share a version number.

## Keys

| Key | Action |
|---|---|
| ↑/↓ | Select a row, move between form fields, or scroll. In most lists the selection wraps from the last row to the first. |
| PageUp/PageDown (or fn + ↑/↓) | Scroll by a page, or move a list's selection by a page |
| Space, ←/→ | Change the selected choice in a form |
| ←/→ | Move between buttons on the same line |
| Ctrl+A | Select all compatible read sets matching the search in the chooser. Press again to deselect them. |
| Tab, Shift+Tab | Switch tabs, or move between form fields |
| Enter | Open, choose, or press the selected button |
| Esc | Go back one step |
| `h` | Return home from any screen |
| `?` | Show the help of the current screen |
| `v` | Open the current document page in the browser |
| Ctrl+C twice within two seconds | Exit GenoPilot |

The run screen shows elapsed time and stage progress. Short stage names identify the action; running and failed stages also show an explanation of the evidence, method, or output. Completed and pending stages remain compact. Counts refer to Snakemake jobs, not individual genes or sequences. You cannot leave it with Esc or `h` until the workflow finishes or is stopped.

## Browser documents

Press `v` on a document page to open it in a local browser tab. The browser view supports links, an outline, themes, and printing. If it cannot open automatically, the terminal shows the URL. See [Browser view](browser-view.md) for details, including privacy and SSH port forwarding.
