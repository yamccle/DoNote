#!/usr/bin/python3
# [INPUT]: Local SQLite state, CAS file metadata, disk capacity and loopback health.
# [OUTPUT]: Checked SQLite snapshots and diagnostics in the local journal. No external requests.
# [POS]: Host-side DoNote maintenance for the single-container installation.
# [PROTOCOL]: Never remove attachments, original state or user backups. Only rotate our snapshots.
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import time
import urllib.request

os.umask(0o077)
ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
DB = DATA / 'state.sqlite'
BACKUPS = ROOT / 'backups' / 'sqlite'
GIB = 1024 ** 3
MAX_AGE = 6 * 3600
KEEP = 28


def inspect(db, verify_files=False):
    if db.execute('PRAGMA quick_check').fetchone() != ('ok',):
        raise ValueError('database integrity check failed')
    meta = json.loads(db.execute("SELECT v FROM entries WHERE k='base'").fetchone()[0])
    if not isinstance(meta.get('syncSpaces'), dict):
        raise ValueError('missing spaces')
    blobs = records = size = missing = 0
    for key, value in db.execute("SELECT k,v FROM entries WHERE k!='base'"):
        parts = json.loads(key)
        if parts[0] == 'syncBlobs':
            blobs += 1
            n = int(json.loads(value)['size'])
            size += n
            if verify_files:
                digest = parts[1]
                if len(digest) != 64 or any(c not in '0123456789abcdef' for c in digest):
                    raise ValueError('invalid file metadata')
                path = DATA / 'sync-v1' / 'blobs'
                name = digest + '.blob'
                if not any(p.is_file() and p.stat().st_size == n for p in
                           (path / digest[:2] / digest[2:4] / name, path / name)):
                    missing += 1
        elif parts[2] == 'records':
            records += 1
    print(f'records={records} blobs={blobs} attachment_bytes={size} mismatches={missing}')
    if missing:
        raise ValueError('attachment index out of sync')


def snapshot():
    BACKUPS.mkdir(mode=0o700, parents=True, exist_ok=True)
    backups = sorted(BACKUPS.glob('donote-????????T??????Z.sqlite'))
    if backups and time.time() - backups[-1].stat().st_mtime < MAX_AGE:
        return
    if shutil.disk_usage(DATA).free < 5 * GIB + 2 * DB.stat().st_size:
        raise OSError('insufficient reserve for snapshot')
    name = dt.datetime.now(dt.timezone.utc).strftime('donote-%Y%m%dT%H%M%SZ.sqlite')
    with tempfile.TemporaryDirectory(dir=BACKUPS) as tmp:
        dest = Path(tmp) / name
        src = sqlite3.connect(DB.as_uri() + '?mode=ro', timeout=10, uri=True)
        copy = sqlite3.connect(dest)
        try:
            src.backup(copy, pages=128)
            inspect(copy, verify_files=True)
        finally:
            copy.close()
            src.close()
        os.link(dest, BACKUPS / name)
        print('checked snapshot:', name)
    for old in backups[:max(0, len(backups) + 1 - KEEP)]:
        old.unlink()


def main():
    alerts = []
    free = shutil.disk_usage(DATA).free
    print('free_GiB=%.2f' % (free / GIB))
    if free < 8 * GIB:
        alerts.append('disk below 8 GiB')
    try:
        check = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with check.open('http://127.0.0.1:4318/health', timeout=6) as response:
            if not json.load(response).get('ok'):
                alerts.append('service unhealthy')
    except Exception as error:
        alerts.append('health ' + type(error).__name__)
    try:
        if not DB.is_file():
            raise FileNotFoundError('state.sqlite missing')
        snapshot()
    except Exception as error:
        alerts.append('snapshot ' + type(error).__name__ + ' ' + str(error)[:120])
    if alerts:
        print('<3>DoNote: ' + ', '.join(alerts), file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
