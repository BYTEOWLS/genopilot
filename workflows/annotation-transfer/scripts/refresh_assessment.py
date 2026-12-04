"""Guard explicit assessment refreshes and record unchanged source checksums."""

import argparse
import json
from pathlib import Path
import shutil
import sys
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "shared" / "scripts"))
from provenance import canonical_json_checksum, sha256_file, utc_now_iso, write_json

sys.path.insert(0, str(Path(__file__).resolve().parent))
from collect_run_provenance import checksum_record, relevant_configuration

PENDING = Path("results/.assessment-refresh.pending")
COMPLETION = Path("provenance/assessment-refresh.json")
SOURCES = (
    "config.yaml", "resolved/reference.fasta", "resolved/reference.gff3", "resolved/target.fasta",
    "results/input-validation.json", "results/validation.json",
    "results/annotation/lifton.raw.gff3", "results/annotation/lifton_output", "results/sequences",
)
OUTPUTS = (
    "results/summary.json", "results/metrics.json", "results/feature-transfer.tsv",
    "results/target-unresolved.bed", "artifacts.yaml", "provenance/run.json",
    "citation/CITATION.md", "citation/references.bib", "citation/references.ris",
)


def source_checksums() -> dict:
    files = []
    for name in SOURCES:
        path = Path(name)
        if not path.exists():
            raise ValueError(f"Required retained evidence is missing: {path}")
        files.extend(sorted(p for p in path.rglob("*") if p.is_file()) if path.is_dir() else [path])
    return {str(path): sha256_file(path) for path in files}


def begin(config: dict) -> None:
    # Read the previous producer's index before this refresh replaces it.
    artifacts = json.loads(Path("artifacts.yaml").read_text())
    if artifacts.get("schema_version") != 1:
        raise ValueError("Retained artifact index is incompatible.")
    by_path = {entry["path"]: entry for entry in artifacts["artifacts"]}
    for name in SOURCES:
        if name == "config.yaml":
            continue
        entry = by_path.get(name)
        if not entry or entry["checksum"] != checksum_record(Path(name))[0]:
            raise ValueError(f"Retained evidence is missing or differs from its recorded checksum: {name}")
        expected = canonical_json_checksum(relevant_configuration(config, entry["stage"]))
        if entry.get("configuration_checksum") != expected:
            raise ValueError(f"Saved configuration is incompatible with retained evidence: {name}")
    index = json.loads(Path("results/sequences/index.json").read_text())
    if index.get("schema_version") != 1 or index.get("status") not in {"ready", "unavailable"}:
        raise ValueError("Retained sequence evidence is incompatible; refresh cannot run extraction.")
    if index["status"] == "ready":
        for entry in index["genes"]:
            path = Path("results/sequences") / entry["path"]
            if not path.resolve().is_relative_to(Path("results/sequences").resolve()) or not path.is_file():
                raise ValueError("Required retained gene sequence evidence is missing or unsafe.")
    record = {
        "schema_version": 1,
        "assessment_schema_version": 1,
        "attempt": uuid.uuid4().hex,
        "started_at": utc_now_iso(),
        "source_checksums": source_checksums(),
        "configuration_checksum": canonical_json_checksum(config),
    }
    # Preserve earlier derived reports/logs, including partial attempts, before replacing them.
    previous = {}
    archive = Path("logs/assessment-refresh") / record["attempt"] / "previous"
    for name in (*OUTPUTS, str(COMPLETION), "logs/summarize-results.log", "logs/record-provenance.log", "logs/write-citation.log"):
        source = Path(name)
        if source.is_file():
            destination = archive / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
            previous[name] = {"path": str(destination), "sha256": sha256_file(destination)}
    record["previous_files"] = previous
    # Keep an immutable request for every retry; the marker blocks stale/mixed results.
    write_json(Path("logs/assessment-refresh") / (record["attempt"] + ".json"), record)
    write_json(PENDING, record)


def finish() -> None:
    request = json.loads(PENDING.read_text())
    if request["source_checksums"] != source_checksums():
        raise ValueError("Retained source evidence changed during refresh; results are not verified.")
    summary = json.loads(Path("results/summary.json").read_text())
    if summary.get("schema_version") != 1:
        raise ValueError("Refresh did not produce the supported assessment contract.")
    write_json(COMPLETION, {
        **request,
        "origin": "generated",
        "completed_at": utc_now_iso(),
        "output_checksums": {name: sha256_file(Path(name)) for name in OUTPUTS},
        "implementation_checksums": {
            name: sha256_file(Path(__file__).with_name(name))
            for name in ("collect_transfer_metrics.py", "execution_health.py", "protein_assessment.py", "refresh_assessment.py")
        },
    })
    PENDING.unlink()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("begin", "finish"))
    parser.add_argument("--config-json")
    args = parser.parse_args()
    if args.stage == "begin":
        if args.config_json is None:
            parser.error("begin requires --config-json from the saved Snakemake configuration")
        begin(json.loads(args.config_json))
    else:
        finish()


if __name__ == "__main__":
    main()
