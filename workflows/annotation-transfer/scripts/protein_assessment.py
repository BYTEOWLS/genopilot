"""Literal equality of retained primary-copy protein evidence; no alignment or repair."""

import hashlib
import json
from collections import Counter
from pathlib import Path


class ProteinEvidence:
    def __init__(self, directory: Path):
        self.directory = directory.resolve()
        self.entries = {}
        self.reason = "Sequence evidence is unavailable."
        index_path = directory / "index.json"
        if not index_path.exists():
            return
        index = json.loads(index_path.read_text(encoding="utf-8"))
        if index.get("schema_version") != 1 or index.get("status") != "ready":
            self.reason = "Sequence evidence is unavailable or uses an unsupported schema."
            return
        for entry in index["genes"]:
            gene_id = entry["reference_id"]
            expected = "genes/" + hashlib.sha256(gene_id.encode()).hexdigest() + ".json"
            if entry["path"] != expected or gene_id in self.entries:
                raise ValueError("Invalid or duplicated sequence-evidence entry")
            self.entries[gene_id] = entry["path"]

    def assess(self, gene_id: str, target_id: str, expected_transcripts: set[str]) -> tuple[str, str, bool]:
        """Return completeness-aware equality and any supported sequence disagreement."""
        relative = self.entries.get(gene_id)
        if relative is None:
            return "unverified", self.reason, False
        path = (self.directory / relative).resolve()
        if not path.is_relative_to(self.directory):
            raise ValueError("Sequence evidence escapes its directory")
        if not path.exists():
            return "unverified", "The gene's retained sequence evidence is missing.", False
        gene = json.loads(path.read_text(encoding="utf-8"))
        if gene["reference_id"] != gene_id:
            raise ValueError("Sequence evidence has a contradictory reference ID")
        options = [option for option in gene["options"] if option["copy_number"] == 0]
        if not options or not expected_transcripts:
            return "unverified", "No complete primary-copy coding transcript correspondence is available.", False
        occurrences = Counter(option["reference_transcript"] for option in options)
        seen = set()
        different = False
        unavailable = []
        for option in options:
            tid = option["reference_transcript"]
            if tid not in expected_transcripts:
                # A noncoding paired reference transcript is not a protein comparison.
                diagnostic = option["diagnostics"].get("reference")
                target_diagnostic = option["diagnostics"].get("target")
                if tid and diagnostic and not diagnostic["has_cds"] and not (target_diagnostic or {}).get("has_cds"):
                    continue
                unavailable.append("An additional primary-copy transcript is unmatched.")
                continue
            if occurrences[tid] != 1 or option["target_id"] != target_id or option["target_transcript"] != tid:
                unavailable.append("Primary-copy transcript correspondence is missing or ambiguous.")
                continue
            seen.add(tid)
            if any(not (diagnostic := option["diagnostics"].get(role)) or not diagnostic["has_cds"]
                   or diagnostic["unsupported_translation"] for role in ("reference", "target")):
                unavailable.append("A coding transcript or its supported translation is unavailable.")
                continue
            comparison = option["comparisons"]["protein"]
            reference, target = comparison["reference"], comparison["target"]
            if any(record.get("status") != "ready" or not isinstance(record.get("sequence"), str)
                   or not record["sequence"] for record in (reference, target)):
                unavailable.append("A retained protein export is unavailable.")
                continue
            different |= reference["sequence"] != target["sequence"]
        if seen != expected_transcripts:
            unavailable.append("Not every reference coding transcript has a supported primary-copy comparison.")
        if unavailable:
            return "unverified", " ".join(dict.fromkeys(unavailable)), different
        if different:
            return "different", "At least one primary-copy protein differs, including any stop symbols.", True
        return "equal", "Every reference coding transcript has an identical supported primary-copy protein, including stop symbols.", False
