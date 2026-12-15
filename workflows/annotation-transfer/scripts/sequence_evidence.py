#!/usr/bin/env python3
"""Extract annotation sequences with gffread; pairwise alignments are on demand.

Only the standard library is used here. gffread and Parasail's CLI run as
external, pinned tools; opening the TUI never computes an alignment.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from collect_transfer_metrics import (  # noqa: E402
    build_detail_rows, parse_reported_features, read_gff3_features,
    read_selected_feature_types, top_level_features, parse_run_manifest,
    parse_completeness, verify_authoritative_reports,
)

# Shared I/O does not execute external tools.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "shared"))
from sequence_io import genomic_sequence, read_fasta, sequence_record, write_json


def pending_comparison(reference: dict, target: dict) -> dict:
    available = reference["status"] == "ready" and target["status"] == "ready"
    return {
        "reference": reference, "target": target,
        "status": "pending" if available else "unavailable",
        "reason": "Prepare this selected comparison on demand." if available else "A sequence is unavailable; see its diagnostic.",
    }


def read_gff(path: Path) -> list[dict]:
    records = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line == "##FASTA":
            break
        if not line or line.startswith("#"):
            continue
        columns = line.split("\t")
        if len(columns) != 9:
            raise ValueError(f"malformed GFF3 record in {path}")
        attrs = {}
        for item in columns[8].split(";"):
            key, sep, value = item.partition("=")
            if sep:
                attrs[key] = value
        records.append({
            "id": attrs.get("ID", ""), "parents": attrs.get("Parent", "").split(","),
            "type": columns[2], "seqid": columns[0], "start": int(columns[3]),
            "end": int(columns[4]), "strand": columns[6], "phase": columns[7], "attrs": attrs,
        })
    return records


def transcript_models(records: list[dict]) -> dict[str, dict]:
    """Retain transcript records even when their CDS is absent or was lost."""
    by_id = {record["id"]: record for record in records if record["id"]}
    cds: dict[str, list[dict]] = {}
    candidates = set()
    for record in records:
        if record["type"] in {"CDS", "exon"}:
            candidates.update(parent for parent in record["parents"] if parent)
        if record["type"] == "transcript" or record["type"].endswith(("RNA", "_transcript")):
            candidates.add(record["id"])
        if record["type"] == "CDS":
            for parent in record["parents"]:
                cds.setdefault(parent, []).append(record)
    models = {}
    for tid, record in by_id.items():
        if tid not in candidates:
            continue
        segments = cds.get(tid, [])
        roots = {tid} if not any(record["parents"]) else set()
        pending = list(record["parents"])
        seen = set()
        while pending:
            parent = pending.pop()
            if parent in seen or parent not in by_id:
                continue
            seen.add(parent)
            ancestor = by_id[parent]
            if not any(ancestor["parents"]):
                roots.add(parent)
            pending.extend(p for p in ancestor["parents"] if p)
        models[tid] = {**record, "gene_ids": sorted(roots), "cds": segments, "ancestor_attrs": [by_id[parent]["attrs"] for parent in seen]}
    return models


def contig_matches(reference: list[dict], target: list[dict], rows: list[dict]) -> dict:
    by_alias: dict[str, set[str]] = {}
    for contig in target:
        for name in {contig["id"], *contig["aliases"]}:
            by_alias.setdefault(name, set()).add(contig["id"])
    by_reference: dict[str, dict[str, int]] = {}
    for row in rows:
        if row["status"] == "mapped":
            counts = by_reference.setdefault(row["reference_seqid"], {})
            key = row["target_seqid"]
            counts[key] = counts.get(key, 0) + 1
    matches = {}
    for ref in reference:
        candidates: dict[str, str] = {}
        for name in {ref["id"], *ref["aliases"]}:
            for seqid in by_alias.get(name, set()):
                candidates[seqid] = "identifier-or-header-alias"
        placements = by_reference.get(ref["id"], {})
        total = sum(placements.values())
        for seqid, count in placements.items():
            if count >= 2 and count / total >= 0.9:
                candidates[seqid] = "transferred-gene-placements"
        matches[ref["id"]] = [{"target": key, "origin": origin} for key, origin in sorted(candidates.items())]
    return matches


def extract(role: str, gff: Path, fasta: Path, output: Path, commands: list, run=subprocess.run) -> dict:
    prefix = output / role
    argv = [
        "gffread", str(gff), "-g", str(fasta), "-E", "-P", "-S",
        "-w", str(prefix.with_suffix(".transcripts.fna")),
        "-x", str(prefix.with_suffix(".cds.fna")),
        "-y", str(prefix.with_suffix(".proteins.faa")),
        "-o", str(prefix.with_suffix(".coding-status.gff3")),
    ]
    commands.append({"argv": argv})
    run(argv, check=True)
    return {
        mode: read_fasta(prefix.with_suffix(suffix))[0]
        for mode, suffix in (("cds", ".cds.fna"), ("protein", ".proteins.faa"), ("transcript", ".transcripts.fna"))
    }


def translation_diagnostic(model: dict, cds: dict, protein: dict) -> dict:
    attrs = [model["attrs"], *model.get("ancestor_attrs", []), *(part["attrs"] for part in model["cds"])]
    unsupported = model.get("unsupported_contig", False) or any(a.get("transl_table", "1") != "1" or "transl_except" in a or "exception" in a for a in attrs)
    sequence = cds.get("sequence", "").upper()
    first_phase = sorted(model["cds"], key=lambda part: part["start"], reverse=model["strand"] == "-")[0]["phase"] if model["cds"] else "not-applicable"
    return {
        "has_cds": bool(model["cds"]),
        "unsupported_translation": unsupported, "starting_phase": first_phase,
        "annotated_cds_length": sum(part["end"] - part["start"] + 1 for part in model["cds"]),
        "exported_cds_length": len(sequence),
        "start": ("present" if first_phase == "0" and sequence.startswith("ATG") else "missing-or-partial") if model["cds"] else "not-applicable",
        "stop": ("present" if sequence and len(sequence) % 3 == 0 and sequence[-3:] in {"TAA", "TAG", "TGA"} else "missing-or-partial") if model["cds"] else "not-applicable",
        # gffread omits the terminal stop, so every exported * is internal.
        "internal_stops": protein.get("sequence", "").count("*"),
    }


def prepare(output: Path, run=subprocess.run) -> None:
    output.mkdir(parents=True, exist_ok=True)
    commands: list = []
    versions = {}
    version = run(["gffread", "--version"], check=False, capture_output=True, text=True)
    print(version.stdout + version.stderr, end="")
    version.check_returncode()
    versions["gffread"] = {"version": (version.stdout or version.stderr).strip(), "source": "executable"}
    validation = json.loads(Path("results/validation.json").read_text())
    if validation["status"] != "passed":
        write_json(output / "index.json", {"schema_version": 1, "status": "unavailable", "reason": "Transferred annotation failed structural validation.", "genes": [], "tool_versions": versions})
        write_json(output / "commands.json", {"commands": commands})
        return
    reference, reference_contigs = read_fasta(Path("resolved/reference.fasta"))
    target, target_contigs = read_fasta(Path("resolved/target.fasta"))
    # Mapping evidence is independent of the review threshold/report. Reuse the
    # canonical ID/copy checks without making sequence work depend on a report rerun.
    diagnostics = Path("results/annotation/lifton_output")
    selected_types = read_selected_feature_types(diagnostics / "intermediate_files/auto_feature_types.txt")
    ref_features = read_gff3_features(Path("resolved/reference.gff3"))
    dest_features = read_gff3_features(Path("results/annotation/lifton.raw.gff3"))
    references = top_level_features(ref_features, Path("resolved/reference.gff3"), selected_types)
    targets = top_level_features(dest_features, Path("results/annotation/lifton.raw.gff3"), selected_types | {"gene"})
    mapped = parse_reported_features(diagnostics / "stats/mapped_feature.txt", mapped=True)
    unmapped = parse_reported_features(diagnostics / "stats/unmapped_features.txt", mapped=False)
    _, manifest_counts = parse_run_manifest(diagnostics / "run_manifest.json")
    verify_authoritative_reports(
        references, targets, mapped, unmapped,
        parse_reported_features(diagnostics / "stats/extra_copy_features.txt", mapped=True),
        parse_completeness(diagnostics / "stats/completeness_by_feature_type.txt"), manifest_counts,
    )
    rows = build_detail_rows(references, targets, dest_features, mapped, unmapped, {}, 0)
    rows = [{key: str(value) for key, value in row.items()} for row in rows]
    del ref_features, dest_features
    suggestions = contig_matches(reference_contigs, target_contigs, rows)
    ref_records = read_gff(Path("resolved/reference.gff3"))
    target_records = read_gff(Path("results/annotation/lifton.raw.gff3"))
    ref_models, target_models = transcript_models(ref_records), transcript_models(target_records)
    del ref_records, target_records
    for models, contigs in ((ref_models, reference_contigs), (target_models, target_contigs)):
        unsupported_contigs = {contig["id"] for contig in contigs if contig["unsupported_translation"]}
        for model in models.values():
            model["unsupported_contig"] = model["seqid"] in unsupported_contigs
    ref_exports = extract("reference", Path("resolved/reference.gff3"), Path("resolved/reference.fasta"), output, commands, run)
    target_exports = extract("target", Path("results/annotation/lifton.raw.gff3"), Path("resolved/target.fasta"), output, commands, run)
    ref_by_gene: dict[str, list[dict]] = {}
    target_by_gene: dict[str, list[dict]] = {}
    for model in ref_models.values():
        for gene_id in model["gene_ids"]:
            ref_by_gene.setdefault(gene_id, []).append(model)
    for model in target_models.values():
        for gene_id in model["gene_ids"]:
            target_by_gene.setdefault(gene_id, []).append(model)
    entries = []
    grouped: dict[str, list[dict]] = {}
    for row in rows:
        if row["protein_category"] or any(model["cds"] for model in ref_by_gene.get(row["reference_id"], [])):
            grouped.setdefault(row["reference_id"], []).append(row)
    for gene_id, copies in grouped.items():
        first = copies[0]
        span = {"seqid": first["reference_seqid"], "start": int(first["reference_start"]), "end": int(first["reference_end"]), "strand": first["reference_strand"]}
        ref_genomic = genomic_sequence(reference, span)
        options = []
        for row in copies:
            target_span = None if not row["target_id"] else {
                "seqid": row["target_seqid"], "start": int(row["target_start"]), "end": int(row["target_end"]), "strand": row["target_strand"],
            }
            target_genomic = genomic_sequence(target, target_span) if target_span else {"status": "unavailable", "reason": "Gene was not transferred. Choose a target contig for unverified genomic inspection."}
            genomic = pending_comparison(ref_genomic, target_genomic)
            models = ref_by_gene.get(gene_id, [])
            available_targets = {model["id"]: model for model in target_by_gene.get(row["target_id"], [])}
            pairs = []
            used = set()
            for model in models:
                candidate = model["id"] if row["copy_number"] == "0" else f'{model["id"]}_{row["copy_number"]}'
                dest = available_targets.get(candidate)
                if dest:
                    used.add(candidate)
                pairs.append((model, dest))
            # Unmatched target transcripts remain visible, never paired by order.
            pairs.extend((None, model) for key, model in available_targets.items() if key not in used)
            if not pairs:
                pairs = [(None, None)]
            for model, dest in pairs:
                tid = model["id"] if model else ""
                target_tid = dest["id"] if dest else ""
                ref_cds = sequence_record(ref_exports["cds"].get(tid))
                dest_cds = sequence_record(target_exports["cds"].get(target_tid))
                ref_protein = sequence_record(ref_exports["protein"].get(tid))
                dest_protein = sequence_record(target_exports["protein"].get(target_tid))
                for transcript, coding, protein in ((model, ref_cds, ref_protein), (dest, dest_cds, dest_protein)):
                    if transcript is not None and not transcript["cds"]:
                        # Keep transcript identity and exports; absent CDS is evidence, not an absent transcript.
                        for record in (coding, protein):
                            record.clear()
                            record.update({"status": "unavailable", "reason": "Transcript is present but has no annotated CDS."})
                diagnostics = {
                    "reference": translation_diagnostic(model, ref_cds, ref_protein) if model else None,
                    "target": translation_diagnostic(dest, dest_cds, dest_protein) if dest else None,
                }
                for name, record in (("reference", ref_protein), ("target", dest_protein)):
                    if diagnostics[name] and diagnostics[name]["stop"] == "present" and record["status"] == "ready":
                        # gffread omits the terminal stop, even after an internal stop.
                        record["sequence"] += "*"
                    if diagnostics[name] and diagnostics[name]["unsupported_translation"]:
                        record.clear()
                        record.update({"status": "unavailable", "reason": "Alternative genetic code or exceptional translation is unsupported."})
                options.append({
                    "reference_transcript": tid, "target_transcript": target_tid, "target_id": row["target_id"],
                    "copy_number": int(row["copy_number"]), "diagnostics": diagnostics,
                    "transcript_lengths": {"reference": len(ref_exports["transcript"][tid]) if tid in ref_exports["transcript"] else None, "target": len(target_exports["transcript"][target_tid]) if target_tid in target_exports["transcript"] else None},
                    "comparisons": {"genomic": genomic, "cds": pending_comparison(ref_cds, dest_cds), "protein": pending_comparison(ref_protein, dest_protein)},
                })
        filename = hashlib.sha256(gene_id.encode()).hexdigest() + ".json"
        write_json(output / "genes" / filename, {"reference_id": gene_id, "reference_span": span, "contig_suggestions": suggestions.get(span["seqid"], []), "options": options})
        entries.append({"reference_id": gene_id, "path": "genes/" + filename})
    write_json(output / "commands.json", {"commands": commands})
    write_json(output / "index.json", {
        "schema_version": 1, "status": "ready", "genetic_code": "standard",
        "tool_versions": versions, "reference_contigs": reference_contigs, "target_contigs": target_contigs, "genes": entries,
    })


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    prepare(args.output)


if __name__ == "__main__":
    main()
