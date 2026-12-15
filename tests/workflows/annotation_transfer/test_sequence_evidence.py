"""Synthetic sequence contracts; no provisioned environment is needed for unit tests."""
import json
from math import isqrt
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from ._load import load_script

sequence = load_script("sequence_evidence")
from ..shared._load import load_script as load_support, PROJECT_ROOT
SUPPORT = PROJECT_ROOT / "workflows/support/sequence-comparison"
sys.path.insert(0, str(SUPPORT / "scripts"))
import sequence_io
alignment = load_support("sequence_alignment", SUPPORT / "scripts")
inspection_script = load_support("inspect_sequence", SUPPORT / "scripts")
model_script = load_support("compare_sequences", SUPPORT / "scripts")
from request_context import support_fingerprint
FIXTURES = Path(__file__).resolve().parents[2] / "fixtures" / "annotation-sequences"


def prepare_run(root: Path) -> None:
    for source, target in (
        ("reference.fasta", "resolved/reference.fasta"),
        ("reference.gff3", "resolved/reference.gff3"),
        ("target.fasta", "resolved/target.fasta"),
        ("target.gff3", "results/annotation/lifton.raw.gff3"),
    ):
        destination = root / target
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(FIXTURES / source, destination)
    (root / "results/validation.json").write_text('{"status":"passed"}')
    for name, content in (
        ("stats/mapped_feature.txt", "g1\t2\tcoding\n"),
        ("stats/unmapped_features.txt", "g2\tcoding\n"),
        ("intermediate_files/auto_feature_types.txt", "gene\n"),
        ("stats/extra_copy_features.txt", "g1\t2\tcoding\n"),
        ("stats/completeness_by_feature_type.txt", "feature_type\tn_reference\tn_lifted\tn_missed\tn_extra_copies\tn_target\tpct_recovered\ngene\t2\t1\t1\t1\t2\t0.5\n"),
        ("run_manifest.json", json.dumps({"counts": {"reference_features": 2, "mapped_reference_features": 1, "emitted_feature_copies": 2, "miniprot_rescued_genes": 0}})),
    ):
        path = root / "results/annotation/lifton_output" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)


class FakeTools:
    """Deterministic command adapter, not an alternative production implementation."""
    def __init__(self):
        self.commands = []

    def __call__(self, argv, **kwargs):
        self.commands.append(argv)
        if argv == ["gffread", "--version"]:
            return subprocess.CompletedProcess(argv, 0, stdout="synthetic", stderr="")
        if argv[0] == "parasail_aligner":
            if "-v" in argv:
                return subprocess.CompletedProcess(argv, 0, stdout="parasail version: 0.0.0\n", stderr="")
            left = sequence.read_fasta(Path(argv[argv.index("-f") + 1]))[0]["reference"]
            right = sequence.read_fasta(Path(argv[argv.index("-q") + 1]))[0]["target"]
            width = max(len(left), len(right))
            Path(argv[argv.index("-g") + 1]).write_text(
                f"reference 1 {left.ljust(width, '-')} {len(left)}\n"
                f"target 1 {right.ljust(width, '-')} {len(right)}\n"
            )
        elif argv[0] == "gffread":
            ref = argv[1] == "resolved/reference.gff3"
            cds = {"t1": "ATGGCCTAA", "t2": "ATGGCCTAA", "t3": "ATGAAATAA"} if ref else {"t1": "ATGGCTTAA", "t1_1": "ATGGCCTAA", "unmatched": "ATGGCCTAA"}
            transcripts = cds
            coding_ids = {parent for record in sequence.read_gff(Path(argv[1])) if record["type"] == "CDS" for parent in record["parents"]}
            cds = {key: value for key, value in cds.items() if key in coding_ids}
            proteins = {key: "MK" if key == "t3" else "MA" for key in cds}
            for flag, records in (("-w", transcripts), ("-x", cds), ("-y", proteins)):
                Path(argv[argv.index(flag) + 1]).write_text("".join(f">{key}\n{value}\n" for key, value in records.items()))
            Path(argv[argv.index("-o") + 1]).write_text(Path(argv[1]).read_text())
        else:
            raise AssertionError(argv)
        return subprocess.CompletedProcess(argv, 0, stdout="", stderr="")


class SequenceEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        previous = Path.cwd()
        os.chdir(self.root)
        self.addCleanup(os.chdir, previous)
        prepare_run(self.root)
        self.tools = FakeTools()

    def load_genes(self):
        sequence.prepare(Path("results/sequences"), self.tools)
        index = json.loads(Path("results/sequences/index.json").read_text())
        genes = {entry["reference_id"]: json.loads((Path("results/sequences") / entry["path"]).read_text()) for entry in index["genes"]}
        return index, genes

    def test_inventory_preserves_isoforms_copies_unmatched_and_untransferred(self):
        index, genes = self.load_genes()
        self.assertEqual(set(genes), {"g1", "g2"})
        options = genes["g1"]["options"]
        self.assertEqual(len(options), 5)
        primary = options[0]
        self.assertEqual(primary["comparisons"]["protein"]["reference"]["sequence"], "MA*")
        self.assertEqual(primary["comparisons"]["protein"]["status"], "pending")
        self.assertEqual(primary["comparisons"]["cds"]["status"], "pending")
        self.assertFalse(any(argv[0] == "parasail_aligner" for argv in self.tools.commands))
        self.assertEqual(set(index["tool_versions"]), {"gffread"})
        self.assertEqual(options[1]["comparisons"]["protein"]["status"], "unavailable")
        self.assertEqual(options[2]["target_transcript"], "t1_1")
        self.assertEqual(options[4]["reference_transcript"], "")
        lost = genes["g2"]["options"][0]
        self.assertEqual(lost["comparisons"]["genomic"]["reference"]["sequence"], "ATGAAATAA")
        self.assertEqual(lost["comparisons"]["genomic"]["reference"]["step"], -1)
        self.assertEqual(lost["comparisons"]["protein"]["reference"]["sequence"], "MK*")
        self.assertEqual(lost["comparisons"]["protein"]["status"], "unavailable")
        self.assertEqual(genes["g2"]["contig_suggestions"], [{"target": "NC_synthetic", "origin": "identifier-or-header-alias"}])
        self.assertNotIn("alignment_policy", index)
        for argv in self.tools.commands:
            if argv[0] == "gffread" and "-g" in argv:
                self.assertFalse(any(flag in argv for flag in ("-V", "-J", "-H", "--adj-stop", "-M")))

    def test_transcripts_without_cds_keep_identity_exports_and_missing_cds_diagnostics(self):
        for path, transcript in ((Path("resolved/reference.gff3"), "t2"), (Path("results/annotation/lifton.raw.gff3"), "t1"), (Path("results/annotation/lifton.raw.gff3"), "unmatched")):
            path.write_text("".join(line for line in path.read_text().splitlines(True) if not ("\tCDS\t" in line and line.rstrip().endswith(f"Parent={transcript}"))))
        annotations = {path: path.read_bytes() for path in (Path("resolved/reference.gff3"), Path("results/annotation/lifton.raw.gff3"))}
        _, genes = self.load_genes()
        primary = next(option for option in genes["g1"]["options"] if option["reference_transcript"] == "t1" and option["copy_number"] == 0)
        self.assertEqual(primary["target_transcript"], "t1")
        self.assertEqual(primary["transcript_lengths"]["target"], 9)
        self.assertFalse(primary["diagnostics"]["target"]["has_cds"])
        self.assertEqual(primary["diagnostics"]["target"]["starting_phase"], "not-applicable")
        self.assertEqual(primary["comparisons"]["protein"]["target"]["status"], "unavailable")
        self.assertIn("no annotated CDS", primary["comparisons"]["protein"]["target"]["reason"])
        self.assertEqual(primary["comparisons"]["genomic"]["status"], "pending")
        reference = next(option for option in genes["g1"]["options"] if option["reference_transcript"] == "t2")
        self.assertFalse(reference["diagnostics"]["reference"]["has_cds"])
        unmatched = next(option for option in genes["g1"]["options"] if option["target_transcript"] == "unmatched")
        self.assertFalse(unmatched["diagnostics"]["target"]["has_cds"])
        self.assertEqual(unmatched["transcript_lengths"]["target"], 9)
        self.assertIn("t1", sequence.read_fasta(Path("results/sequences/target.transcripts.fna"))[0])
        for path, original in annotations.items():
            self.assertEqual(path.read_bytes(), original)

    def test_validation_failure_is_explicit_and_never_extracts(self):
        Path("results/validation.json").write_text('{"status":"failed"}')
        sequence.prepare(Path("results/sequences"), self.tools)
        index = json.loads(Path("results/sequences/index.json").read_text())
        self.assertEqual(index["status"], "unavailable")
        self.assertFalse(any("-w" in argv for argv in self.tools.commands))

    def test_ambiguity_is_not_exact_identity(self):
        self.assertEqual(alignment.symbol_relation("N", "N"), ":")
        self.assertEqual(alignment.symbol_relation("A", "R"), ":")
        self.assertEqual(alignment.symbol_relation("C", "R"), ".")
        self.assertEqual(alignment.symbol_relation("B", "D", True), ":")
        self.assertEqual(alignment.symbol_relation("X", "X", True), ":")
        result = alignment.compare(sequence.sequence_record("N"), sequence.sequence_record("N"), False, [], self.tools)
        self.assertEqual(result["identity"], 0)

    def test_soft_masked_bases_keep_their_case_and_compare_as_capitals(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            fasta = Path(temp_dir) / "genome.fasta"
            fasta.write_text(">c1\nACgtNN\n", encoding="utf-8")
            genome, _ = sequence_io.read_fasta(fasta)
        self.assertEqual(genome["c1"], "ACgtNN")
        reverse = sequence_io.genomic_sequence(genome, {"seqid": "c1", "start": 1, "end": 4, "strand": "-"})
        self.assertEqual(reverse["sequence"], "acGT")
        self.assertEqual(alignment.symbol_relation("a", "A"), "|")
        self.assertEqual(alignment.symbol_relation("n", "a"), ":")
        result = alignment.compare(sequence.sequence_record("ACgt"), sequence.sequence_record("acGT"), False, [], self.tools)
        self.assertEqual((result["aligned_reference"], result["aligned_target"], result["identity"]), ("ACgt", "acGT", 1))

    def test_limits_timeout_execution_error_and_corrupt_alignment_are_distinct(self):
        over_budget = isqrt(alignment.MAX_ALIGNMENT_CELLS) + 1
        left = sequence.sequence_record("A" * over_budget)
        right = sequence.sequence_record("C" * over_budget)
        self.assertEqual(alignment.compare(left, right, False, [], self.tools)["status"], "unavailable")
        self.assertFalse(self.tools.commands)
        def timeout(argv, **kwargs):
            raise subprocess.TimeoutExpired(argv, 1)
        self.assertEqual(alignment.compare(sequence.sequence_record("A"), sequence.sequence_record("C"), False, [], timeout)["status"], "unavailable")
        def failure(argv, **kwargs):
            raise subprocess.CalledProcessError(2, argv)
        with self.assertRaises(subprocess.CalledProcessError):
            alignment.compare(sequence.sequence_record("A"), sequence.sequence_record("C"), False, [], failure)
        def corrupt(argv, **kwargs):
            Path(argv[argv.index("-g") + 1]).write_text("reference 1 A 1\ntarget 1 G 1\n")
        with self.assertRaises(ValueError):
            alignment.compare(sequence.sequence_record("A"), sequence.sequence_record("C"), False, [], corrupt)

    def test_long_transcript_comparison_runs_within_the_bounded_budget(self):
        left = sequence.sequence_record("ACGT" * 3593)
        right = sequence.sequence_record("ACGT" * 3617)
        commands = []
        result = alignment.compare(left, right, False, commands, self.tools)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["aligned_reference"].replace("-", ""), left["sequence"])
        self.assertEqual(result["aligned_target"].replace("-", ""), right["sequence"])
        self.assertEqual(len(commands), 1)

    def test_partial_phase_and_exception_are_not_claimed_complete(self):
        records = sequence.read_gff(Path("resolved/reference.gff3"))
        model = sequence.transcript_models(records)["t1"]
        model["cds"][0]["phase"] = "1"
        diag = sequence.translation_diagnostic(model, sequence.sequence_record("ATGGCCTAA"), sequence.sequence_record("MA"))
        self.assertEqual(diag["start"], "missing-or-partial")
        shifted = sequence.translation_diagnostic(model, sequence.sequence_record("TGGCCTAA"), sequence.sequence_record("WP"))
        self.assertEqual(shifted["stop"], "missing-or-partial")
        internal = sequence.translation_diagnostic(model, sequence.sequence_record("ATGTAATAA"), sequence.sequence_record("M*"))
        self.assertEqual(internal["internal_stops"], 1)
        model["attrs"]["transl_table"] = "4"
        self.assertTrue(sequence.translation_diagnostic(model, sequence.sequence_record("ATG"), sequence.sequence_record("M"))["unsupported_translation"])
        model["attrs"]["transl_table"] = "1"
        model["attrs"]["transl_except"] = "exception"
        self.assertTrue(sequence.translation_diagnostic(model, sequence.sequence_record("ATG"), sequence.sequence_record("M"))["unsupported_translation"])

    def test_saved_inspection_is_genomic_unverified_and_checksummed(self):
        self.load_genes()
        decision = Path("decisions/sequence-inspections/choice.yaml")
        inventory = json.loads(Path("results/sequences/index.json").read_text())
        context = lambda gene: {
            "gene_path": "results/sequences/" + next(item["path"] for item in inventory["genes"] if item["reference_id"] == gene),
            "support_sha256": support_fingerprint(),
        }
        def save(gene, target):
            record = context(gene)
            record["gene_sha256"] = sequence_io.checksum(Path(record["gene_path"]))
            sequence.write_json(decision, {**record, "reference_id": gene, "target_contig": target, "origin": "user-selected"})
        save("g2", "NC_synthetic")
        output = Path("results/sequence-inspections/choice/comparison.json")
        inspection_script.inspect(decision, output, self.tools)
        result = json.loads(output.read_text())
        self.assertEqual(result["evidence"], "same-coordinate-unverified")
        self.assertEqual(result["comparison"]["target"]["sequence"], "CCCGGCCAT")
        provenance = json.loads(output.with_name("provenance.json").read_text())
        self.assertEqual(provenance["artifact"]["sha256"], sequence_io.checksum(output))
        self.assertEqual(provenance["origin"], "generated")
        self.assertNotIn("protein", result)
        save("g1", "short")
        inspection_script.inspect(decision, output, self.tools)
        self.assertTrue(json.loads(output.read_text())["comparison"]["target"]["clipped"])
        save("g2", "short")
        inspection_script.inspect(decision, output, self.tools)
        self.assertEqual(json.loads(output.read_text())["comparison"]["target"]["status"], "unavailable")

    def test_model_support_compares_only_the_selected_mode_and_rejects_changed_inputs(self):
        index, _ = self.load_genes()
        source = Path("results/sequences") / next(item["path"] for item in index["genes"] if item["reference_id"] == "g1")
        decision = Path("decisions/selected.yaml")
        request = {
            "reference_id": "g1", "gene_path": str(source), "gene_sha256": sequence_io.checksum(source),
            "support_sha256": support_fingerprint(), "option_index": 0, "mode": "cds",
        }
        sequence.write_json(decision, request)
        output = Path("results/selected/comparison.json")
        model_script.prepare(decision, output, self.tools)
        artifact = json.loads(output.read_text())
        self.assertEqual(artifact["evidence"], "transferred-model")
        self.assertEqual(artifact["comparison"]["markers"], "|||||.|||")
        self.assertEqual(sum(argv[0] == "parasail_aligner" and "-v" not in argv for argv in self.tools.commands), 1)
        source.write_text(source.read_text() + "\n")
        count = len(self.tools.commands)
        with self.assertRaisesRegex(ValueError, "evidence changed"):
            model_script.prepare(decision, output, self.tools)
        self.assertEqual(len(self.tools.commands), count)
        request["gene_sha256"] = sequence_io.checksum(source)
        request["support_sha256"] = "0" * 64
        sequence.write_json(decision, request)
        with self.assertRaisesRegex(ValueError, "workflow changed"):
            model_script.prepare(decision, output, self.tools)
        self.assertEqual(len(self.tools.commands), count)

    def test_contig_matching_keeps_conflicting_suggestions_and_ignores_file_order(self):
        ref = [{"id": "r", "aliases": ["1"]}]
        target = [{"id": "other", "aliases": []}, {"id": "nc", "aliases": ["1"]}]
        rows = [{"reference_seqid": "r", "status": "mapped", "target_seqid": "other"}] * 2
        self.assertEqual(len(sequence.contig_matches(ref, target, rows)["r"]), 2)
        self.assertEqual(sequence.contig_matches(ref, target[:1], [])["r"], [])


