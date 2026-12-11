#!/usr/bin/env python3
"""Write the annotation-transfer artifact index and run provenance records.

Runs last, after the scientific summary, so direct workflow execution has
the same provenance contract as TUI-driven execution:

  --artifacts   every artifact of the run with its checksum, size, stage,
                and origin, plus the workflow, its manifest checksum, and the
                effective configuration's checksum (JSON, which is valid YAML)
  --provenance  the run and its effective configuration, requested and
                effective resources, the command of every stage, configured
                and observed tool versions, and the provenance of the resolved
                reference and target inputs, and the checksums of the scripts
                that computed the assessment

Only Python's standard library is used by the implementation and its tests.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

SHARED_SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "shared" / "scripts"
sys.path.insert(0, str(SHARED_SCRIPTS_DIR))

from provenance import (  # noqa: E402
    CHECKSUM_ALGORITHM,
    SHARED_ENVS_DIR,
    canonical_json_checksum,
    configured_tool_versions,
    read_json,
    sha256_file,
    utc_now_iso,
    write_json,
)

SCHEMA_VERSION = 1
# This workflow's rule environments; with the shared ones they hold every pin it records.
ENVS_DIRS = [Path(__file__).resolve().parent.parent / "envs", SHARED_ENVS_DIR]
# The scripts that compute the assessment; runs are comparable only when these are equal.
ASSESSMENT_SCRIPTS = ("collect_transfer_metrics.py", "execution_health.py", "protein_assessment.py")


def assessment_implementation_checksums() -> dict[str, str]:
    directory = Path(__file__).resolve().parent
    return {name: sha256_file(directory / name) for name in ASSESSMENT_SCRIPTS}


def sha256_directory(path: Path) -> tuple[str, int, int]:
    """Hash relative names and bytes so a directory is one verifiable artifact."""
    digest = hashlib.sha256()
    file_count = 0
    size = 0
    for child in sorted(item for item in path.rglob("*") if item.is_file()):
        relative = child.relative_to(path).as_posix().encode("utf-8")
        digest.update(len(relative).to_bytes(8, "big"))
        digest.update(relative)
        child_size = child.stat().st_size
        digest.update(child_size.to_bytes(8, "big"))
        with child.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        file_count += 1
        size += child_size
    return digest.hexdigest(), file_count, size


def checksum_record(path: Path) -> tuple[dict[str, str], dict[str, int]]:
    if path.is_dir():
        value, file_count, size = sha256_directory(path)
        return (
            {"algorithm": CHECKSUM_ALGORITHM, "value": value},
            {"file_count": file_count, "size_bytes": size},
        )
    return (
        {"algorithm": CHECKSUM_ALGORITHM, "value": sha256_file(path)},
        {"size_bytes": path.stat().st_size},
    )


def artifact_record(
    artifact_id: str,
    path: Path,
    artifact_type: str,
    stage: str,
    origin: str,
    source_provenance: str | None = None,
) -> dict:
    checksum, measurements = checksum_record(path)
    record = {
        "id": artifact_id,
        "path": path.as_posix(),
        "type": artifact_type,
        "stage": stage,
        "origin": origin,
        "checksum": checksum,
        "modified_at": datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat().replace(
            "+00:00", "Z"
        ),
        **measurements,
    }
    if source_provenance:
        record["source_provenance"] = source_provenance
    return record


def observed_tool_versions(run: Callable[..., subprocess.CompletedProcess] = subprocess.run) -> dict:
    versions: dict[str, dict[str, str]] = {
        "python": {"version": platform.python_version(), "source": "runtime"}
    }
    for package in ("lifton", "parasail"):
        try:
            versions[package] = {"version": importlib.metadata.version(package), "source": "installed-package"}
        except importlib.metadata.PackageNotFoundError:
            versions[package] = {"status": "unavailable", "reason": "package metadata not found"}
    for binary in ("miniprot", "minimap2"):
        try:
            result = run([binary, "--version"], check=True, capture_output=True, text=True)
            text = (result.stdout or result.stderr).strip().splitlines()[0]
            versions[binary] = {"version": text, "source": "executable"}
        except (FileNotFoundError, subprocess.CalledProcessError, IndexError):
            versions[binary] = {"status": "unavailable", "reason": "version command failed"}
    return versions


def relevant_configuration(config: dict, stage: str) -> dict:
    common = {
        "schema_version": config["schema_version"],
        "workflow_id": config["workflow_id"],
        "workflow_version": config["workflow_version"],
    }
    if stage == "resolve-inputs":
        return {**common, "inputs": config["inputs"], "output_root": config["run"]["output_root"]}
    if stage in {"validate-inputs", "transfer-annotation"}:
        value = {**common, "inputs": config["inputs"]}
        if stage == "transfer-annotation":
            value.update({"lifton": config["lifton"], "effective_cpus": config["resources"]["effective_cpus"]})
        return value
    if stage in {"validate-annotation", "sequence-evidence"}:
        return common
    return config


def producer_record(config: dict, stage: str, snakemake_python_version: str) -> dict:
    # Rules without their own Conda environment run on Snakemake's interpreter, which the
    # managed tooling pins; the rule environments pin the `python` of the others.
    stage_tools = {
        "resolve-inputs": ["snakemake-python"],
        "validate-inputs": ["snakemake-python"],
        "transfer-annotation": ["lifton", "miniprot", "minimap2", "parasail-python"],
        "validate-annotation": ["snakemake-python"],
        "sequence-evidence": ["gffread", "python"],
        "summarize-results": ["snakemake-python"],
        "record-provenance": ["python"],
    }
    versions = {**configured_tool_versions(ENVS_DIRS), "snakemake-python": snakemake_python_version}
    return {
        "workflow": {"id": config["workflow_id"], "version": config["workflow_version"]},
        "tools": {name: versions[name] for name in stage_tools[stage]},
    }


def build_artifacts(config: dict, snakemake_python_version: str) -> list[dict]:
    input_specs = [
        ("resolved-reference-fasta", Path("resolved/reference.fasta"), "fasta", "provenance/reference.fasta.json"),
        ("resolved-reference-gff3", Path("resolved/reference.gff3"), "gff3", "provenance/reference.gff3.json"),
        ("resolved-target-fasta", Path("resolved/target.fasta"), "fasta", "provenance/target.fasta.json"),
    ]
    artifacts: list[dict] = []
    for artifact_id, path, artifact_type, provenance_path in input_specs:
        source = read_json(Path(provenance_path))
        artifacts.append(
            artifact_record(
                artifact_id,
                path,
                artifact_type,
                "resolve-inputs",
                source["origin"],
                provenance_path,
            )
        )

    generated = [
        ("input-validation", "results/input-validation.json", "json", "validate-inputs"),
        ("raw-gff3", "results/annotation/lifton.raw.gff3", "gff3", "transfer-annotation"),
        ("lifton-diagnostics", "results/annotation/lifton_output", "directory", "transfer-annotation"),
        ("annotation-validation", "results/validation.json", "json", "validate-annotation"),
        ("sequence-evidence", "results/sequences", "directory", "sequence-evidence"),
        ("sequence-evidence-log", "logs/sequence-evidence.log", "log", "sequence-evidence"),
        ("sequence-evidence-benchmark", "logs/sequence-evidence.benchmark.tsv", "tsv", "sequence-evidence"),
        ("feature-transfer", "results/feature-transfer.tsv", "tsv", "summarize-results"),
        ("transfer-metrics", "results/metrics.json", "json", "summarize-results"),
        ("completion-summary", "results/summary.json", "json", "summarize-results"),
        ("target-unresolved-bases", "results/target-unresolved.bed", "bed", "summarize-results"),
        ("resolve-reference-log", "logs/resolve-reference.log", "log", "resolve-inputs"),
        ("resolve-target-log", "logs/resolve-target.log", "log", "resolve-inputs"),
        ("validate-inputs-log", "logs/validate-inputs.log", "log", "validate-inputs"),
        ("transfer-annotation-log", "logs/transfer-annotation.log", "log", "transfer-annotation"),
        ("transfer-annotation-benchmark", "logs/transfer-annotation.benchmark.tsv", "tsv", "transfer-annotation"),
        ("validate-annotation-log", "logs/validate-annotation.log", "log", "validate-annotation"),
        ("summarize-results-log", "logs/summarize-results.log", "log", "summarize-results"),
        ("record-provenance-log", "logs/record-provenance.log", "log", "record-provenance"),
    ]
    for role in ("reference", "target"):
        index_path = f"resolved/{role}.fasta.fai"
        if Path(index_path).is_file():
            generated.append((f"{role}-fasta-index", index_path, "tsv", "sequence-evidence"))
    for artifact_id, path_text, artifact_type, stage in generated:
        artifacts.append(
            artifact_record(artifact_id, Path(path_text), artifact_type, stage, "generated")
        )
    for record in artifacts:
        stage = record["stage"]
        record["configuration_checksum"] = canonical_json_checksum(
            relevant_configuration(config, stage)
        )
        record["producer"] = producer_record(config, stage, snakemake_python_version)
    return artifacts


def _resolve_command(config: dict, role: str, snakemake_python_executable: str) -> dict:
    source = config["inputs"][role]
    argv = [
        snakemake_python_executable,
        str(SHARED_SCRIPTS_DIR / "resolve_input.py"),
        "--role",
        role,
        "--input-json",
        json.dumps(source, sort_keys=True),
        "--output-root",
        config["run"]["output_root"],
        "--fasta-destination",
        f"resolved/{role}.fasta",
        "--fasta-provenance",
        f"provenance/{role}.fasta.json",
    ]
    if role == "reference":
        argv += [
            "--gff3-destination",
            "resolved/reference.gff3",
            "--gff3-provenance",
            "provenance/reference.gff3.json",
        ]
    return {"rule": f"resolve_{role}", "argv": argv}


def build_commands(config: dict, snakemake_python_executable: str) -> list[dict]:
    return [
        _resolve_command(config, "reference", snakemake_python_executable),
        _resolve_command(config, "target", snakemake_python_executable),
        {
            "rule": "validate_inputs",
            "argv": [
                "python3",
                "validate_inputs.py",
                "--reference-fasta",
                "resolved/reference.fasta",
                "--reference-gff3",
                "resolved/reference.gff3",
                "--target-fasta",
                "resolved/target.fasta",
                "--output",
                "results/input-validation.json",
            ],
        },
        {
            "rule": "transfer_annotation",
            "argv": [
                "lifton",
                "resolved/target.fasta",
                "resolved/reference.fasta",
                "-g",
                "resolved/reference.gff3",
                "-o",
                "results/annotation/lifton.raw.gff3",
                "-t",
                str(config["resources"]["effective_cpus"]),
            ],
        },
        {
            "rule": "validate_annotation",
            "argv": [
                "python3",
                "validate_annotation.py",
                "--gff3",
                "results/annotation/lifton.raw.gff3",
                "--output",
                "results/validation.json",
            ],
        },
        {"rule": "prepare_sequence_evidence", "argv": ["python3", "sequence_evidence.py", "--output", "results/sequences"]},
        *({"rule": "prepare_sequence_evidence", **command} for command in read_json(Path("results/sequences/commands.json"))["commands"]),
        {
            "rule": "summarize_annotation_transfer",
            "argv": [
                "python3",
                "collect_transfer_metrics.py",
                "--reference-gff3",
                "resolved/reference.gff3",
                "--raw-gff3",
                "results/annotation/lifton.raw.gff3",
                "--validation",
                "results/validation.json",
                "--target-fasta",
                "resolved/target.fasta",
                "--minimum-protein-identity",
                str(config["review"]["minimum_protein_identity"]),
                "--unresolved-bed",
                "results/target-unresolved.bed",
                "--diagnostics",
                "results/annotation/lifton_output",
                "--details",
                "results/feature-transfer.tsv",
                "--metrics",
                "results/metrics.json",
                "--summary",
                "results/summary.json",
                "--sequences",
                "results/sequences",
                "--workflow-id",
                config["workflow_id"],
                "--workflow-version",
                str(config["workflow_version"]),
                "--run-id",
                config["run"]["id"],
                "--run-created-at",
                config["run"]["created_at"],
                "--effective-cpus",
                str(config["resources"]["effective_cpus"]),
            ],
        },
    ]


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config-json", required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--manifest-schema-version", type=int, required=True)
    parser.add_argument("--snakemake-version", required=True)
    parser.add_argument("--snakemake-python-version", required=True)
    parser.add_argument("--snakemake-python-executable", required=True)
    parser.add_argument("--artifacts", type=Path, required=True)
    parser.add_argument("--provenance", type=Path, required=True)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    config = json.loads(args.config_json)
    generated_at = utc_now_iso()
    artifacts = build_artifacts(config, args.snakemake_python_version)
    manifest_checksum = {"algorithm": CHECKSUM_ALGORITHM, "value": sha256_file(args.manifest)}
    workflow = {
        "id": config["workflow_id"],
        "version": config["workflow_version"],
        "manifest_schema_version": args.manifest_schema_version,
        "manifest_checksum": manifest_checksum,
    }
    artifacts_payload = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": generated_at,
        "workflow": workflow,
        "effective_configuration_checksum": canonical_json_checksum(config),
        "artifacts": artifacts,
    }
    # JSON is deliberately used here: it is valid YAML while remaining writable and testable
    # with the standard library used by all shared workflow scripts.
    write_json(args.artifacts, artifacts_payload)

    input_provenance = {
        name: read_json(Path(f"provenance/{name}.json"))
        for name in ("reference.fasta", "reference.gff3", "target.fasta")
    }
    provenance_payload = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": generated_at,
        "workflow": workflow,
        # The GenoPilot that saved the configuration, so the run can be traced to a release.
        "genopilot": config["genopilot"],
        "run": config["run"],
        "effective_configuration": config,
        "resources": {
            "requested": {
                "cpu_mode": config["resources"]["cpu_mode"],
                **(
                    {"manual_limit": config["resources"]["manual_limit"]}
                    if "manual_limit" in config["resources"]
                    else {}
                ),
            },
            "effective_cpus": config["resources"]["effective_cpus"],
            "machine": config["resources"]["machine"],
            "benchmark": "logs/transfer-annotation.benchmark.tsv",
        },
        "commands": build_commands(config, args.snakemake_python_executable),
        "tool_versions": {
            "configured": configured_tool_versions(ENVS_DIRS),
            "observed": {
                **observed_tool_versions(),
                **read_json(Path("results/sequences/index.json"))["tool_versions"],
                "snakemake": {"version": args.snakemake_version, "source": "workflow-runtime"},
                "snakemake-python": {"version": args.snakemake_python_version, "source": "workflow-runtime"},
            },
        },
        "inputs": input_provenance,
        # Recorded by every assessment, fresh or refreshed, so runs can be compared.
        "assessment": {"implementation_checksums": assessment_implementation_checksums()},
        "artifact_index": {
            "path": args.artifacts.as_posix(),
            "checksum": {"algorithm": CHECKSUM_ALGORITHM, "value": sha256_file(args.artifacts)},
        },
    }
    write_json(args.provenance, provenance_payload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
