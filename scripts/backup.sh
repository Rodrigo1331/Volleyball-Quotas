#!/bin/sh
# Daily consistent copy of the Volleyball Quotas database into the Syncthing folder,
# so it also lands on the PC and laptop. Keeps the newest 30 copies.
set -eu
SRC="${QUOTAS_DB:-$HOME/volleyball-quotas/data/quotas.db}"
DEST="${QUOTAS_BACKUP_DIR:-$HOME/Sync/Shared Folder/Backups/volleyball-quotas}"
KEEP=30
[ -f "$SRC" ] || { echo "no database at $SRC" >&2; exit 1; }
mkdir -p "$DEST"
OUT="$DEST/quotas-$(date +%F).db"
# sqlite's online backup API copies a consistent snapshot even while the app is writing (WAL mode)
python3 - "$SRC" "$OUT" <<'PY'
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst)
ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
dst.close(); src.close()
sys.exit(0 if ok == "ok" else f"integrity check failed: {ok}")
PY
ls -1t "$DEST"/quotas-*.db | tail -n +$((KEEP + 1)) | while IFS= read -r old; do rm -f -- "$old"; done
