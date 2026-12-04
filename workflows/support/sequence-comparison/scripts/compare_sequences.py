#!/usr/bin/env python3
"""Compare exactly one transcript/copy pair and sequence type from saved evidence."""
import argparse
import json
from pathlib import Path
import subprocess

from sequence_alignment import alignment_policy, compare, observe_aligner
from sequence_io import checksum, write_json
from request_context import execution_context, support_fingerprint, verify_source


def prepare(decision_path: Path, output: Path, run=subprocess.run, snakemake_version: str | None = None) -> None:
    decision = json.loads(decision_path.read_text(encoding="utf-8"))
    source = verify_source(decision, checksum)
    gene = json.loads(source.read_text(encoding="utf-8"))
    if gene["reference_id"] != decision["reference_id"]:
        raise ValueError("The extracted evidence belongs to another reference gene.")
    option = gene["options"][decision["option_index"]]
    selected = option["comparisons"][decision["mode"]]
    commands = []
    version = observe_aligner(commands, run)
    context = execution_context(version["version"], decision["mode"], snakemake_version)
    comparison = compare(selected["reference"], selected["target"], decision["mode"] == "protein", commands, run)
    write_json(output, {
        "schema_version": 1, "evidence": "transferred-model", "decision": decision,
        "pair": {key: option[key] for key in ("reference_transcript", "target_transcript", "target_id", "copy_number")},
        "comparison": comparison, "alignment_policy": alignment_policy(),
    })
    write_json(output.with_name("provenance.json"), {
        "schema_version": 1, "origin": "generated", "decision": str(decision_path),
        "sources": [{"path": str(path), "sha256": checksum(path)} for path in (decision_path, source)],
        "support_sha256": support_fingerprint(),
        "artifact": {"path": str(output), "sha256": checksum(output)},
        "commands": commands, "tool_versions": {"parasail-aligner": version, **context["runtime_versions"]},
        "citation": context["citation"],
    })


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--decision", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--snakemake-version")
    args = parser.parse_args()
    prepare(args.decision, args.output, snakemake_version=args.snakemake_version)


if __name__ == "__main__":
    main()