@unittest.skipUnless(shutil.which("gffread") and shutil.which("parasail_aligner"), "pinned sequence tools are not on PATH")
class RealSequenceToolsTests(unittest.TestCase):
    """Real extraction/alignment complements the dependency-free contract tests."""
    setUp = SequenceEvidenceTests.setUp

    def test_real_transcript_without_cds_remains_in_comparisons(self):
        path = Path("results/annotation/lifton.raw.gff3")
        path.write_text("".join(line for line in path.read_text().splitlines(True) if not ("\tCDS\t" in line and line.rstrip().endswith("Parent=t1"))))
        original = path.read_bytes()
        sequence.prepare(Path("results/sequences"))
        index = json.loads(Path("results/sequences/index.json").read_text())
        gene = json.loads((Path("results/sequences") / index["genes"][0]["path"]).read_text())
        primary = next(option for option in gene["options"] if option["reference_transcript"] == "t1" and option["copy_number"] == 0)
        self.assertEqual(primary["target_transcript"], "t1")
        self.assertEqual(primary["transcript_lengths"]["target"], 9)
        self.assertFalse(primary["diagnostics"]["target"]["has_cds"])
        self.assertEqual(primary["comparisons"]["protein"]["target"]["status"], "unavailable")
        self.assertEqual(path.read_bytes(), original)

    @unittest.skipUnless(os.environ.get("RUN_LARGE_SEQUENCE_COMPARISON_TESTS") == "1" and not os.environ.get("GITHUB_ACTIONS"), "large-memory alignment is local opt-in only")
    def test_real_long_transcript_alignment(self):
        left = "ACGT" * 3593
        right = left[:7000] + "A" * 96 + left[7000:]
        result = alignment.compare(sequence.sequence_record(left), sequence.sequence_record(right), False, [])
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["aligned_reference"].replace("-", ""), left)
        self.assertEqual(result["aligned_target"].replace("-", ""), right)

    def test_real_extraction_and_global_alignment(self):
        sequence.prepare(Path("results/sequences"))
        index = json.loads(Path("results/sequences/index.json").read_text())
        first = json.loads((Path("results/sequences") / index["genes"][0]["path"]).read_text())
        primary = first["options"][0]
        self.assertEqual(primary["comparisons"]["protein"]["reference"]["sequence"], "MA*")
        self.assertEqual(primary["comparisons"]["cds"]["target"]["sequence"], "ATGGCTTAA")
        self.assertEqual(primary["transcript_lengths"]["reference"], 9)
        result = alignment.compare(sequence.sequence_record("ACGT"), sequence.sequence_record("ACGTT"), False, [])
        self.assertIn("-", result["aligned_reference"])
        self.assertEqual(result["aligned_target"].replace("-", ""), "ACGTT")
        self.assertEqual(result["identity"], 0.8)
        fasta = Path("resolved/stop-test.fasta")
        fasta.write_text(">stop\nATGTAATAA\n")
        gff = Path("resolved/stop-test.gff3")
        gff.write_text("##gff-version 3\nstop\tf\tgene\t1\t9\t.\t+\t.\tID=g\nstop\tf\tmRNA\t1\t9\t.\t+\t.\tID=t;Parent=g\nstop\tf\tCDS\t1\t9\t.\t+\t0\tParent=t\n")
        exports = sequence.extract("stops", gff, fasta, Path("results/sequences"), [])
        self.assertEqual(exports["protein"]["t"], "M*")
        model = sequence.transcript_models(sequence.read_gff(gff))["t"]
        diagnostic = sequence.translation_diagnostic(model, sequence.sequence_record(exports["cds"]["t"]), sequence.sequence_record(exports["protein"]["t"]))
        self.assertEqual(diagnostic["internal_stops"], 1)
        self.assertEqual(diagnostic["stop"], "present")
