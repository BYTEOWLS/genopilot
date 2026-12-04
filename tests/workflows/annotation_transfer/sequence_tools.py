"""Synthetic external commands for direct-Snakemake orchestration tests only."""
from pathlib import Path


SCRIPT = r'''#!/usr/bin/env python3
import sys
from pathlib import Path

argv = sys.argv[1:]
name = Path(sys.argv[0]).name
if name == "gffread":
    if argv == ["--version"]:
        print("synthetic-gffread")
    else:
        for flag in ("-w", "-x", "-y"):
            Path(argv[argv.index(flag) + 1]).write_text("")
        Path(argv[argv.index("-o") + 1]).write_text(Path(argv[0]).read_text())
elif "-v" in argv:
    print("parasail version: 0.0.0")
else:
    def fasta(path):
        return "".join(line for line in Path(path).read_text().splitlines() if not line.startswith(">"))
    left = fasta(argv[argv.index("-f") + 1])
    right = fasta(argv[argv.index("-q") + 1])
    size = max(len(left), len(right))
    Path(argv[argv.index("-g") + 1]).write_text(
        f"reference 1 {left.ljust(size, '-')} {len(left)}\n"
        f"target 1 {right.ljust(size, '-')} {len(right)}\n"
    )
'''


def write_fake_sequence_tools(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for name in ("gffread", "parasail_aligner"):
        path = directory / name
        path.write_text(SCRIPT, encoding="utf-8")
        path.chmod(0o755)
