# Migration review checklist

1. **New file only.** Never edit an applied migration (checksum guard + CI gate). Name `NNN_description.sql`, next number.
2. **Backward compatible** with the version currently running (expand → migrate data → contract in a later release): add nullable columns / new tables first; drop or rename only after code no longer uses them.
3. **Constraints first-class:** PKs, FKs (with explicit `ON DELETE`), `CHECK`s for enums/ranges, unique/partial-unique indexes for business invariants (duplicates, "one open attempt").
4. **Indexes** for each new FK / filter / sort used by a query in this PR (`EXPLAIN` attached for big tables).
5. **Locking/runtime:** no long table rewrites on large tables without a plan (`CREATE INDEX CONCURRENTLY`, batched backfills).
6. **Data check:** a `reconcile` query or test proves existing rows satisfy the new constraint; backfill is idempotent.
7. **Rollback plan:** documented (forward-fix migration or restore from the pre-deploy backup — run `scripts/backup-restore-verify.ps1` first).
8. **Tests:** migration applies on an empty DB (global test setup does this on every run) and on seeded data; ER diagram regenerated (`python scripts/make_diagrams.py`).
9. **Reviewer:** a Code Owner (CODEOWNERS covers `/database/migrations/`).
