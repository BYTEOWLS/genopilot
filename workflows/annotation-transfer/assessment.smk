"""Explicit assessment-only refresh; no resolution, transfer, validation, or extraction rules.

Use the run's saved config and --forcerun begin_assessment_refresh
summarize_annotation_transfer. Missing retained evidence is an error, never an
invitation to recompute upstream work. See results.md for the direct command.
"""

import json
import shlex
import sys
from pathlib import Path

configfile: "config.yaml"

WORKFLOW_DIR = Path(workflow.basedir)
RULES_DIR = WORKFLOW_DIR / "rules"
SCRIPTS_DIR = WORKFLOW_DIR / "scripts"
ENVS_DIR = WORKFLOW_DIR / "envs"
SCRIPTS_DIR_SH = shlex.quote(str(SCRIPTS_DIR))
SHARED_DIR = WORKFLOW_DIR.parent / "shared"
PYTHON_SH = shlex.quote(sys.executable)
ASSESSMENT_REFRESH_INPUT = ["results/.assessment-refresh.pending"]

rule assessment_refresh:
    default_target: True
    input:
        "provenance/assessment-refresh.json",

def _refresh_config_args(wildcards):
    return shlex.quote(json.dumps(config, sort_keys=True, separators=(",", ":")))


rule begin_assessment_refresh:
    input:
        "config.yaml",
        "resolved/reference.fasta",
        "resolved/reference.gff3",
        "resolved/target.fasta",
        "results/input-validation.json",
        "results/validation.json",
        "results/annotation/lifton.raw.gff3",
        "results/annotation/lifton_output",
        "results/sequences/index.json",
        "results/sequences/commands.json",
    output:
        "results/.assessment-refresh.pending",
    log:
        "logs/assessment-refresh-begin.log",
    params:
        config_json=_refresh_config_args,
    shell:
        "{PYTHON_SH} {SCRIPTS_DIR_SH}/refresh_assessment.py begin --config-json {params.config_json} >> {log} 2>&1"

include: str(RULES_DIR / "summarize_results.smk")
include: str(RULES_DIR / "record_provenance.smk")
include: str(SHARED_DIR / "rules" / "write_citation.smk")

rule finish_assessment_refresh:
    input:
        "results/.assessment-refresh.pending",
        "results/summary.json",
        "results/metrics.json",
        "results/feature-transfer.tsv",
        "results/target-unresolved.bed",
        "artifacts.yaml",
        "provenance/run.json",
        "citation/CITATION.md",
        "citation/references.bib",
        "citation/references.ris",
    output:
        "provenance/assessment-refresh.json",
    log:
        "logs/assessment-refresh-finish.log",
    shell:
        "{PYTHON_SH} {SCRIPTS_DIR_SH}/refresh_assessment.py finish >> {log} 2>&1"
