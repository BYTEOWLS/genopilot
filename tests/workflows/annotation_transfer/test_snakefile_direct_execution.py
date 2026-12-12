"""Direct-Snakemake execution tests, independent of the TUI.

Requires a `snakemake` binary on PATH (the pinned version declared in
`src/tooling/policy.ts`); skipped otherwise rather than depending on
locally installed bioinformatics tooling to collect at all.
"""

import hashlib
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

from ..shared._load import LOGGING_DIR, PROJECT_ROOT
from ..shared.cache_fixture import cached_genome
from ._load import FIXTURES_DIR, WORKFLOW_DIR
from .sequence_tools import write_fake_sequence_tools

SNAKEMAKE_BIN = shutil.which("snakemake")
LIFTON_TOOLING_AVAILABLE = all(
    shutil.which(binary) for binary in ("lifton", "miniprot", "minimap2")
)
RUN_CONDA_INTEGRATION = os.environ.get("RUN_SNAKEMAKE_CONDA_INTEGRATION") == "1"
CONDA_BIN = shutil.which("conda")


def write_local_config(run_dir: Path) -> Path:
    config_path = run_dir / "config.yaml"
    config_path.write_text(
        "\n".join(
            [
                "schema_version: 2",
                "workflow_id: annotation-transfer",
                "workflow_version: 1",
                "genopilot:",
                "  version: 1.2.3",
                "  igv: 3.8.9",
                "inputs:",
                "  reference:",
                "    source: local",
                f"    fasta: {FIXTURES_DIR / 'reference.fasta'}",
                f"    gff3: {FIXTURES_DIR / 'reference.gff3'}",
                "  target:",
                "    source: local",
                f"    fasta: {FIXTURES_DIR / 'target.fasta'}",
                "lifton:",
                "  profile: same-species",
                "review:",
                "  minimum_protein_identity: 99",
                "resources:",
                "  cpu_mode: automatic",
                "  effective_cpus: 1",
                "  machine:",
                "    platform: linux",
                "    architecture: x64",
                "    cpu_model: Test CPU",
                "    cpus: 8",
                "    memory_bytes: 17179869184",
                "run:",
                f"  output_root: {run_dir.parent}",
                "  id: test-run",
                '  created_at: "2026-09-05T20:00:00.000Z"',
                "",
            ]
        ),
        encoding="utf-8",
    )
    return config_path


def run_snakemake(
    run_dir: Path,
    config_path: Path,
    *extra_args: str,
    env: dict | None = None,
    snakefile: Path = WORKFLOW_DIR / "Snakefile",
) -> subprocess.CompletedProcess:
    return subprocess.run(
        [
            SNAKEMAKE_BIN,
            "--snakefile",
            str(snakefile),
            "--directory",
            str(run_dir),
            "--configfile",
            str(config_path),
            "--cores",
            "1",
            *extra_args,
        ],
        capture_output=True,
        text=True,
        env=env,
    )


def terminate_process_group(
    process: subprocess.Popen, timeout: float = 10
) -> tuple[str, str]:
    """Stop a detached test process and always drain its captured output."""
    if process.poll() is None:
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    try:
        return process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        if process.poll() is None:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        return process.communicate(timeout=timeout)


