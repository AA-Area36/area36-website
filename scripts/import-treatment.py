#!/usr/bin/env python3
"""Generate a private, repeatable D1 import from a saved Treatment snapshot.

No network calls or destination writes are performed. Apply the generated SQL
with Wrangler against the explicitly chosen destination database.
"""

import argparse
import hashlib
import json
import os
import re
from datetime import datetime
from pathlib import Path


def text(value):
    return str(value or "").strip()


def legacy_date(value):
    value = text(value)
    if not re.fullmatch(r"\d{1,2}/\d{1,2}/\d{4}", value):
        return ""
    try:
        return datetime.strptime(value, "%m/%d/%Y").strftime("%Y-%m-%d")
    except ValueError:
        return ""


def legacy_zip(value):
    # ColdFusion rendered numeric ZIPs with a decimal suffix. Only strip an
    # all-zero fractional part from an otherwise complete five-digit ZIP.
    value = text(value)
    match = re.fullmatch(r"(\d{5})(?:\.0+)?", value)
    if match:
        return match[1]
    return value if re.fullmatch(r"\d{5}-\d{4}", value) else ""


def json_value(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def insert(table, row):
    def literal(value):
        if value is None:
            return "NULL"
        if isinstance(value, (int, bool)):
            return str(int(value))
        if "\0" in value:
            # SQL text literals cannot contain a NUL; retain it as UTF-8 bytes.
            return "CAST(X'" + value.encode("utf-8").hex() + "' AS TEXT)"
        return "'" + value.replace("'", "''") + "'"

    return f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join(literal(value) for value in row.values())}) ON CONFLICT DO NOTHING;"


def validate_records(records, kind):
    ids = [record.get("sourceId", "") for record in records]
    if any(not isinstance(value, str) or not value.isdecimal() for value in ids) or len(set(ids)) != len(ids):
        raise ValueError(f"Missing, invalid, or duplicate {kind} source IDs")


def request_received_date(fields, report):
    # The hidden recdate in the old edit form is filled with the viewing date.
    # The report supplies the stored received date. Repeated report rows are
    # safe to use only when all matching rows agree on that date.
    def normalize(value):
        return " ".join(text(value).casefold().split())

    columns = [normalize(column) for column in report["columns"]]
    required = ("discharge date", "client name", "date received")
    if not all(column in columns for column in required):
        return ""
    discharge, name, received = (columns.index(column) for column in required)
    request_name = normalize(f"{fields.get('first', '')} {fields.get('last', '')}")
    request_date = legacy_date(fields.get("discharge"))
    if not (request_name and request_date):
        return ""

    dates = set()
    for row in report["rows"]:
        cells = row["cells"]
        if len(cells) <= max(discharge, name, received):
            continue
        if (
            legacy_date(cells[discharge]) == request_date
            and normalize(cells[name]) == request_name
        ):
            dates.add(legacy_date(cells[received]))
    return dates.pop() if len(dates) == 1 else ""


