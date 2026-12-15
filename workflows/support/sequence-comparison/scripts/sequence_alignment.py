"""Bounded global Parasail comparisons from saved support requests."""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "shared"))
from sequence_io import DNA_SETS

# Traceback uses quadratic memory/time: budget roughly 1 GiB for one pair.
MAX_ALIGNMENT_CELLS = 250_000_000
MAX_SEQUENCE_LENGTH = 250_000
ALIGNMENT_TIMEOUT_SECONDS = 120


def symbol_relation(left: str, right: str, protein: bool = False) -> str:
    # Case marks soft-masked repeats, not a different base.
    left, right = left.upper(), right.upper()
    if "-" in (left, right):
        return " "
    if not protein:
        a, b = DNA_SETS.get(left, set()), DNA_SETS.get(right, set())
        if left == right and left in "ACGT":
            return "|"
        return ":" if a & b else "."
    ambiguous = {"B": set("DN"), "Z": set("EQ"), "J": set("IL"), "X": set("ACDEFGHIKLMNPQRSTVWYOU")}
    if left == right and left not in ambiguous:
        return "|"
    return ":" if ambiguous.get(left, {left}) & ambiguous.get(right, {right}) else "."


def parse_alignment(path: Path, reference: str, target: str) -> tuple[str, str]:
    rows = {"reference": [], "target": []}
    for line in path.read_text().splitlines():
        found = re.match(r"^(reference|target)\s+\d+\s+([A-Z*\-]+)\s+\d+\s*$", line)
        if found:
            rows[found.group(1)].append(found.group(2))
    aligned = "".join(rows["reference"]), "".join(rows["target"])
    if aligned[0].replace("-", "") != reference or aligned[1].replace("-", "") != target:
        raise ValueError("Parasail did not preserve both input sequences in its global alignment")
    return aligned


def run_aligner(argv: list[str], run=subprocess.run, **kwargs):
    # The CLI treats readable stdin (including EOF on some platforms) as a third
    # input. Keep an empty pipe open while it runs, independent of Snakemake's stdin.
    read_fd, write_fd = os.pipe()
    with os.fdopen(read_fd, "rb") as reader, os.fdopen(write_fd, "wb"):
        return run(argv, stdin=reader, **kwargs)


def observe_aligner(commands: list, run=subprocess.run) -> dict:
    # The CLI exposes its library version through -v, not a standalone --version.
    with tempfile.TemporaryDirectory(prefix="genopilot-parasail-version-") as temporary:
        root = Path(temporary)
        fasta = root / "probe.fasta"
        fasta.write_text(">probe\nACGT\n", encoding="utf-8")
        argv = ["parasail_aligner", "-v", "-a", "nw_trace_scan_32", "-x", "-t", "1", "-f", str(fasta), "-q", str(fasta), "-m", "nuc44", "-O", "EMBOSS", "-g", str(root / "probe.txt")]
        commands.append({"argv": argv})
        result = run_aligner(argv, run=run, check=False, capture_output=True, text=True, timeout=ALIGNMENT_TIMEOUT_SECONDS)
        text = result.stdout + result.stderr
        print(text, end="")
        result.check_returncode()
        found = re.search(r"parasail version\s*:?\s*(\d+\.\d+\.\d+)", text)
        if not found:
            raise ValueError("Parasail did not report its observed library version")
        return {"version": found.group(1), "source": "executable"}


def compare(reference: dict, target: dict, protein: bool, commands: list, run=subprocess.run) -> dict:
    result = {"reference": reference, "target": target}
    if reference["status"] != "ready" or target["status"] != "ready":
        return {**result, "status": "unavailable", "reason": "A sequence is unavailable; see its diagnostic."}
    left, right = reference["sequence"], target["sequence"]
    if len(left) > MAX_SEQUENCE_LENGTH or len(right) > MAX_SEQUENCE_LENGTH:
        return {**result, "status": "unavailable", "reason": "Sequence exceeds the saved alignment length limit."}
    if left.upper() == right.upper():
        aligned = left, right
    elif len(left) * len(right) > MAX_ALIGNMENT_CELLS:
        return {**result, "status": "unavailable", "reason": "Pair exceeds the saved alignment cell budget."}
    else:
        with tempfile.TemporaryDirectory(prefix="genopilot-alignment-") as temporary:
            root = Path(temporary)
            # Score in capitals, and the protein matrix lacks J/O/U, so score them as X; the
            # original symbols, lowercase included, are restored afterwards.
            scoring = lambda value: re.sub("[JOU]", "X", value.upper()) if protein else value.upper()
            for name, sequence in (("reference", left), ("target", right)):
                (root / f"{name}.fasta").write_text(f">{name}\n{scoring(sequence)}\n", encoding="utf-8")
            argv = [
                "parasail_aligner", "-a", "nw_trace_scan_32", "-x", "-t", "1", "-r", "128MB",
                "-f", str(root / "reference.fasta"), "-q", str(root / "target.fasta"),
                "-m", "blosum62" if protein else "nuc44", "-o", "10", "-e", "1",
                "-O", "EMBOSS", "-g", str(root / "alignment.txt"),
            ]
            commands.append({"argv": argv, "reference_length": len(left), "target_length": len(right)})
            try:
                run_aligner(argv, run=run, check=True, timeout=ALIGNMENT_TIMEOUT_SECONDS)
            except subprocess.TimeoutExpired:
                return {**result, "status": "unavailable", "reason": "Alignment exceeded its per-pair time budget."}
            scored = parse_alignment(root / "alignment.txt", scoring(left), scoring(right))
            restored = []
            for row, original in zip(scored, (left, right)):
                letters = iter(original)
                restored.append("".join("-" if symbol == "-" else next(letters) for symbol in row))
            aligned = tuple(restored)
    if len(aligned[0]) != len(aligned[1]):
        raise ValueError("alignment row lengths differ")
    marks = "".join(symbol_relation(a, b, protein) for a, b in zip(*aligned))
    return {
        **result, "status": "ready", "aligned_reference": aligned[0], "aligned_target": aligned[1],
        "markers": marks, "identity": marks.count("|") / len(marks) if marks else 0,
        "paired_fraction": sum(a != "-" and b != "-" for a, b in zip(*aligned)) / len(marks) if marks else 0,
        "reference_length": len(left.replace("*", "")) if protein else len(left),
        "target_length": len(right.replace("*", "")) if protein else len(right),
    }


def alignment_policy() -> dict:
    return {
        "method": "Parasail nw_trace_scan_32 global affine-gap alignment; identical sequences bypass alignment",
        "nucleotide": {"matrix": "nuc44", "gap_open": 10, "gap_extend": 1},
        "protein": {"matrix": "blosum62", "gap_open": 10, "gap_extend": 1, "scored_as_X": "JOU"},
        "max_cells": MAX_ALIGNMENT_CELLS, "max_sequence_length": MAX_SEQUENCE_LENGTH,
        "timeout_seconds": ALIGNMENT_TIMEOUT_SECONDS,
        "identity": "Exact unambiguous matches / all alignment columns, including gaps and terminal stops",
        "paired_fraction": "Columns with a symbol in both rows / all alignment columns",
    }