def write_fake_lifton(bin_dir: Path) -> Path:
    """Install a deterministic LiftOn test double for Snakemake contract tests.

    The scientific result parser is tested separately and real LiftOn remains covered by the
    environment-gated suite below. This executable lets the default direct-Snakemake suite
    exercise scheduling, process failure, persisted outputs, and resume without downloading a
    bioinformatics environment.
    """
    executable = bin_dir / "lifton"
    bin_dir.mkdir(parents=True, exist_ok=True)
    executable.write_text(
        r'''#!/usr/bin/env python3
import json
import os
import sys
import time
from pathlib import Path

mode = os.environ.get("FAKE_LIFTON_MODE", "success")
if mode == "fail":
    print("synthetic LiftOn failure", file=sys.stderr)
    sys.exit(23)

output = Path(sys.argv[sys.argv.index("-o") + 1])
output.parent.mkdir(parents=True, exist_ok=True)
diagnostics = output.parent / "lifton_output"
stats = diagnostics / "stats"
intermediate = diagnostics / "intermediate_files"
stats.mkdir(parents=True, exist_ok=True)
intermediate.mkdir(parents=True, exist_ok=True)

parent = "missing-parent" if mode == "validation-failed" else "gene1"
output.write_text(
    "##gff-version 3\n"
    "chr1\tLiftOn\tgene\t1031\t1430\t.\t+\t.\tID=gene1;source=Liftoff\n"
    f"chr1\tLiftOn\tmRNA\t1031\t1430\t.\t+\t.\tID=mrna1;Parent={parent};"
    "status=Liftoff;dna_identity=1.0;protein_identity=1.0\n"
    "chr1\tLiftOn\tCDS\t1031\t1430\t.\t+\t0\tID=cds1;Parent=mrna1\n"
    "chr2\tLiftOn\tgene\t831\t1130\t.\t+\t.\tID=gene2;source=Liftoff\n"
    "chr2\tLiftOn\tmRNA\t831\t1130\t.\t+\t.\tID=mrna2;Parent=gene2;"
    "status=Liftoff;dna_identity=1.0;protein_identity=1.0\n"
    "chr2\tLiftOn\tCDS\t831\t1130\t.\t+\t0\tID=cds2;Parent=mrna2\n",
    encoding="utf-8",
)
manifest_mapped = 99 if mode == "contradictory-evidence" else 2
(diagnostics / "run_manifest.json").write_text(
    json.dumps({
        "schema_version": 2,
        "run": {"status": "success"},
        "failures": [],
        "counts": {
            "pipeline_failures": 0,
            "reference_features": 2,
            "mapped_reference_features": manifest_mapped,
            "emitted_feature_copies": 2,
            "miniprot_rescued_genes": 0,
        }
    }),
    encoding="utf-8",
)
if mode != "missing-evidence":
    (intermediate / "auto_feature_types.txt").write_text("gene\n", encoding="utf-8")
(stats / "completeness_by_feature_type.txt").write_text(
    "feature_type\tn_reference\tn_lifted\tn_missed\tn_extra_copies\tn_target\tpct_recovered\n"
    "gene\t2\t2\t0\t0\t2\t1.0\n",
    encoding="utf-8",
)
(stats / "mapped_feature.txt").write_text(
    "gene1\t1\tcoding\ngene2\t1\tcoding\n", encoding="utf-8"
)
(stats / "mapped_transcript.txt").write_text(
    "mrna1\t1\tcoding\nmrna2\t1\tcoding\n", encoding="utf-8"
)
(stats / "unmapped_features.txt").write_text("", encoding="utf-8")
(stats / "extra_copy_features.txt").write_text("", encoding="utf-8")
(diagnostics / "score.txt").write_text(
    "mrna1\t1.0\t1.0\t1.0\t1.0\tLiftoff\tidentical\tchr1:1031-1430\n"
    "mrna2\t1.0\t1.0\t1.0\t1.0\tLiftoff\tidentical\tchr2:831-1130\n",
    encoding="utf-8",
)
for suffix in ("liftoff", "miniprot"):
    side_directory = output.parent / f"lifton_output{suffix}"
    side_directory.mkdir(parents=True, exist_ok=True)
    (side_directory / f"{suffix}.gff3").write_text("##gff-version 3\n", encoding="utf-8")

if mode == "interrupt":
    Path(os.environ["FAKE_LIFTON_STARTED"]).write_text("started\n", encoding="utf-8")
    time.sleep(60)
''',
        encoding="utf-8",
    )
    executable.chmod(0o755)
    write_fake_sequence_tools(bin_dir)
    return executable


def fake_lifton_environment(bin_dir: Path, mode: str = "success", **values: str) -> dict:
    return {
        **os.environ,
        "PATH": os.pathsep.join([str(bin_dir), os.environ.get("PATH", "")]),
        "FAKE_LIFTON_MODE": mode,
        **values,
    }


def rule_dependencies(run_dir: Path, config_path: Path) -> set:
    """Returns the workflow's rule-to-rule edges as `(dependency, dependent)` pairs.

    `--rulegraph` builds the DAG and prints it as DOT without running anything, so the
    execution order can be asserted without the bioinformatics tooling the rules need.
    """
    result = run_snakemake(run_dir, config_path, "--rulegraph")
    assert result.returncode == 0, result.stderr
    names = dict(re.findall(r'^\t(\d+)\[label = "([^"]+)"', result.stdout, re.MULTILINE))
    return {
        (names[source], names[target])
        for source, target in re.findall(r"^\t(\d+) -> (\d+)$", result.stdout, re.MULTILINE)
    }


