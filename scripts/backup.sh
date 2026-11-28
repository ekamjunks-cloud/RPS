#!/bin/sh
# Saves every table of the live game database as JSON, one file per table, in ../backups/<date-time>/
# (outside the repository, so player data never ends up on GitHub). Run it before every server update,
# and now and then:  npm run backup
# Restoring is done by hand from these files (for example re-inserting rows with `spacetime sql`).
set -e
DB="${DB:-rps-10-b7hi9}"
SERVER="${SERVER:-maincloud}"
OUT="$(cd "$(dirname "$0")/../.." && pwd)/backups/$(date -u +%Y-%m-%d_%H%M%S)"
mkdir -p "$OUT"
TABLES=$(spacetime sql "$DB" "SELECT table_name, table_type FROM st_table" --server "$SERVER" --format json 2>/dev/null \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const [n,t] of JSON.parse(s)[0].rows) if(t==="user") console.log(n)})')
n=0
for t in $TABLES; do
  spacetime sql "$DB" "SELECT * FROM $t" --server "$SERVER" --format json > "$OUT/$t.json" 2>/dev/null
  n=$((n+1))
done
echo "Saved $n tables to $OUT"
