# AI-assisted interpretation

## Goal

A researcher asks an AI assistant about a finished run, and the assistant answers from the run's recorded results, their documented meaning, and their evidence, instead of from pasted fragments. GenoPilot provides the data; the assistant brings the model. GenoPilot ships no model client and holds no API keys.

A desktop assistant has no shell: everything it learns comes through GenoPilot's tools. The tools must therefore cover the questions a researcher asks, and answer them compactly, without the assistant reading whole files or computing values itself.

## How a researcher uses it

1. Add `genopilot mcp` once as a Model Context Protocol (MCP) server in an assistant app such as Claude Desktop, ChatGPT desktop, or Claude Code, or in a client for a local model.
2. Run workflows in GenoPilot as usual.
3. Ask the assistant about a run. The app starts the server when it needs it; the server only reads run directories, so the TUI may stay open.

### Choosing an assistant app

Researchers need an app that can start a local MCP server over stdio, not just an app that advertises MCP support. One stdio server serves every app below; only the setup steps differ. Compatibility, setup steps, and account requirements must be verified before documenting an app as supported.

| App | Fit for the proposed connection | Audience |
|---|---|---|
| Claude Desktop | Local stdio MCP servers; a configuration file or a desktop extension package. | First candidate for a researcher-facing cloud assistant. |
| ChatGPT desktop | Local stdio servers in its MCP settings, shared with the Codex configuration; verify the tools reach ordinary chats. | Researchers already using ChatGPT. |
| Gemini desktop (macOS) | Reported local stdio support; verify against Google's documentation. | Researchers already using Gemini. |
| Claude Code | Local stdio MCP servers. | Terminal users comfortable with technical setup. |
| VS Code with GitHub Copilot, Cursor | Local stdio MCP servers. | Researchers already using a code editor. |
| LM Studio | Local MCP integrations in supported releases; verify stdio compatibility. | Candidate for local models, with additional setup and hardware requirements. |
| Web apps (ChatGPT, Gemini) | Remote servers only; a local server would need a tunnel. | Not a target; see [nice-to-have](nice-to-have.md). |

Start by evaluating Claude Desktop and ChatGPT desktop for cloud-assisted interpretation and LM Studio for local interpretation. App capabilities, subscriptions, and organization policies change; this table is a shortlist, not a tested support guarantee.

### Setup for researchers

The setup guide must not assume programming or MCP knowledge. For each supported app, provide screenshots or copyable settings: name `GenoPilot`, command `genopilot`, and argument `mcp`, or a one-click package where the app offers one. Explain any required account or subscription, how to find the installed command, and how to confirm the assistant can discover an allowed run. Include troubleshooting for a missing command, missing runs, and tools the app finds but does not offer in chats.

Before first access, explain which runs are exposed and what data reaches the assistant provider. A local MCP server does **not** make the model local: a cloud assistant sends retrieved information to its provider, named in the notice for the app in use. A fully local model setup is a separate choice. GenoPilot needs no model API key; any assistant credentials belong to the assistant app.

## What stays in GenoPilot, what the assistant adds

Everything deterministic and repeatable stays in GenoPilot, and works without any assistant. These values must be the same on every reading and citable:

