"""Synthetic execution-health and literal protein-equality contracts."""

import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from ._load import load_script
from . import test_collect_transfer_metrics as fixtures

health = load_script("execution_health")
assessment = load_script("protein_assessment")
collector = load_script("collect_transfer_metrics")


def manifest(status="success", count=0, failures=None):
    return {
        "schema_version": 2,
        "run": {"status": status},
        "counts": {"pipeline_failures": count},
        "failures": [] if failures is None else failures,
    }


def option(tid="mrna1", reference="MA*", target="MA*", copy=0):
    return {
        "reference_transcript": tid,
        "target_transcript": tid,
        "target_id": "gene1" if copy == 0 else "gene1_1",
        "copy_number": copy,
        "diagnostics": {
            role: {"has_cds": True, "unsupported_translation": False}
            for role in ("reference", "target")
        },
        "comparisons": {
            "protein": {
                "reference": {"status": "ready", "sequence": reference},
                "target": {"status": "ready", "sequence": target},
            },
        },
    }


def write_evidence(directory, options):
    directory.mkdir(parents=True, exist_ok=True)
    name = "genes/" + hashlib.sha256(b"gene1").hexdigest() + ".json"
    (directory / "genes").mkdir(exist_ok=True)
    (directory / "index.json").write_text(json.dumps({
        "schema_version": 1,
        "status": "ready",
        "genes": [{"reference_id": "gene1", "path": name}],
    }))
    (directory / name).write_text(json.dumps({"reference_id": "gene1", "options": options}))


class ExecutionHealthTests(unittest.TestCase):
    def test_supported_health_and_unknown_versions(self):
        self.assertEqual(health.execution_health(manifest())["status"], "healthy")
        self.assertEqual(health.execution_health(manifest("partial_success", 2, [{}, {}]))["status"], "degraded")
        self.assertEqual(health.execution_health(manifest("failed"))["status"], "degraded")
        self.assertEqual(health.execution_health({"schema_version": 1})["status"], "unknown")
        self.assertEqual(health.execution_health(manifest("future"))["status"], "unknown")

    def test_malformed_and_contradictory_supported_health_is_refused(self):
        for value in (manifest("success", 1, [{}]), manifest("success", 0, [{}]),
                      manifest("partial_success"), manifest(count=-1), manifest(count=True),
                      manifest(failures=["unstructured"])):
            with self.subTest(value=value), self.assertRaises(ValueError):
                health.execution_health(value)

    def test_partial_execution_and_structural_failure_are_both_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            args = fixtures.CollectTransferMetricsTests().prepare(Path(tmp))
            path = args.diagnostics / "run_manifest.json"
            source = json.loads(path.read_text())
            source.update(manifest("partial_success", 2, [{}, {}]))
            source["counts"].update({
                "reference_features": 3,
                "mapped_reference_features": 2,
                "emitted_feature_copies": 3,
                "miniprot_rescued_genes": 1,
            })
            path.write_text(json.dumps(source))
            args.validation.write_text(json.dumps({
                "status": "failed",
                "gff3": {"errors": ["synthetic structural failure"], "warnings": []},
            }))
            metrics, summary, _, _ = collector.collect(args)
            self.assertEqual(summary["status"], "transfer-degraded")
            self.assertEqual(summary["execution_health"]["pipeline_failures"], 2)
            self.assertEqual(metrics["validation"]["status"], "failed")
            self.assertIn("also failed", summary["status_explanation"])


class ProteinAssessmentTests(unittest.TestCase):
    def assess(self, options, expected=None):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            write_evidence(directory, options)
            return assessment.ProteinEvidence(directory).assess("gene1", "gene1", expected or {"mrna1"})[0]

    def test_literal_equality_keeps_stops_and_ignores_additional_gene_copies(self):
        self.assertEqual(self.assess([option(), option(target="DIFFERENT", copy=1)]), "equal")
        for target in ("MA", "MA**", "MV*", "MAA*"):
            with self.subTest(target=target):
                self.assertEqual(self.assess([option(target=target)]), "different")

    def test_all_coding_transcripts_are_required(self):
        self.assertEqual(self.assess([option(), option("mrna2")], {"mrna1", "mrna2"}), "equal")
        self.assertEqual(self.assess([option(), option("mrna2", target="MV*")], {"mrna1", "mrna2"}), "different")
        self.assertEqual(self.assess([option()], {"mrna1", "mrna2"}), "unverified")
        self.assertEqual(self.assess([option(), option()]), "unverified")
        self.assertEqual(self.assess([option(), option("")]), "unverified")

    def test_unavailable_exports_translation_and_correspondence_are_unverified(self):
        for mutate in (
            lambda o: o["diagnostics"]["target"].update({"unsupported_translation": True}),
            lambda o: o["diagnostics"]["reference"].update({"has_cds": False}),
            lambda o: o["comparisons"]["protein"]["target"].update({"status": "unavailable"}),
            lambda o: o.update({"target_transcript": "unknown"}),
            lambda o: o.update({"target_id": "wrong-copy"}),
        ):
            item = option()
            mutate(item)
            self.assertEqual(self.assess([item]), "unverified")

    def test_disagreement_adds_review_without_rewriting_lifton_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            args = fixtures.CollectTransferMetricsTests().prepare(Path(tmp))
            args.reference_gff3.write_text(args.reference_gff3.read_text() +
                "chr1\tfixture\tCDS\t1\t9\t.\t+\t0\tID=cds1;Parent=mrna1\n")
            directory = args.details.parent / "sequences"
            write_evidence(directory, [option(target="MV*")])
            metrics, _, rows, _ = collector.collect(args)
            self.assertEqual(rows[0]["protein_category"], "unchanged")
            self.assertEqual(rows[0]["minimum_protein_identity"], 0.9996)
            self.assertEqual(rows[0]["mutations"], "synonymous")
            self.assertEqual(rows[0]["protein_equality"], "different")
            self.assertEqual(rows[0]["review_reasons"], "sequence_disagreement")
            self.assertEqual(metrics["proteins"]["genes_by_match"], {
                "exact_match": 0, "near_match": 0, "needs_review": 3, "unverified": 0,
            })
            write_evidence(directory, [option()])
            args.raw_gff3.write_text(args.raw_gff3.read_text().replace("mutation=synonymous", "mutation=frameshift"))
            _, _, rows, _ = collector.collect(args)
            self.assertEqual(rows[0]["protein_equality"], "equal")
            self.assertEqual(rows[0]["review_reasons"], "disrupted")
