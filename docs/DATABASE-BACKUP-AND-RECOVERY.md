# UniHR — Database Backup & Disaster Recovery Guide

**Last updated:** 2026-12-27 (verified in DEP-02 on PostgreSQL `16.15`)  
**Related docs:** [`PRODUCTION-MIGRATION-PLAN.md`](PRODUCTION-MIGRATION-PLAN.md) · [`DEPLOYMENT-ROLLBACK-RUNBOOK.md`](DEPLOYMENT-ROLLBACK-RUNBOOK.md) · [`DEP-02-MIGRATION-REHEARSAL.md`](DEP-02-MIGRATION-REHEARSAL.md)

> **Rule:** A backup that has never been checksummed and restored into a separate empty database is **not** a backup.

---

## 1. Consistent Custom-Format Backup (`pg_dump -Fc`)

### Recommended Tooling (`scripts/backup.ps1`, Windows/PowerShell hosts)

Verified end-to-end in DEP-02:
- Runs `pg_dump -Fc --no-password` inside the DB container over local Unix socket (no credentials on CLI).
- Copies archive via `docker cp` (avoids PowerShell text-encoding corruption of binary dumps).
- Validates minimum byte floor and `PGDMP` magic header.
- Writes `.sha256` sidecar and atomically promotes `.partial` files only after both succeed.
- Prunes old `unihr-*.dump` pairs beyond `-KeepDays` (default `30`).

```powershell
# Confirm target container & DB name before executing!
pwsh ./scripts/backup.ps1 -OutDir <approved-backup-dir> -DbContainer <db-container> -DbUser <db-user> -DbName <db-name> -KeepDays 30
```

### Linux VPS Equivalent (Docker Compose Host)

```bash
set -euo pipefail
STAMP="$(date -u +%Y%m%d-%H%M%SZ)"
OUT_DIR="/var/backups/unihr"
DB_CONTAINER="unihr-db"
DB_USER="<db-user>"
DB_NAME="<db-name>"
DUMP_NAME="unihr-${DB_NAME}-${STAMP}.dump"

mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"

# Verify DB identity before dumping
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT current_database() || '|' || current_user;"

docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -Fc --no-password --file=/tmp/unihr-backup.dump "$DB_NAME"
docker cp "${DB_CONTAINER}:/tmp/unihr-backup.dump" "${OUT_DIR}/${DUMP_NAME}.partial"
docker exec "$DB_CONTAINER" rm -f /tmp/unihr-backup.dump

head -c 5 "${OUT_DIR}/${DUMP_NAME}.partial" | grep -q '^PGDMP$'
mv "${OUT_DIR}/${DUMP_NAME}.partial" "${OUT_DIR}/${DUMP_NAME}"
(cd "$OUT_DIR" && sha256sum "$DUMP_NAME" > "${DUMP_NAME}.sha256")
```

---

## 2. Backup Verification & Scratch Restore (`scripts/restore-test.ps1`)

Verified in DEP-02 (restored `99/99` tables, `0` diff, and refused `-ScratchDb unihr` with `exit 1`):

```powershell
pwsh ./scripts/restore-test.ps1 `
  -DumpFile <path-to-dump> `
  -DbContainer <isolated-restore-container> `
  -ScratchDb unihr_restore_verify `
  -DbUser <db-user> `
  -DropAfter
