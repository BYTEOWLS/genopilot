"""Extract sequence evidence without running pairwise alignments."""

rule prepare_sequence_evidence:
    input:
        reference="resolved/reference.fasta",
        annotation="resolved/reference.gff3",
        target="resolved/target.fasta",
        raw="results/annotation/lifton.raw.gff3",
        validation="results/validation.json",
        diagnostics="results/annotation/lifton_output",
    output:
        directory("results/sequences"),
    log:
        "logs/sequence-evidence.log",
    benchmark:
        "logs/sequence-evidence.benchmark.tsv"
    conda:
        str(ENVS_DIR / "sequences" / "environment.yaml")
    shell:
        "python3 {SCRIPTS_DIR_SH}/sequence_evidence.py --output results/sequences > {log} 2>&1"