def map_snapshot(snapshot, allow_incomplete=False):
    if snapshot.get("format") != "area36-treatment-legacy-v1":
        raise ValueError("Unsupported source snapshot format")
    contacts = snapshot["contacts"]
    facilities = snapshot["facilities"]
    requests = snapshot["openRequests"]
    for records, kind in [(contacts, "contact"), (facilities, "facility"), (requests, "request")]:
        validate_records(records, kind)
    counts = snapshot["counts"]
    expected = {
        "contacts": len(contacts),
        "detailedContacts": sum(record["fields"] is not None for record in contacts),
        "activeContacts": sum(bool(record["active"]) for record in contacts),
        "inactiveContacts": sum(not record["active"] for record in contacts),
        "facilities": len(facilities),
        "openRequests": len(requests),
    }
    if any(counts.get(key) != value for key, value in expected.items()):
        raise ValueError("Snapshot counts do not reconcile with its records")
    incomplete_ids = [record["sourceId"] for record in contacts if record["fields"] is None]
    declared = {entry["sourceId"] for entry in snapshot.get("blockers", []) if entry["kind"] == "contact" and entry["reason"] == "detail-unavailable"}
    if set(incomplete_ids) != declared or snapshot.get("sourceRecordsComplete") != (not incomplete_ids):
        raise ValueError("Snapshot completeness flags do not match its unavailable records")
    if incomplete_ids and not allow_incomplete:
        raise ValueError("Unavailable contact details require the explicit --allow-incomplete option")

    tables = {name: [] for name in ("treatment_contacts", "treatment_recipients", "treatment_facilities", "treatment_legacy_report_rows")}
    captured_at = datetime.fromisoformat(snapshot["preparedAt"]).isoformat()
    for record in contacts:
        fields = record["fields"]
        incomplete = fields is None
        if incomplete:
            cells = record.get("listSummary", [])
            if len(cells) != 7:
                raise ValueError("Unavailable contact does not have the expected seven summary cells")
            # The name in the list is one display value. Do not guess how to
            # split it into given name/surname; the original summary is retained.
            fields = {"first": cells[1], "groupcity": cells[2], "gender": cells[3].splitlines()[0], "phone": cells[4], "email": cells[5]}
        elif fields.get("contactid") != record["sourceId"] or fields.get("active") is not record["active"]:
            raise ValueError("Contact identifier or active status differs from its source fields")
        row = {
            "id": "legacy-treatment-contact-" + record["sourceId"],
            "first_name": text(fields.get("first")), "last_name": text(fields.get("last")),
            "phone": text(fields.get("phone")), "email": text(fields.get("email")),
            "email_normalized": text(fields.get("email")).lower(),
            "age": None, "gender": text(fields.get("gender")),
            "city": text(fields.get("groupcity")), "zip_code": legacy_zip(fields.get("groupzip")),
            "home_group": text(fields.get("homegroup")), "home_group_city": "",
            "sobriety_date": legacy_date(fields.get("sobriety")),
            "active": bool(record["active"]) and not incomplete,
            "notes": "\n\n".join(text(fields.get(key)) for key in ("note1", "note2") if text(fields.get(key))),
            "legacy_source_id": record["sourceId"], "legacy_data": json_value(record),
            "source_incomplete": incomplete,
            "created_at": legacy_date(fields.get("added")) or captured_at,
            "updated_at": captured_at,
        }
        if not row["first_name"] and not row["last_name"]:
            row["first_name"] = "Legacy contact " + record["sourceId"]
        tables["treatment_contacts"].append(row)

    for record in facilities:
        fields = record["fields"]
        if fields.get("id") != record["sourceId"]:
            raise ValueError("Facility identifier differs from its source fields")
        tables["treatment_facilities"].append({
            "id": "legacy-treatment-facility-" + record["sourceId"],
            **{column: text(fields.get(source)) for column, source in {"name": "facname", "code": "faccode", "address": "facaddress", "city": "faccity", "state": "facstate"}.items()},
            "zip_code": legacy_zip(fields.get("faczip")),
            "legacy_source_id": record["sourceId"], "legacy_data": json_value(record),
        })
    sections = snapshot["requestReport"]["sections"]
    if len(sections["unmatched"]["rows"]) != len(requests):
        raise ValueError("Open request details do not match the source report")
    for record in requests:
        fields = record["fields"]
        if fields.get("id") != record["sourceId"]:
            raise ValueError("Request identifier differs from its source fields")
        tables["treatment_recipients"].append({
            "id": "legacy-treatment-request-" + record["sourceId"],
            "first_name": text(fields.get("first")), "last_name": text(fields.get("last")),
            "phone": next((text(fields.get(key)) for key in ("cell", "hfon", "pphone") if text(fields.get(key))), ""),
            "age": None, "gender": text(fields.get("gender")),
            "discharge_date": legacy_date(fields.get("discharge")),
            "city": text(fields.get("groupcity")), "zip_code": legacy_zip(fields.get("groupzip")),
            "treatment_facility": text(fields.get("facility")),
            "treatment_facility_phone": text(fields.get("coordfon")),
            # The form's groupaddress is the destination after discharge, not
            # the facility's address. Preserve it in the original fields.
            "treatment_facility_address": "", "status": "unmatched",
            "notes": "\n\n".join(text(fields.get(key)) for key in ("note1", "note2") if text(fields.get(key))),
            "legacy_source_id": record["sourceId"], "legacy_data": json_value(record),
            "created_at": request_received_date(fields, sections["unmatched"]) or captured_at,
            "updated_at": captured_at,
        })
    for status in ("unmatched", "pending", "completed"):
        section = sections[status]
        if status != "unmatched" and len(section["rows"]) != counts["pendingRequests" if status == "pending" else "completedReportRows"]:
            raise ValueError("Historical request counts do not match the source report")
        seen_rows = set()
        for row in section["rows"]:
            ordinal = row["sourceReportRow"]
            if not isinstance(ordinal, int) or ordinal in seen_rows:
                raise ValueError("Duplicate or invalid historical report row identifier")
            seen_rows.add(ordinal)
            tables["treatment_legacy_report_rows"].append({
                "id": f"legacy-treatment-report-{status}-{ordinal}", "status": status,
                "source_row": ordinal, "columns_json": json_value(section["columns"]),
                "cells_json": json_value(row["cells"]),
            })
    return tables


def write_private(path, contents):
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w") as stream:
        stream.write(contents)
    path.chmod(0o600)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--allow-incomplete", action="store_true", help="Import explicitly flagged summary-only contacts as inactive")
    args = parser.parse_args()
    try:
        source = args.snapshot.read_bytes()
        tables = map_snapshot(json.loads(source), args.allow_incomplete)
    except (ValueError, KeyError, FileNotFoundError) as error:
        parser.error(str(error))
    # No INSERT OR REPLACE: reruns must not erase coordinator work or matches.
    sql = "-- Treatment source SHA-256: " + hashlib.sha256(source).hexdigest() + "\n"
    sql += "\n".join(insert(table, row) for table, rows in tables.items() for row in rows) + "\n"
    write_private(args.output, sql)
    print(json.dumps({"generatedSql": str(args.output), "counts": {table: len(rows) for table, rows in tables.items()}}))


if __name__ == "__main__":
    main()
