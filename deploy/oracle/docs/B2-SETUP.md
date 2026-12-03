# Off-site backup activation checklist (B2, bucket `tc-db-backups`, prefix `oracle/`)

Status 2026-12-03: first upload restored with a passing drill and `tc-pg-offsite.timer` enabled. The lifecycle rule (step 2) is not set yet. Order matters when repeating this; steps marked YOU need your accounts.

1. YOU: read the bucket's Lifecycle Settings (currently "Keep all versions": confirmed 2026-11-07).
2. YOU: create the lifecycle rule `[{"fileNamePrefix":"oracle/","daysFromUploadingToHiding":30,"daysFromHidingToDeleting":7}]` (B2 console: Buckets -> tc-db-backups -> Lifecycle Settings -> Custom). Re-verify no empty-prefix rule exists.
3. YOU: create an **application key** restricted to bucket `tc-db-backups` and name prefix `oracle/`, with only `listBuckets, listFiles, writeFiles` (no delete, no bucket settings). The console offers only fixed access types, so use the command-line tool, then remove its stored owner credentials:
```bash
b2 account authorize
b2 key create --bucket tc-db-backups --name-prefix oracle/ tc-oracle-backup listBuckets,listFiles,writeFiles
b2 account clear
```
4. YOU: generate the age keypair on your Mac: `age-keygen -o ~/tc-backup-identity.txt`; store the identity in your password manager AND an offline copy. Send only the public line (`age1...`).
5. On tc-db, typed by you with hidden input (never in chat; see docs/CREDENTIALS.md for the tool's guarantees):
```bash
ssh -t tc-db
sudo tc-secret value /etc/tc-postgres/age-recipient.txt --kind age-recipient          # the public age1... line (visible input, file 0644)
sudo tc-secret env /etc/tc-postgres/b2.env B2_KEY_ID B2_APP_KEY B2_BUCKET             # B2_BUCKET = tc-db-backups
sudo tc-secret status /etc/tc-postgres/b2.env                                         # names and lengths only
```
6. Dry check: `sudo systemctl start tc-pg-offsite.service` once manually; expect `tc-pg-offsite: ok file=...bundle.tar.age files=4`, then confirm the object in the console, download it and run the restore drill from it (docs/RESTORE.md section 3).
7. Only then: `sudo systemctl enable --now tc-pg-offsite.timer`. Observe two nights. The health watch begins alerting if an upload is older than 30 h.
Rollback: `systemctl disable --now tc-pg-offsite.timer`; remove `b2.env`.

## Weekly R2 media inventory (`tc-r2-manifest`)

An encrypted list of object names, sizes, timestamps and ETags, compared with the database. It is **not** a copy of the media and cannot restore a lost object.

1. YOU: create an R2 API token with **Object Read only** on `tc-media-prod`.
2. On tc-db, with hidden input: `sudo tc-secret env /etc/tc-postgres/r2-ro.env R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET_MEDIA`
3. Install `tc-db/tc-r2-manifest` to `/usr/local/sbin` (0755) and its `.service`/`.timer` to `/etc/systemd/system` (0644); `systemctl daemon-reload`.
4. Dry run: `sudo env RCLONE_IMAGE=<digest from the unit> tc-r2-manifest --dry-run`; then `sudo systemctl start tc-r2-manifest.service`; decrypt the result (docs/RESTORE.md section 4b).
5. `sudo systemctl enable --now tc-r2-manifest.timer` (Sundays 04:15 UTC; enabled 2026-12-03).

The health watch does not check the inventory's age.
