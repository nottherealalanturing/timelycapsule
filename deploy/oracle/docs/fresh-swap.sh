#!/bin/bash
# Runs ON tc-db (pipe it: ssh tc-db-wg 'bash -s' < fresh-swap.sh). Renames the current application database to a
# dated legacy name, closes it to connections, and creates an EMPTY database with the original name, owned by tc_app.
# Nothing is dropped. Refuses unless nobody is connected. Test hooks (never needed in production): PG (the psql command), DB, OWNER, LEGACY.
set -euo pipefail
DB="${DB:-timelycapsule}"; OWNER="${OWNER:-tc_app}"
LEGACY="${LEGACY:-timelycapsule_legacy_20261202}"
PG="${PG:-sudo docker exec tc-postgres psql -U tc_admin -d postgres -X -v ON_ERROR_STOP=1 -At}"
p() { $PG -c "$1" </dev/null; }
[ "$(p "select count(*) from pg_stat_activity where datname = '$DB'")" = 0 ] || { echo "STOP: connections are still open on timelycapsule (stop api, worker, scheduler first)"; exit 1; }
[ "$(p "select count(*) from pg_database where datname = '$LEGACY'")" = 0 ] || { echo "STOP: $LEGACY already exists"; exit 1; }
p "ALTER DATABASE $DB RENAME TO $LEGACY"
p "ALTER DATABASE $LEGACY ALLOW_CONNECTIONS false"
p "CREATE DATABASE $DB OWNER $OWNER TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'en_US.utf8' LC_CTYPE 'en_US.utf8'"
p "select datname || ' | ' || pg_get_userbyid(datdba) || ' | ' || oid from pg_database where datname in ('$DB', '$LEGACY') order by oid"
