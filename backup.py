"""Consistent SQLite backup, including committed WAL data; no app shutdown needed."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import os
from pathlib import Path
import sqlite3


def backup(source, directory, keep=14):
    source = Path(source).resolve()
    if not source.is_file():
        raise FileNotFoundError(source)
    destination = Path(directory).resolve()
    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    target = destination / f'tabletalk-{stamp}.sqlite3'
    # Exclusive creation with private permissions; backups include user/session data.
    fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as src:
            with closing(sqlite3.connect(target)) as dst:
                src.backup(dst)
                if dst.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                    raise RuntimeError('Backup integrity check failed')
        # Keep the newest successful snapshots; only touch our exact filename pattern.
        snapshots = sorted(destination.glob('tabletalk-????????T????????????Z.sqlite3'), reverse=True)
        for old in snapshots[max(1, keep):]:
            old.unlink()
        return target
    except Exception:
        target.unlink(missing_ok=True)
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source')
    parser.add_argument('directory')
    args = parser.parse_args()
    print(backup(args.source, args.directory))
