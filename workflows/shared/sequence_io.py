"""Sequence artifact I/O shared by extraction and support workflows."""
import hashlib
import json
from pathlib import Path
import re

DNA_SETS = {code: set(bases) for code, bases in {
    "A": "A", "C": "C", "G": "G", "T": "T", "R": "AG", "Y": "CT",
    "S": "GC", "W": "AT", "K": "GT", "M": "AC", "B": "CGT",
    "D": "AGT", "H": "ACT", "V": "ACG", "N": "ACGT",
}.items()}
# Lowercase (soft-masked) bases keep their case, as the assembly and the genome browser show them.
COMPLEMENT = str.maketrans("ACGTRYSWKMBDHVNacgtryswkmbdhvn", "TGCAYRSWMKVHDBNtgcayrswmkvhdbn")


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def checksum(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_fasta(path: Path) -> tuple[dict[str, str], list[dict]]:
    sequences: dict[str, list[str]] = {}
    contigs = []
    current = None
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            line = line.rstrip("\r\n")
            if line.startswith(">"):
                header = line[1:]
                current = header.split()[0]
                if current in sequences:
                    raise ValueError(f"duplicate FASTA ID {current} in {path}")
                sequences[current] = []
                # Header chromosome labels are aliases, not guessed ordinal/file-order matches.
                aliases = re.findall(r"\b(?:chromosome|chrom|chr)\b[= :]+([\w.-]+)", header, re.I)
                contigs.append({"id": current, "aliases": sorted(set(aliases)), "unsupported_translation": bool(re.search(r"mitochondri|chloroplast|plastid", header, re.I))})
            elif line.strip():
                if current is None:
                    raise ValueError(f"sequence before FASTA header in {path}")
                sequences[current].append(line.strip())
    joined = {key: "".join(parts) for key, parts in sequences.items()}
    for contig in contigs:
        contig["length"] = len(joined[contig["id"]])
    return joined, contigs


def genomic_sequence(genome: dict[str, str], span: dict) -> dict:
    sequence = genome.get(span["seqid"])
    if sequence is None:
        return {"status": "unavailable", "reason": "Contig is not present in the genome."}
    start, end = span["start"], min(span["end"], len(sequence))
    if start < 1 or start > end:
        return {"status": "unavailable", "reason": "Requested interval is outside the contig."}
    bases = sequence[start - 1:end]
    if any(base.upper() not in DNA_SETS for base in bases):
        return {"status": "unavailable", "reason": "Genomic interval contains unsupported symbols (for example literal assembly gaps); see the source FASTA."}
    if span["strand"] == "-":
        bases = bases.translate(COMPLEMENT)[::-1]
    return {
        "status": "ready", "sequence": bases, "seqid": span["seqid"],
        "start": end if span["strand"] == "-" else start,
        "step": -1 if span["strand"] == "-" else 1,
        "clipped": end != span["end"], "requested_start": span["start"], "requested_end": span["end"],
    }


def sequence_record(sequence: str | None) -> dict:
    if sequence is None or not sequence:
        return {"status": "unavailable", "reason": "No sequence was emitted for this transcript."}
    if not re.fullmatch(r"[A-Za-z*]+", sequence):
        return {"status": "unavailable", "reason": "Extracted sequence contains unsupported symbols; see the exported FASTA."}
    return {"status": "ready", "sequence": sequence, "start": 1, "step": 1}
