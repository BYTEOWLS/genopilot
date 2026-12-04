"""Project LiftOn's structured execution health without parsing console output."""


def execution_health(manifest: dict) -> dict:
    """Unknown evidence is not success; contradictory supported evidence is an error."""
    unknown = {"status": "unknown", "pipeline_failures": None,
               "explanation": "LiftOn execution health is unavailable or uses an unsupported manifest schema."}
    if manifest.get("schema_version") != 2:
        return unknown
    run = manifest.get("run")
    counts = manifest.get("counts")
    failures = manifest.get("failures")
    if not isinstance(run, dict) or not isinstance(counts, dict) or not isinstance(failures, list):
        raise ValueError("LiftOn execution health requires run, counts, and failures records")
    status = run.get("status")
    if status not in {"success", "partial_success", "failed"}:
        return unknown
    count = counts.get("pipeline_failures")
    if type(count) is not int or count < 0:
        raise ValueError("LiftOn pipeline_failures must be a non-negative integer")
    if any(not isinstance(failure, dict) for failure in failures):
        raise ValueError("LiftOn failures must contain structured failure records")
    if status == "success" and (count or failures):
        raise ValueError("LiftOn success contradicts its pipeline failures/failure records")
    if status == "partial_success" and not count and not failures:
        raise ValueError("LiftOn partial_success has no recorded failures")
    degraded = status != "success" or count > 0 or bool(failures)
    return {
        "status": "degraded" if degraded else "healthy",
        "pipeline_failures": count,
        "explanation": (f"LiftOn reported {status} with {count} internal pipeline failures and "
                        f"{len(failures)} failure records. Partial results are retained; do not treat this as a successful transfer."
                        if degraded else "LiftOn reported success with no recorded pipeline failures."),
    }
