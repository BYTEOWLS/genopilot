"""Restricted Snakemake refresh and interrupted-publication contracts."""

import json
from pathlib import Path
import tempfile
import unittest
import os

from ._load import load_script, WORKFLOW_DIR
from . import test_snakefile_direct_execution as direct

refresh = load_script("refresh_assessment")


class RefreshPublicationTests(unittest.TestCase):
    def test_interruption_keeps_pending_and_retry_preserves_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            before = Path.cwd()
            try:
                os.chdir(root)
                for name in refresh.SOURCES:
                    path = Path(name)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    if name in {"results/sequences", "results/annotation/lifton_output"}:
                        path.mkdir(exist_ok=True)
                    else:
                        path.write_text("synthetic retained source")
                index = Path("results/sequences/index.json")
                index.write_text(json.dumps({"schema_version": 1, "status": "ready", "genes": []}))
                config = {"schema_version": 2, "workflow_id": "annotation-transfer", "workflow_version": 1}
                artifacts = {
                    "schema_version": 1,
                    "artifacts": [
                        {"path": name, "stage": "sequence-evidence",
                         "checksum": refresh.checksum_record(Path(name))[0],
                         "configuration_checksum": refresh.canonical_json_checksum(config)}
                        for name in refresh.SOURCES if name != "config.yaml"
                    ],
                }
                Path("artifacts.yaml").write_text(json.dumps(artifacts))
                refresh.begin(config)
                first = refresh.PENDING.read_bytes()
                self.assertTrue(refresh.PENDING.exists())
                # A cancelled/failed attempt never calls finish. An explicit retry records a new request.
                refresh.begin(config)
                self.assertNotEqual(refresh.PENDING.read_bytes(), first)
                self.assertEqual(len(list(Path("logs/assessment-refresh").glob("*.json"))), 2)
                for name in refresh.OUTPUTS:
                    path = Path(name)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    if name != "artifacts.yaml":
                        path.write_text("synthetic refreshed output")
                Path("results/summary.json").write_text(json.dumps({"schema_version": 1}))
                retained = refresh.source_checksums()
                refresh.finish()
                self.assertFalse(refresh.PENDING.exists())
                completion = json.loads(refresh.COMPLETION.read_text())
                self.assertEqual(completion["assessment_schema_version"], 1)
                self.assertEqual(completion["source_checksums"], retained)
                self.assertEqual(completion["output_checksums"].keys(), set(refresh.OUTPUTS))
                # A source change while assessment is running refuses completion and keeps the guard.
                refresh.begin(config)
                Path("resolved/target.fasta").write_text("changed externally")
                with self.assertRaisesRegex(ValueError, "changed during refresh"):
                    refresh.finish()
                self.assertTrue(refresh.PENDING.exists())
                with self.assertRaisesRegex(ValueError, "recorded checksum"):
                    refresh.begin(config)
            finally:
                os.chdir(before)


@unittest.skipUnless(direct.SNAKEMAKE_BIN, "pinned snakemake is not installed on PATH")
class DirectAssessmentRefreshTests(unittest.TestCase):
    def test_refresh_only_runs_assessment_and_preserves_every_upstream_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            run, config, _, env = direct.DirectExecutionContractTests().prepare(Path(tmp))
            first = direct.run_snakemake(run, config, env=env)
            self.assertEqual(first.returncode, 0, first.stderr)
            upstream = [p for name in ("resolved", "results/sequences", "results/annotation")
                        for p in (run / name).rglob("*") if p.is_file()]
            saved = {str(path): (path.read_bytes(), path.stat().st_mtime_ns) for path in upstream}
            events = run / "refresh-preview.jsonl"
            env["PYTHONPATH"] = str(direct.LOGGING_DIR)
            args = ["provenance/assessment-refresh.json", "--forcerun", "begin_assessment_refresh",
                    "summarize_annotation_transfer", "--rerun-incomplete", "--keep-incomplete"]
            preview = direct.run_snakemake(run, config, *args, "--dry-run", "--logger", "genopilot-run-events",
                "--logger-genopilot-run-events-path", str(events), env=env, snakefile=WORKFLOW_DIR / "assessment.smk")
            self.assertEqual(preview.returncode, 0, preview.stderr)
            plans = [json.loads(line) for line in events.read_text().splitlines()]
            jobs = [event["jobs"] for event in plans if event.get("type") == "run-info"][-1]
            self.assertEqual(set(jobs), {"begin_assessment_refresh", "summarize_annotation_transfer",
                "record_annotation_transfer_provenance", "write_citation", "finish_assessment_refresh"})
            env["FAKE_LIFTON_MODE"] = "fail"
            result = direct.run_snakemake(run, config, *args, env=env, snakefile=WORKFLOW_DIR / "assessment.smk")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse((run / refresh.PENDING).exists())
            self.assertTrue((run / refresh.COMPLETION).is_file())
            self.assertEqual(json.loads((run / "results/summary.json").read_text())["schema_version"], 1)
            self.assertEqual({str(path): (path.read_bytes(), path.stat().st_mtime_ns) for path in upstream}, saved)
            # Missing upstream evidence cannot be regenerated: its rules do not exist in this workflow.
            (run / "resolved/target.fasta").unlink()
            missing = direct.run_snakemake(run, config, *args, "--dry-run", env=env, snakefile=WORKFLOW_DIR / "assessment.smk")
            self.assertNotEqual(missing.returncode, 0)
            self.assertFalse((run / "resolved/target.fasta").exists())
