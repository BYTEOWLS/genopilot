"""Fingerprint the packaged support implementation and verify saved source evidence."""
import hashlib
import json
from pathlib import Path
import platform
from string import Template


def support_fingerprint() -> str:
    root = Path(__file__).resolve().parents[1]
    workflows = root.parents[1]
    paths = [path for path in root.rglob("*") if path.is_file() and (path.name == "Snakefile" or path.suffix in {".py", ".yaml"})]
    paths.append(workflows / "shared/sequence_io.py")
    digest = hashlib.sha256()
    for path in sorted(paths, key=lambda value: value.relative_to(workflows).as_posix()):
        digest.update(path.relative_to(workflows).as_posix().encode())
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    return digest.hexdigest()


def execution_context(parasail_version: str, mode: str, snakemake_version: str | None) -> dict:
    citation = Path(__file__).resolve().parents[1] / "citation"
    methods = Template((citation / "methods.txt").read_text()).substitute(
        mode=mode, parasail=parasail_version,
        interpretation=(
            "The same-coordinate target location was unverified and did not establish gene presence or absence."
            if mode == "unverified genomic" else
            "Correspondence came from the originating run; alignment alone did not establish gene function."
        ),
    ).strip()
    return {
        "runtime_versions": {
            "python": {"version": platform.python_version(), "source": "interpreter"},
            **({"snakemake": {"version": snakemake_version, "source": "workflow-runtime"}} if snakemake_version else {}),
        },
        "citation": {"methods": methods, **json.loads((citation / "references.json").read_text())},
    }


def verify_source(decision: dict, checksum) -> Path:
    source = Path(decision["gene_path"])
    if checksum(source) != decision["gene_sha256"]:
        raise ValueError("The extracted gene evidence changed after this request was saved.")
    if decision["support_sha256"] != support_fingerprint():
        raise ValueError("The support workflow changed after this request was saved; prepare a new request.")
    return source
