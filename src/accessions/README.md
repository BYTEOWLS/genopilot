# Accessions

## Ownership

Other source features import only `api.ts`. Internal imports and implementation tests may access sibling modules directly; `pnpm lint` enforces the source boundary.

- `registry.ts`: packaged provider registration.
- `provider/provider-model.ts`: `AccessionProvider` contract and request context.
- `provider/{reference,artifacts,download}.ts`: shared identity, artifact, and transfer definitions.
- `provider/<id>/index.ts`: provider declaration; sibling modules own operations and their types. Provider READMEs document API constraints; researcher help lives in `docs/provider-<id>.md`.
- `catalog.ts`, `store.ts`: catalog schema, validation, and locked persistence.
- `cache.ts`, `cache-discovery.ts`, `registration.ts`: publication/consumption, discovery/deletion, and catalog refresh.
- `metadata.ts`, `selection.ts`, `views.ts`: shared metadata projection, form snapshots, and verified browser handoff.
- `../tooling/provider-settings.ts`: secrets, separate from catalogs and references.

## Contracts

- Identity is `(source, id)` with provider-validated, pinned, nonsecret parameters. Exact resolution and staged download are required; metadata lookup, search, and browse are optional.
- Catalog schema 3 rejects older catalogs without migration; disk caches remain discoverable.
- Artifacts are independent; only genomic FASTA satisfies a genome requirement. Discovery verifies every recorded artifact; workflow snapshots require role-required files together in one verified copy.
- Partial refresh preserves independently verified, unselected artifacts. Changed genomic FASTA must not silently retain older derived artifacts. `original/` retains checksummed, byte-identical source evidence where supplied.
- Downloads, refresh, deletion, and consumption share a per-entry lock. Publish verified staging only; restore the previous copy on publication failure. Contention fails; stale locks are not stolen.
- Consumers hold `withGenomeCache` through copying. `resolveGenomeCache` returns paths and facts, not a lease.
- `recordedGenomeSummary` reads saved provider notices without downloads or writes; it does not reverify artifacts. Metadata projections accept an optional pinned reference for download-review notices before metadata exists.
- Shared metadata views use provider projections. Missing facts stay unavailable; never infer them or fetch substitutes from another provider.

## Workflow bridge

`entry.ts` bundles to `dist/genome-source.js`; `workflows/shared/scripts/genome_source.py` consumes it. Node holds the lock until Python acknowledges verified copy publication. EOF before acknowledgment fails and aborts active resolution.

Configurations snapshot references and required digests; refresh clears copy snapshots. Verified reuse is `imported`, not `cached`. Managed runs set `GENOPILOT_NODE_EXECUTABLE`; direct runs fall back to `node` on PATH.

## Verification

Follow `AGENTS.md`; `tests/accessions/` covers providers and caches. Installed-package tests cover the bridge. Live checks are opt-in after building:

```bash
RUN_NCBI_DOWNLOAD_INTEGRATION=1 python3 -m unittest tests.workflows.shared.test_ncbi_cache_miss_integration -v
RUN_VEUPATHDB_DOWNLOAD_INTEGRATION=1 VEUPATHDB_KEY_FILE=/path/to/private/key pnpm exec tsx --import ./tests/setup.ts --test tests/accessions/veupathdb-live.test.ts
```
