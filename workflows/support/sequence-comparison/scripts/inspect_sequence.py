#!/usr/bin/env python3
"""Build one application-saved same-coordinate inspection decision through Snakemake."""
import argparse
import json
import subprocess
from pathlib import Path

from sequence_alignment import alignment_policy, compare, observe_aligner
from sequence_io import checksum, genomic_sequence, read_fasta, write_json
from request_context import execution_context, support_fingerprint, verify_source


def inspect(decision_path: Path, output: Path, run=subprocess.run, snakemake_version: str | None = None) -> None:
    # Decisions are JSON-compatible YAML, saved and validated by the application.
    decision = json.loads(decision_path.read_text(encoding="utf-8"))
    source = verify_source(decision, checksum)
    gene = json.loads(source.read_text())
    if gene["reference_id"] != decision["reference_id"]:
        raise ValueError("The extracted evidence belongs to another reference gene.")
    span = gene["reference_span"]
    reference, _ = read_fasta(Path("resolved/reference.fasta"))
    target, _ = read_fasta(Path("resolved/target.fasta"))
    commands = []
    version = observe_aligner(commands, run)
    context = execution_context(version["version"], "unverified genomic", snakemake_version)
    comparison = compare(
        genomic_sequence(reference, span),
        genomic_sequence(target, {**span, "seqid": decision["target_contig"]}),
        False, commands, run,
    )
    write_json(output, {
        "schema_version": 1, "evidence": "same-coordinate-unverified", "decision": decision,
        "comparison": comparison, "alignment_policy": alignment_policy(),
    })
    sources = [decision_path, source, Path("resolved/reference.fasta"), Path("resolved/target.fasta")]
    write_json(output.with_name("provenance.json"), {
        "schema_version": 1, "origin": "generated", "decision": str(decision_path),
        "support_sha256": support_fingerprint(),
        "sources": [{"path": str(path), "sha256": checksum(path)} for path in sources],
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
    inspect(args.decision, args.output, snakemake_version=args.snakemake_version)


if __name__ == "__main__":
    main()
