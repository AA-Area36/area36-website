#!/usr/bin/env python3
"""Reconcile an imported local/staging database with the private source snapshot."""

import argparse
import importlib.util
import json
import sqlite3
from pathlib import Path

spec = importlib.util.spec_from_file_location("treatment_import", Path(__file__).with_name("import-treatment.py"))
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


def verify(db, snapshot):
    expected = importer.map_snapshot(snapshot, allow_incomplete=True)
    counts = {}
    for table, rows in expected.items():
        keys = list(rows[0]) if rows else []
        if table == "treatment_legacy_report_rows":
            actual = {row["id"]: row for row in db.execute(f"SELECT * FROM {table}").fetchall()}
        else:
            actual = {row["id"]: row for row in db.execute(f"SELECT * FROM {table} WHERE legacy_source_id IS NOT NULL").fetchall()}
        if set(actual) != {row["id"] for row in rows}:
            raise ValueError(f"Imported identifiers do not reconcile for {table}")
        for row in rows:
            for key in keys:
                value = actual[row["id"]][key]
                if key in ("legacy_data", "columns_json", "cells_json"):
                    equal = json.loads(value) == json.loads(row[key])
                else:
                    equal = value == row[key]
                if not equal:
                    raise ValueError(f"Imported field differs: {table}, source {row.get('legacy_source_id', row['id'])}, field {key}")
        counts[table] = len(actual)
    if db.execute("PRAGMA foreign_key_check").fetchall():
        raise ValueError("Destination database has foreign key violations")
    return {"verified": True, "counts": counts, "sourceRecordsComplete": snapshot["sourceRecordsComplete"], "summaryOnlyContacts": len(snapshot["blockers"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path, required=True)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--sqlite", type=Path, help="Local D1 SQLite file; opened read-only")
    source.add_argument("--sql-export", type=Path, help="Private Wrangler staging SQL export; verified in memory")
    args = parser.parse_args()
    try:
        db = sqlite3.connect(f"file:{args.sqlite.resolve()}?mode=ro", uri=True) if args.sqlite else sqlite3.connect(":memory:")
        with db:
            if args.sql_export:
                db.executescript(args.sql_export.read_text())
            db.row_factory = sqlite3.Row
            result = verify(db, json.loads(args.snapshot.read_text()))
    except (ValueError, sqlite3.Error, FileNotFoundError) as error:
        parser.error(str(error))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