- counts, summaries, charts, and validation;
- **sequence evidence**: pinned pairwise alignments of reference and target genomic, CDS, and protein sequences, as the gene details show them ([sequence comparison](../completed/annotation-sequence-comparison/concept.md)), and a per-feature summary of their differences (number of events, largest gap, frame-shifting events, homopolymer context), documented in the workflow's `results.md`;
- **run comparison**: what changed between runs, iterations, or reruns ([transfer run comparison](../../releases/0.0.4/done_05_transfer_run_comparison.md), [reruns](../reruns/concept.md));
- **feature comparison**: per gene across runs of one reference, whether sequence and rating differ, grouped by pattern ([gene comparison](../../releases/0.0.4/06_transfer_gene_comparison.md));
- **review verdicts** the researcher saved, and verdicts adopted for identical genes in another run ([marking](../../releases/0.0.4/done_04_annotation_review_marking.md), [adoption](../../releases/0.0.4/07_review_verdict_adoption.md));
- **triage**: ordering warnings and unresolved loci by documented, visible criteria ([later.md](../../later.md#result-triage)). No hidden score decides what the researcher sees first.

The assistant builds on these results and adds what needs judgement, outside knowledge, or a question no screen answers:

- **Connecting findings** across tabs, runs, and files, for example unmapped genes that cluster at a chromosome end where the target sequence is shorter than the reference.
- **Explaining** a comparison pattern or a triaged item: why a gene is flagged in one target and not in another.
- **Causes**: why a locus or gene failed (repeat, paralog, missing chromosome end, residual sequencing error, gene-model difference) and which evidence would tell them apart.
- **Biological context**: gene functions, gene families, and literature. This knowledge is the model's, not GenoPilot's, and is labelled as such.
- **Ad-hoc questions** answered by bounded queries on the result tables.
- **Failure diagnosis**: reading a failed run's logs and suggesting a configuration fix.
- **Writing**: drafts of methods and results paragraphs and figure captions from the recorded values and the run's citation.
- **Teaching**: explaining a value or step, grounded in the workflow's README and `results.md`.

The assistant can be fluently wrong. Its answers name the result IDs and files they rest on, so the researcher can check them.

### A typical question

*"The transfer lists a few hundred genes for review. Which ones need me?"* The assistant reads the gene comparison of a long-read target and its consensus (genes flagged only before the consensus point to sequencing errors), groups the remaining genes by review reason, feature type, and reference position, reads the per-gene difference summaries, and skips genes that already carry a saved or adopted verdict. It then proposes an order: a few regions to check once, and a short list of genes with single- or multi-event disruptions, each with the evidence it read.

## Parts

### Stable result IDs

Workflows already write versioned summary JSON files. Each item that `results.md` explains names the JSON key it describes, so the assistant matches a value to its definition, unit, and denominator rather than guessing from a label. A test keeps every summary key and its `results.md` entry equal, as for `citation/references.json` and the `## Tools` table.

### The MCP server

`genopilot mcp` serves the MCP protocol over stdio with read-only tools:

| Tool | Returns |
|---|---|
| `list_runs` | Runs and saved comparison exports found by the existing run discovery: ID, workflow, status, creation time. |
| `get_run` | A run's configuration, saved decisions with each verdict's origin, status, warnings, summaries, provenance, and the runs whose outputs it used as inputs. |
| `sequence_inventory` | A run's input sequences with names, lengths, and aliases, and the proposed or chosen contig correspondences with their origin; a proposal is never presented as confirmed. |
| `compare_runs` | GenoPilot's own run comparison, and its per-feature patterns where the workflow offers them, from a saved export or computed by the same code. |
| `explain` | The `results.md` section of a result ID and the README sections and references it links to. |
| `query_table` | A result TSV filtered, with chosen columns, sorted, limited, or grouped into counts, with the total row count. |
| `feature_evidence` | A feature's prepared sequence comparison and its difference summary; aligned rows only on request and in windows. |
| `read_log` | A step's log or a Snakemake attempt's stdout and stderr, in pages. |
| `locus_evidence` | What the genome view shows at a region, as data: features, variants, and support. |

Each tool works by workflow-neutral convention: tables, logs, summaries, and feature evidence come from the manifest and the run directory, and `locus_evidence` from what a workflow's genome views already declare. The per-vote evidence in [later.md](../../later.md#per-vote-evidence-and-per-locus-overrides) makes `locus_evidence` much more useful for unresolved loci.

`results.md` and the README are also offered as MCP resources, and a few documented questions, such as working through a review list, as MCP prompts.

### Compact answers

The assistant's context is small and costly. Every tool answers with counts before rows, the columns asked for, and a stated total and truncation; logs and alignments come in pages and windows. A question answered by grouping 10,000 rows returns a dozen counts.

### Prepared evidence

The server computes no value of its own: it calls GenoPilot's readers and comparisons and reads what GenoPilot has prepared. Evidence the assistant needs at scale is prepared ahead in one pinned support request that the researcher starts in the TUI, with its own provenance. For annotation transfer this extends the [sequence comparison](../completed/annotation-sequence-comparison/concept.md), which today prepares one requested pair at a time, to the CDS and protein comparisons of every primary copy on the review list. Genomic DNA stays on demand within its memory budget, and needs the [cohort-scale calibration](../../later.md#annotation-sequence-follow-up) before any batch. Unmapped genes have no comparison; finding them is the [missing-locus investigation](../../later.md#annotation-sequence-follow-up). A feature without prepared evidence is reported as such, never compared on the fly.

### Proposed decisions

A later step lets the assistant draft decisions, starting with review verdicts, never the decision itself. A verdict proposal uses the verdicts and notes of the [annotation review decision](../annotation-review-decision/concept.md) and cites the evidence its checklist names. The review form shows proposed verdicts as AI-proposed, like adopted ones, and they take effect only when the researcher saves them. The saved decision records each verdict's origin and the model that proposed it. This keeps the rule that ambiguities are never resolved silently and makes the assistant's part auditable.

### Privacy

Everything a tool returns reaches the assistant's provider. Paths, isolate names, and unpublished accessions are handled as in the [run export's privacy review](../run-export/concept.md#privacy-review): the server replaces path prefixes with placeholders, and the researcher is told before first use that names and accessions are sent as they are. Restricted data belongs with a local model.

### Citing AI-assisted review

When a run holds AI-proposed verdicts, its citation adds a methods sentence naming the model and what it was used for.

## Decisions

- **Protocol.** MCP over stdio, because current desktop assistant apps and local-model clients start local stdio servers. Read-only first; proposals later.
- **Read-only server.** The server starts no workflow and writes nothing. Heavy evidence is prepared by the researcher's explicit request in the TUI.
- **Implementation.** The official TypeScript SDK as a new runtime dependency, or a small JSON-RPC handler over stdio on Node built-ins. Decide at the kickoff.
- **Shared code.** The server reuses run discovery, result loading, run and gene comparison, and sequence evidence readers, and after the [workflow modules](../workflow-modules/concept.md) each module's result reader. It computes no value of its own.

## Open questions

- Should a non-interactive CLI (`genopilot run show --json`) come first, with the server on top of it, so scripts benefit too?
- Which runs may the server see: all discovered runs, or only those the researcher marks?
- Is a genome-view image (`snapshot`) worth adding for models that read images, given that the browser view runs only while GenoPilot leads it?
- How does a proposal reach the TUI: a file in `decisions/proposals/`, or only through the server?
- Comparing runs whose references carry different annotations needs an identifier crosswalk, such as a gene's current and earlier locus tags. Is it worth recording one, and who owns it?

## Work

See the [ordered tasks](tasks.md).

## Acceptance

A researcher adds GenoPilot to an assistant app once and asks it about any run. Every answer rests on values and documentation the assistant can name, nothing in the run changes, and nothing leaves the machine that the researcher was not told about.