```

Also verify key business metrics on the restored DB before dropping (row counts, `LeaveRequest.deductibleDays` sum, `PayrollRun`/`PayrollLine` sums, `FeePayment` net collected, `AuditLog` count, `_prisma_migrations` count).

---

## 3. Emergency Production Recovery (Owner Approval Required)

Use this procedure after a destructive migration failure, `P3018`/`P3009` blocked migration state, or confirmed data corruption. **Never** run `prisma migrate reset`, `prisma db push`, or `--accept-data-loss`.

1. **Stop writes immediately:** `docker compose stop app`.
2. **Verify failure state (read-only):** inspect `_prisma_migrations` for `finished_at IS NULL` and preserve container logs as incident evidence.
3. **Validate chosen backup:** confirm `.sha256` matches and `pg_restore --list` succeeds.
4. **Restore into a fresh verification DB first** (never overwrite directly without confirming the archive works).
5. **Restore the production target** (inside maintenance window with explicit Owner sign-off):
   - Terminate active sessions on `<db-name>` and recreate clean schema or restore into a fresh replacement volume/database, then swap cleanly.
   - Run `pg_restore --no-owner --exit-on-error --no-password -U <db-user> -d <db-name> <dump>`.
6. **Verify restored state:**
   - `_prisma_migrations`: expected count, `0` failed (`finished_at IS NULL`).
   - Business/financial reconciliation matches pre-incident snapshot.
   - Deploy the **matching previous application image** corresponding to the restored schema version.
7. **Start app & smoke test:** confirm `GET /api/health` → `200 {"ok":true,"db":"up"}`, login, RBAC/office network enforcement, and disabled optional gates.

---

## 4. Measured Rehearsal Timings vs. Production Estimates

| Operation | DEP-02 Synthetic Rehearsal (`0.24–0.38 MB`) | Production Planning Guidance (Estimate Only) |
| --- | ---: | --- |
| Fresh `prisma migrate deploy` (56 migrations) | `9,442 ms` (`9.4s`) | `10–30s` (empty DB, schema DDL only) |
| Upgrade `36 → 56` (20 pending migrations) | `6,890 ms` (`6.9s`) | `15s–5 min` (depends on `LeaveRequest`, `Payroll*`, `StudentEnrollment` row counts & locks) |
| Pre-migration `pg_dump -Fc` (raw docker + SHA-256) | `700 ms` | `~5–60s` for `100 MB–2 GB` DB (plus off-host upload) |
| Post-migration `scripts/backup.ps1` | `4,200 ms` | Scales with dump size + container copy |
| Pre-migration `pg_restore` (raw) | `2,379 ms` | `~15s–5 min` for `100 MB–2 GB` DB (index rebuilds dominate) |
| Post-migration `scripts/restore-test.ps1` | `8,354 ms` | Includes checksum + TOC scan + restore + live table count |

*Do not treat synthetic rehearsal timings as production SLA guarantees. Re-measure once live DB exceeds 100 MB.*

---

## 5. Encrypted Off-Host Backup, Retention, RPO & RTO Recommendations

| Policy Item | Recommended Production Target |
| --- | --- |
| **Encryption at rest (off-host)** | Encrypt every archive + `.sha256` sidecar **before** upload using `age` or `gpg` (or KMS-encrypted object storage such as S3/R2/Backblaze B2 with Object Lock / immutability). Store decryption keys separately from the VPS and **never** alongside the backup bucket. |
| **3-2-1 Copy rule** | `3` copies (live DB + encrypted local staging + encrypted off-host bucket/region). **Never** store the sole backup on the VPS disk or in `X:\backups`. |
| **Separate secret backups** | Back up `MFA_ENCRYPTION_KEY`, `COMPANY_MAIL_ENCRYPTION_KEY`, `NEXTAUTH_SECRET`, and `POSTGRES_PASSWORD` independently in an encrypted password manager / KMS. Losing `MFA_ENCRYPTION_KEY` forces break-glass MFA reset; losing `COMPANY_MAIL_ENCRYPTION_KEY` makes stored Zoho refresh tokens undecryptable. |
| **Backup frequency (Core HRMS launch)** | Automated daily `pg_dump -Fc` (off-hours IST) + mandatory manual pre-deploy/pre-migration backup before every release. Optional later: hourly backups or WAL archiving (`pgBackRest`/PITR) once transaction volume justifies it. |
| **Retention** | `30` daily backups, `12` monthly snapshots, `7` yearly archive snapshots (adjust to Indian statutory/accounting retention with CA confirmation). |
| **Restore drill frequency** | Automated or operator-run scratch restore verification **monthly** (and mandatory before every migration release). |
| **RPO (Recovery Point Objective)** | `<= 24 hours` with daily `pg_dump` (tighten to `<= 15 minutes` if PITR/WAL archiving is enabled later). |
| **RTO (Recovery Time Objective)** | `<= 60 minutes` for VPS + Docker + `pg_restore` recovery (validated during monthly drills). |
| **Alerting** | Alert Owner if any daily backup job fails, produces a file below minimum size, misses checksum validation, or has not completed within 26 hours. |

*Note:* `scripts/backup.ps1` currently writes local-only backups; off-host encryption/upload and alerting require Owner provider selection and configuration before go-live.