@unittest.skipUnless(SNAKEMAKE_BIN, "snakemake is not installed on PATH")
class LocalSourceExecutionTests(unittest.TestCase):
    """Exercises only the resolve/validate-inputs stages, which need no
    bioinformatics tooling beyond Snakemake itself. `rule all` also depends
    on the LiftOn stages; see FullPipelineExecutionTests for those, gated
    on lifton/miniprot/minimap2 actually being installed."""

    @unittest.skipUnless((shutil.which("node") or os.environ.get("GENOPILOT_NODE_EXECUTABLE")) and
                         (PROJECT_ROOT / "dist" / "genome-source.js").is_file(), "build the Node resolver first")
    def test_reuses_a_cross_root_provider_cache_without_the_catalog_or_cli(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            run_dir = root / "run"
            run_dir.mkdir()
            config_path = write_local_config(run_dir)
            remote = cached_genome(root / "other-root", FIXTURES_DIR / "reference.fasta", FIXTURES_DIR / "reference.gff3")
            text = config_path.read_text()
            start, end = text.index("inputs:\n"), text.index("lifton:\n")
            config_path.write_text(text[:start] + "inputs: " + json.dumps({
                "reference": remote, "target": {"source": "local", "fasta": str(FIXTURES_DIR / "target.fasta")},
            }) + "\n" + text[end:])
            result = run_snakemake(run_dir, config_path, "results/input-validation.json")
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            for kind in ("fasta", "gff3"):
                record = json.loads((run_dir / "provenance" / f"reference.{kind}.json").read_text())
                self.assertFalse(record["downloaded"])
                self.assertEqual(record["origin"], "imported")
                self.assertEqual(record["checksum"]["value"], remote["copy"][f"{kind}_sha256"])
            self.assertEqual((run_dir / "resolved/reference.fasta").read_bytes(), (FIXTURES_DIR / "reference.fasta").read_bytes())

    def test_resolves_and_validates_the_synthetic_fixtures(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "runs" / "test-run"
            run_dir.mkdir(parents=True)
            config_path = write_local_config(run_dir)

            result = run_snakemake(run_dir, config_path, "results/input-validation.json")

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue((run_dir / "resolved" / "reference.fasta").is_file())
            self.assertTrue((run_dir / "resolved" / "reference.gff3").is_file())
            self.assertTrue((run_dir / "resolved" / "target.fasta").is_file())
            self.assertEqual(
                (run_dir / "resolved" / "reference.fasta").read_bytes(),
                (FIXTURES_DIR / "reference.fasta").read_bytes(),
            )

            summary = json.loads(
                (run_dir / "results" / "input-validation.json").read_text(encoding="utf-8")
            )
            self.assertEqual(summary["status"], "passed")

            for provenance_name in ["reference.fasta", "reference.gff3", "target.fasta"]:
                provenance = json.loads(
                    (run_dir / "provenance" / f"{provenance_name}.json").read_text(encoding="utf-8")
                )
                self.assertEqual(provenance["source"], "local")
                self.assertEqual(provenance["origin"], "imported")

    def test_rerun_is_a_no_op_once_up_to_date(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "runs" / "test-run"
            run_dir.mkdir(parents=True)
            config_path = write_local_config(run_dir)
            first = run_snakemake(run_dir, config_path, "results/input-validation.json")
            self.assertEqual(first.returncode, 0, first.stderr)

            second = run_snakemake(run_dir, config_path, "-p", "results/input-validation.json")

            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertIn("Nothing to be done", second.stdout + second.stderr)

    def test_validation_gates_every_scientific_rule(self) -> None:
        """Input validation must complete before LiftOn, not merely alongside it.

        Without the edge asserted here, `validate_inputs` and `transfer_annotation` are
        independent branches that both depend only on the resolved files, so Snakemake may
        schedule them together — and on a many-core machine LiftOn wins the race and runs to
        completion on inputs that were never validated.
        """
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "runs" / "test-run"
            run_dir.mkdir(parents=True)
            config_path = write_local_config(run_dir)

            edges = rule_dependencies(run_dir, config_path)

            self.assertIn(("validate_inputs", "transfer_annotation"), edges)
            self.assertIn(("resolve_reference", "validate_inputs"), edges)
            self.assertIn(("resolve_target", "validate_inputs"), edges)
            self.assertIn(("transfer_annotation", "validate_annotation"), edges)
            self.assertIn(("validate_annotation", "summarize_annotation_transfer"), edges)
            self.assertIn(
                ("summarize_annotation_transfer", "record_annotation_transfer_provenance"),
                edges,
            )

    def test_records_run_events_through_the_packaged_logger_plugin(self) -> None:
        """The event file is written by Snakemake itself, so a direct run produces it too."""
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "runs" / "test-run"
            run_dir.mkdir(parents=True)
            config_path = write_local_config(run_dir)
            # Snakemake discovers logger plugins on sys.path, so the packaged plugin directory
            # is made available through PYTHONPATH rather than being installed.
            env = {**os.environ, "PYTHONPATH": str(LOGGING_DIR)}

            result = run_snakemake(
                run_dir,
                config_path,
                "--logger",
                "genopilot-run-events",
                "--logger-genopilot-run-events-path",
                str(run_dir / "events.jsonl"),
                "results/input-validation.json",
                env=env,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            lines = [
                json.loads(line)
                for line in (run_dir / "events.jsonl").read_text(encoding="utf-8").splitlines()
                if line.strip()
            ]
            self.assertTrue(all(event["schema_version"] == 1 for event in lines))
            self.assertEqual(lines[0]["type"], "workflow-started")
            self.assertEqual(lines[1]["type"], "run-info")
            self.assertEqual(
                lines[1]["jobs"],
                {"resolve_reference": 1, "resolve_target": 1, "validate_inputs": 1},
            )
            self.assertEqual(lines[1]["total"], 3)

            started = {
                event["rule"] for event in lines if event["type"] == "job-started"
            }
            self.assertEqual(
                started, {"resolve_reference", "resolve_target", "validate_inputs"}
            )
            self.assertEqual(
                len([event for event in lines if event["type"] == "job-finished"]), 3
            )
            self.assertEqual(
                [event["done"] for event in lines if event["type"] == "progress"], [1, 2, 3]
            )
            # Console text stays out of the contract; it is preserved as the run's own logs.
            self.assertNotIn("shellcmd", {event["type"] for event in lines})

    def test_missing_local_input_fails_the_run(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "runs" / "test-run"
            run_dir.mkdir(parents=True)
            config_path = run_dir / "config.yaml"
            config_path.write_text(
                "\n".join(
                    [
                        "schema_version: 1",
                        "workflow_id: annotation-transfer",
                        "workflow_version: 1",
                        "genopilot:",
                        "  version: 1.2.3",
                        "  igv: 3.8.9",
                        "inputs:",
                        "  reference:",
                        "    source: local",
                        "    fasta: /nonexistent/reference.fasta",
                        "    gff3: /nonexistent/reference.gff3",
                        "  target:",
                        "    source: local",
                        "    fasta: /nonexistent/target.fasta",
                        "lifton:",
                        "  profile: same-species",
                        "review:",
                        "  minimum_protein_identity: 99",
                "review:",
                "  minimum_protein_identity: 99",
                        "resources:",
                        "  cpu_mode: automatic",
                        "  effective_cpus: 1",
                        "  machine:",
                        "    platform: linux",
                        "    architecture: x64",
                        "    cpu_model: Test CPU",
                        "    cpus: 8",
                        "    memory_bytes: 17179869184",
                        "run:",
                        f"  output_root: {run_dir.parent}",
                        "  id: test-run",
                        '  created_at: "2026-09-05T20:00:00.000Z"',
                        "",
                    ]
                ),
                encoding="utf-8",
            )

            result = run_snakemake(run_dir, config_path, "results/input-validation.json")

            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((run_dir / "resolved" / "reference.fasta").exists())


@unittest.skipUnless(SNAKEMAKE_BIN, "snakemake is not installed on PATH")
@unittest.skipUnless((shutil.which("node") or os.environ.get("GENOPILOT_NODE_EXECUTABLE")) and
                     (PROJECT_ROOT / "dist" / "genome-source.js").is_file(), "build the Node resolver first")
class ParallelProviderResolutionTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.run_dir = self.root / "run"
        self.run_dir.mkdir()
        self.config_path = write_local_config(self.run_dir)
        self.events_path = self.run_dir / "events.jsonl"

    def run_inputs(self, reference: dict, target: dict) -> subprocess.CompletedProcess:
        text = self.config_path.read_text()
        start, end = text.index("inputs:\n"), text.index("lifton:\n")
        self.config_path.write_text(text[:start] + "inputs: " + json.dumps({
            "reference": reference, "target": target,
        }) + "\n" + text[end:])
        return run_snakemake(
            self.run_dir, self.config_path, "--cores", "2", "--keep-going",
            "--logger", "genopilot-run-events",
            "--logger-genopilot-run-events-path", str(self.events_path),
            "resolved/reference.fasta", "resolved/target.fasta",
            env={**os.environ, "PYTHONPATH": str(LOGGING_DIR)},
        )

    def test_shared_genome_resolvers_are_serialized_by_snakemake(self) -> None:
        reference = cached_genome(self.root / "cache", FIXTURES_DIR / "reference.fasta", FIXTURES_DIR / "reference.gff3")
        target = {**reference, "copy": {key: value for key, value in reference["copy"].items() if key != "gff3_sha256"}}
        result = self.run_inputs(reference, target)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("shared_genome_cache=1", result.stdout + result.stderr)
        active = set()
        started = set()
        for line in self.events_path.read_text().splitlines():
            event = json.loads(line)
            if event["type"] == "job-started":
                self.assertFalse(active, "same-genome resolver jobs must not overlap")
                active.add(event["job_id"])
                started.add(event["rule"])
            elif event["type"] == "job-finished":
                active.discard(event["job_id"])
        self.assertEqual(started, {"resolve_reference", "resolve_target"})
        self.assertFalse(active)
        for role in ("reference", "target"):
            record = json.loads((self.run_dir / f"provenance/{role}.fasta.json").read_text())
            self.assertFalse(record["downloaded"])
            self.assertEqual(record["checksum"]["value"], reference["copy"]["fasta_sha256"])
            self.assertEqual((self.run_dir / f"resolved/{role}.fasta").read_bytes(), (FIXTURES_DIR / "reference.fasta").read_bytes())

    def test_different_genomes_do_not_consume_the_serializing_resource(self) -> None:
        reference = cached_genome(self.root / "cache", FIXTURES_DIR / "reference.fasta", FIXTURES_DIR / "reference.gff3")
        target = cached_genome(self.root / "cache", FIXTURES_DIR / "target.fasta", identifier="GCA_000000002.1")
        result = self.run_inputs(reference, target)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("shared_genome_cache=0", result.stdout + result.stderr)
        self.assertNotIn("shared_genome_cache=1", result.stdout + result.stderr)
        edges = rule_dependencies(self.run_dir, self.config_path)
        self.assertNotIn(("resolve_reference", "resolve_target"), edges)
        self.assertNotIn(("resolve_target", "resolve_reference"), edges)

    def test_missing_reference_annotation_does_not_block_target_resolution(self) -> None:
        target = cached_genome(self.root, FIXTURES_DIR / "reference.fasta")
        cache = Path(target["copy"]["path"])
        record_path = cache / "genome.json"
        record = json.loads(record_path.read_text())
        record["annotation"] = "unavailable"
        record_path.write_text(json.dumps(record))
        reference = {key: value for key, value in target.items() if key != "copy"}
        result = self.run_inputs(reference, target)
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue((self.run_dir / "resolved/target.fasta").is_file())
        self.assertFalse((self.run_dir / "resolved/reference.fasta").exists())
        provenance = json.loads((self.run_dir / "provenance/target.fasta.json").read_text())
        self.assertFalse(provenance["downloaded"])
        self.assertIn("gff3", (self.run_dir / "logs/resolve-reference.log").read_text())
        self.assertFalse((cache.parent / ("." + target["reference"]["id"] + ".lock")).exists())


@unittest.skipUnless(SNAKEMAKE_BIN, "snakemake is not installed on PATH")
class DirectExecutionContractTests(unittest.TestCase):
    """Exercises the complete DAG with deterministic synthetic LiftOn evidence.

    These tests cover Snakemake's producer-side execution contract. They intentionally do not
    replace the environment-gated real-LiftOn test, which protects tool compatibility and the
    actual transfer result on the synthetic genomes.
    """

    def prepare(self, temp_dir: Path) -> tuple[Path, Path, Path, dict]:
        run_dir = temp_dir / "runs" / "test-run"
        run_dir.mkdir(parents=True)
        config_path = write_local_config(run_dir)
        bin_dir = temp_dir / "bin"
        write_fake_lifton(bin_dir)
        return run_dir, config_path, bin_dir, fake_lifton_environment(bin_dir)

    def test_successful_fresh_execution_and_no_op_rerun(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir, config_path, _bin_dir, env = self.prepare(Path(tmp))

            env["PYTHONPATH"] = str(LOGGING_DIR)
            events_path = run_dir / "events.jsonl"
            first = run_snakemake(
                run_dir, config_path,
                "--logger", "genopilot-run-events",
                "--logger-genopilot-run-events-path", str(events_path), env=env,
            )

            self.assertEqual(first.returncode, 0, first.stderr)
            provenance = json.loads((run_dir / "provenance/run.json").read_text())
            started = {
                event["rule"]: event for line in events_path.read_text().splitlines()
                if (event := json.loads(line)).get("type") == "job-started"
            }
            for command in provenance["commands"]:
                if command["rule"] in ("resolve_reference", "resolve_target"):
                    actual = shlex.split(started[command["rule"]]["command"])
                    self.assertEqual(command["argv"], actual[:len(command["argv"])])
                    self.assertTrue(Path(command["argv"][0]).is_absolute())
            summary_path = run_dir / "results" / "summary.json"
            artifacts_path = run_dir / "artifacts.yaml"
            self.assertEqual(
                json.loads(summary_path.read_text(encoding="utf-8"))["status"], "completed"
            )
            self.assertTrue(artifacts_path.is_file())
            mtimes = {
                path: path.stat().st_mtime_ns
                for path in (
                    run_dir / "results" / "annotation" / "lifton.raw.gff3",
                    summary_path,
                    artifacts_path,
                )
            }

            second = run_snakemake(run_dir, config_path, "-p", env=env)

            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertIn("Nothing to be done", second.stdout + second.stderr)
            self.assertEqual({path: path.stat().st_mtime_ns for path in mtimes}, mtimes)

    def test_review_threshold_change_reuses_sequence_comparisons(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir, config_path, _bin_dir, env = self.prepare(Path(tmp))
            first = run_snakemake(run_dir, config_path, env=env)
            self.assertEqual(first.returncode, 0, first.stderr)
            index = run_dir / "results/sequences/index.json"
            before = (index.stat().st_mtime_ns, index.read_bytes())
            config_path.write_text(config_path.read_text().replace("minimum_protein_identity: 99", "minimum_protein_identity: 90"))
            second = run_snakemake(run_dir, config_path, env=env)
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertEqual((index.stat().st_mtime_ns, index.read_bytes()), before)

    def test_model_support_preserves_context_reuses_results_and_cannot_recompute_upstream(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir, config_path, _bin_dir, env = self.prepare(Path(tmp))
            initial = run_snakemake(run_dir, config_path, env=env)
            self.assertEqual(initial.returncode, 0, initial.stderr)
            index_path = run_dir / "results/sequences/index.json"
            index = json.loads(index_path.read_text())
            self.assertNotIn("parasail-aligner", index["tool_versions"])
            gene = next(item for item in index["genes"] if item["reference_id"] == "gene1")
            gene_path = run_dir / "results/sequences" / gene["path"]
            self.assertEqual(json.loads(gene_path.read_text())["options"][0]["comparisons"]["genomic"]["status"], "pending")
            before = {path: (path.stat().st_mtime_ns, path.read_bytes()) for path in (index_path, gene_path)}
            # Use the application writer so the Python worker must agree with its implementation fingerprint.
            module = (PROJECT_ROOT / "src/workflows/annotation-transfer/model-comparisons.ts").as_uri()
            source = (
                "import {saveModelComparison, readModelComparison} from " + json.dumps(module) + ";"
                "const selection = {runDirectory: process.argv[1], referenceId: 'gene1', optionIndex: 0, mode: 'genomic'};"
                "console.log(JSON.stringify(await saveModelComparison(selection)));"
            )
            def request():
                result = subprocess.run(
                    [shutil.which("node"), "--import", "tsx", "--input-type=module", "-e", source, str(run_dir)],
                    cwd=PROJECT_ROOT, capture_output=True, text=True, env=env,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                return json.loads(result.stdout)
            saved = request()
            choice = run_dir / "decisions/sequence-comparisons" / saved["cacheKey"] / (saved["id"] + ".yaml")
            target = f"results/sequence-comparisons/{saved['cacheKey']}/{saved['id']}/comparison.json"
            support = WORKFLOW_DIR.parent / "support/sequence-comparison/Snakefile"
            raw = run_dir / "results/annotation/lifton.raw.gff3"
            retained = raw.with_name("lifton.retained.gff3")
            raw.rename(retained)
            completed = run_snakemake(run_dir, choice, target, env=env, snakefile=support)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertFalse(raw.exists())
            artifact = json.loads((run_dir / target).read_text())
            self.assertEqual(artifact["evidence"], "transferred-model")
            self.assertEqual(artifact["decision"]["reference_id"], "gene1")
            self.assertEqual(artifact["decision"]["mode"], "genomic")
            self.assertEqual(artifact["comparison"]["status"], "ready")
            ready = request()
            self.assertEqual(ready["id"], saved["id"])
            self.assertEqual(ready["state"], "ready")
            self.assertEqual({path: (path.stat().st_mtime_ns, path.read_bytes()) for path in before}, before)
            again = run_snakemake(run_dir, choice, target, env=env, snakefile=support)
            self.assertEqual(again.returncode, 0, again.stderr)
            self.assertIn("Nothing to be done", again.stdout + again.stderr)
            gene_path.rename(gene_path.with_suffix(".retained"))
            missing = run_snakemake(run_dir, choice, target, "--dry-run", env=env, snakefile=support)
            self.assertNotEqual(missing.returncode, 0)
            self.assertFalse(gene_path.exists())
            self.assertFalse(raw.exists())

    def test_saved_inspection_runs_alone_and_reuses_transfer_evidence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir, config_path, _bin_dir, env = self.prepare(Path(tmp))
            first = run_snakemake(run_dir, config_path, env=env)
            self.assertEqual(first.returncode, 0, first.stderr)
            raw = run_dir / "results/annotation/lifton.raw.gff3"
            before = (raw.stat().st_mtime_ns, raw.read_bytes())
            inventory = json.loads((run_dir / "results/sequences/index.json").read_text())
            self.assertEqual(inventory["status"], "ready")
            identifier = "19b7c3d0a6e2f85493cab7d12560ef48"
            choice = run_dir / "decisions/sequence-inspections" / f"{identifier}.yaml"
            choice.parent.mkdir(parents=True)
            from .test_sequence_evidence import support_fingerprint
            gene = next(item for item in inventory["genes"] if item["reference_id"] == "gene1")
            gene_path = "results/sequences/" + gene["path"]
            choice.write_text(json.dumps({
                "schema_version": 1, "kind": "same-coordinate", "request_id": identifier, "reference_id": "gene1",
                "gene_path": gene_path, "gene_sha256": hashlib.sha256((run_dir / gene_path).read_bytes()).hexdigest(),
                "support_sha256": support_fingerprint(),
                "target_contig": "chr1", "origin": "user-selected",
            }))
            target = f"results/sequence-inspections/{identifier}/comparison.json"
            support = WORKFLOW_DIR.parent / "support/sequence-comparison/Snakefile"
            result = run_snakemake(run_dir, choice, target, env=env, snakefile=support)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual((raw.stat().st_mtime_ns, raw.read_bytes()), before)
            artifact = json.loads((run_dir / target).read_text())
            self.assertEqual(artifact["evidence"], "same-coordinate-unverified")
            self.assertTrue((run_dir / target).with_name("provenance.json").is_file())
            again = run_snakemake(run_dir, choice, target, env=env, snakefile=support)
            self.assertEqual(again.returncode, 0, again.stderr)
            self.assertIn("Nothing to be done", again.stdout + again.stderr)

    def test_installing_another_genopilot_keeps_a_finished_runs_citation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            temp_dir = Path(tmp)
            run_dir, config_path, _bin_dir, env = self.prepare(temp_dir)
            # A copy of the packaged workflows stands in for the installed GenoPilot.
            package = temp_dir / "package"
            for name in ("annotation-transfer", "shared", "support"):
                shutil.copytree(
                    WORKFLOW_DIR.parent / name,
                    package / name,
                    ignore=shutil.ignore_patterns("__pycache__"),
                )
            snakefile = package / "annotation-transfer" / "Snakefile"

            first = run_snakemake(run_dir, config_path, env=env, snakefile=snakefile)

            self.assertEqual(first.returncode, 0, first.stderr)
            citation = {
                path: path.read_bytes()
                for path in (run_dir / "citation").iterdir()
            }
            self.assertIn(run_dir / "citation" / "CITATION.md", citation)

            # Another GenoPilot version installs newer citation files.
            (package / "annotation-transfer" / "citation" / "methods.txt").write_text(
                "A later release describes the methods differently.\n", encoding="utf-8"
            )
            for path in (
                package / "annotation-transfer" / "citation" / "references.json",
                package / "annotation-transfer" / "citation" / "phrases.json",
                package / "shared" / "citation" / "genopilot.json",
                package / "shared" / "citation" / "igv.json",
            ):
                path.write_text(path.read_text(encoding="utf-8") + "\n", encoding="utf-8")

            second = run_snakemake(run_dir, config_path, "-p", env=env, snakefile=snakefile)

            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertIn("Nothing to be done", second.stdout + second.stderr)
            self.assertEqual({path: path.read_bytes() for path in citation}, citation)

    def test_failed_lifton_rule_fails_without_a_completion_summary(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir, config_path, bin_dir, _env = self.prepare(Path(tmp))
            env = fake_lifton_environment(bin_dir, "fail")

            result = run_snakemake(run_dir, config_path, env=env)

            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((run_dir / "results" / "summary.json").exists())
            self.assertFalse((run_dir / "artifacts.yaml").exists())
            self.assertIn(
                "synthetic LiftOn failure",
                (run_dir / "logs" / "transfer-annotation.log").read_text(encoding="utf-8"),
            )

    def test_missing_or_contradictory_lifton_evidence_fails_scientific_preparation(self) -> None:
        cases = {
            "missing-evidence": "required LiftOn result is missing",
            "contradictory-evidence": "mapped_reference_features' is 99",
        }
        for mode, expected_error in cases.items():
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as tmp:
                run_dir, config_path, bin_dir, _env = self.prepare(Path(tmp))
                env = fake_lifton_environment(bin_dir, mode)

                result = run_snakemake(run_dir, config_path, env=env)

                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((run_dir / "results" / "summary.json").exists())
                self.assertFalse((run_dir / "artifacts.yaml").exists())
                self.assertIn(
                    expected_error,
                    "\n".join(path.read_text(encoding="utf-8") for path in (run_dir / "logs").glob("*.log")),
                )

    def test_structural_validation_failure_is_persisted_with_a_successful_process(self) -> None:
        """Scientific invalidity is data, not a lost report or a process failure.

        The deliberate contract is that the validator and Snakemake finish successfully after
        preserving the diagnostics. Consumers must use summary.status, not process exit code,
        to decide whether the resulting annotation is scientifically valid.
        """
        with tempfile.TemporaryDirectory() as tmp:
            run_dir, config_path, bin_dir, _env = self.prepare(Path(tmp))
            env = fake_lifton_environment(bin_dir, "validation-failed")

            result = run_snakemake(run_dir, config_path, env=env)

            self.assertEqual(result.returncode, 0, result.stderr)
            validation = json.loads(
                (run_dir / "results" / "validation.json").read_text(encoding="utf-8")
            )
            summary = json.loads(
                (run_dir / "results" / "summary.json").read_text(encoding="utf-8")
            )
            self.assertEqual(validation["status"], "failed")
            self.assertGreater(len(validation["gff3"]["errors"]), 0)
            self.assertEqual(summary["status"], "validation-failed")
            self.assertTrue((run_dir / "provenance" / "run.json").is_file())

    def test_failed_input_validation_stops_the_run_before_lifton(self) -> None:
        """The input report is kept as evidence, and LiftOn never starts on invalid inputs."""
        with tempfile.TemporaryDirectory() as tmp:
            run_dir, config_path, bin_dir, _env = self.prepare(Path(tmp))
            broken_gff3 = Path(tmp) / "broken.gff3"
            broken_gff3.write_text(
                "##gff-version 3\nchr1\tsrc\tmRNA\t1\t10\t.\t+\t.\tID=m1;Parent=missing\n",
                encoding="utf-8",
            )
            config_path.write_text(
                config_path.read_text(encoding="utf-8").replace(
                    str(FIXTURES_DIR / "reference.gff3"), str(broken_gff3)
                ),
                encoding="utf-8",
            )
            started = Path(tmp) / "lifton-started"
            env = fake_lifton_environment(bin_dir, "interrupt", FAKE_LIFTON_STARTED=str(started))

            result = run_snakemake(run_dir, config_path, env=env)

            self.assertNotEqual(result.returncode, 0)
            report = json.loads(
                (run_dir / "results" / "input-validation.json").read_text(encoding="utf-8")
            )
            self.assertEqual(report["status"], "failed")
            self.assertFalse(started.exists())
            self.assertFalse((run_dir / "results" / "annotation" / "lifton.raw.gff3").exists())
            self.assertIn(
                "input-validation.json",
                (run_dir / "logs" / "transfer-annotation.log").read_text(encoding="utf-8"),
            )

    def test_interrupted_run_resumes_in_the_same_workspace(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            temp_dir = Path(tmp)
            run_dir, config_path, bin_dir, _env = self.prepare(temp_dir)
            started = temp_dir / "lifton-started"
            env = fake_lifton_environment(
                bin_dir, "interrupt", FAKE_LIFTON_STARTED=str(started)
            )
            command = [
                SNAKEMAKE_BIN,
                "--snakefile",
                str(WORKFLOW_DIR / "Snakefile"),
                "--directory",
                str(run_dir),
                "--configfile",
                str(config_path),
                "--cores",
                "1",
            ]
            process = subprocess.Popen(
                command,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                env=env,
                start_new_session=True,
            )
            try:
                deadline = time.monotonic() + 20
                while (
                    not started.exists()
                    and process.poll() is None
                    and time.monotonic() < deadline
                ):
                    time.sleep(0.05)
                if not started.exists():
                    stdout, stderr = terminate_process_group(process)
                    self.fail(
                        f"synthetic LiftOn did not start\nstdout:\n{stdout}\nstderr:\n{stderr}"
                    )

                resolved_reference = run_dir / "resolved" / "reference.fasta"
                resolved_reference_mtime = resolved_reference.stat().st_mtime_ns
                terminate_process_group(process)
                self.assertNotEqual(process.returncode, 0)
                self.assertFalse((run_dir / "results" / "summary.json").exists())

                resumed = run_snakemake(
                    run_dir,
                    config_path,
                    "--rerun-incomplete",
                    env=fake_lifton_environment(bin_dir),
                )

                self.assertEqual(resumed.returncode, 0, resumed.stderr)
                summary = json.loads(
                    (run_dir / "results" / "summary.json").read_text(encoding="utf-8")
                )
                self.assertEqual(summary["status"], "completed")
                self.assertEqual(resolved_reference.stat().st_mtime_ns, resolved_reference_mtime)
                self.assertTrue((run_dir / "provenance" / "run.json").is_file())
            finally:
                terminate_process_group(process)


@unittest.skipUnless(SNAKEMAKE_BIN and CONDA_BIN, "snakemake and conda must be installed on PATH")
@unittest.skipUnless(
    RUN_CONDA_INTEGRATION,
    "set RUN_SNAKEMAKE_CONDA_INTEGRATION=1 to provision and test rule environments",
)
class CondaDeploymentExecutionTests(unittest.TestCase):
    """Exercises Snakemake's supported per-rule Conda deployment path.

    This opt-in test can download packages and is therefore kept separate
    from the dependency-free default test suite.
    """

    def test_full_pipeline_with_snakemake_managed_environments(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "runs" / "test-run"
            run_dir.mkdir(parents=True)
            config_path = write_local_config(run_dir)

            result = run_snakemake(run_dir, config_path, "--use-conda")

            self.assertEqual(result.returncode, 0, result.stderr)
            validation = json.loads(
                (run_dir / "results" / "validation.json").read_text(encoding="utf-8")
            )
            self.assertEqual(validation["status"], "passed")


@unittest.skipUnless(SNAKEMAKE_BIN, "snakemake is not installed on PATH")
@unittest.skipUnless(
    LIFTON_TOOLING_AVAILABLE and shutil.which("gffread") and shutil.which("parasail_aligner"),
    "LiftOn and sequence tools must all be installed on PATH"
)
class FullPipelineExecutionTests(unittest.TestCase):
    """Runs the real LiftOn stage end to end when lifton, miniprot, and
    minimap2 are available directly on PATH, for example while executing
    tests inside the environment pinned by `workflows/annotation-transfer/envs/lifton/environment.yaml`.
    CI installations without those scientific tools skip these tests."""

    def test_full_pipeline_on_the_synthetic_fixtures(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "runs" / "test-run"
            run_dir.mkdir(parents=True)
            config_path = write_local_config(run_dir)

            result = run_snakemake(run_dir, config_path)

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue((run_dir / "results" / "annotation" / "lifton.raw.gff3").is_file())
            diagnostics = run_dir / "results" / "annotation" / "lifton_output"
            self.assertTrue(diagnostics.is_dir())
            self.assertTrue((diagnostics / "liftoff" / "liftoff.gff3").is_file())
            self.assertTrue((diagnostics / "miniprot" / "miniprot.gff3").is_file())
            raw = (run_dir / "results" / "annotation" / "lifton.raw.gff3").read_text(
                encoding="utf-8"
            )
            self.assertIn("chr1\tLiftOn\tgene\t1031\t1430", raw)
            self.assertIn("chr2\tLiftOn\tgene\t831\t1130", raw)

            validation = json.loads(
                (run_dir / "results" / "validation.json").read_text(encoding="utf-8")
            )
            self.assertEqual(validation["status"], "passed")

            details = run_dir / "results" / "feature-transfer.tsv"
            metrics_path = run_dir / "results" / "metrics.json"
            summary_path = run_dir / "results" / "summary.json"
            self.assertTrue(details.is_file())
            self.assertTrue(metrics_path.is_file())
            self.assertTrue(summary_path.is_file())
            metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
            summary = json.loads(summary_path.read_text(encoding="utf-8"))
            self.assertEqual(metrics["workflow"], {"id": "annotation-transfer", "version": 1})
            self.assertEqual(metrics["transfer"]["reference_features"], 2)
            self.assertEqual(metrics["transfer"]["mapped_features"], 2)
            self.assertEqual(summary["metrics"]["payload"], metrics)
            self.assertTrue(summary["source_evidence"]["raw_gff3"]["available"])

            artifacts = json.loads((run_dir / "artifacts.yaml").read_text(encoding="utf-8"))
            provenance = json.loads(
                (run_dir / "provenance" / "run.json").read_text(encoding="utf-8")
            )
            records = {record["id"]: record for record in artifacts["artifacts"]}
            self.assertIn("raw-gff3", records)
            self.assertEqual(records["resolved-reference-fasta"]["origin"], "imported")
            self.assertEqual(provenance["workflow"]["id"], "annotation-transfer")
            self.assertEqual(provenance["resources"]["effective_cpus"], 1)


if __name__ == "__main__":
    unittest.main()
