#!/usr/bin/env python3
"""Prepare a private, lossless Treatment TCP snapshot from saved legacy pages.

This reads local browser exports only. It does not log in, make network requests,
change the legacy application, or write to the destination database.
"""

import argparse
import hashlib
import json
import os
import re
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse


class FormReader(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.forms = []
        self.form = None
        self.textarea = None
        self.select = None
        self.option = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "form":
            self.form = {"action": attrs.get("action", ""), "fields": {}}
        if self.form is None:
            return
        name = attrs.get("name")
        if tag == "input" and name:
            self.form["fields"][name] = (
                "checked" in attrs
                if attrs.get("type", "text").lower() == "checkbox"
                else attrs.get("value", "")
            )
        elif tag == "textarea" and name:
            self.textarea = name
            self.form["fields"][name] = ""
        elif tag == "select" and name:
            self.select = {"name": name, "options": []}
        elif tag == "option" and self.select is not None:
            self.option = {"value": attrs.get("value"), "selected": "selected" in attrs, "text": ""}

    def handle_data(self, data):
        if self.form is not None and self.textarea is not None:
            self.form["fields"][self.textarea] += data
        if self.option is not None:
            self.option["text"] += data

    def handle_endtag(self, tag):
        if tag == "textarea":
            self.textarea = None
        elif tag == "option" and self.option is not None:
            self.select["options"].append(self.option)
            self.option = None
        elif tag == "select" and self.select is not None:
            options = self.select["options"]
            if options:
                chosen = next((option for option in options if option["selected"]), options[0])
                self.form["fields"][self.select["name"]] = (
                    chosen["value"] if chosen["value"] is not None else chosen["text"]
                )
            self.select = None
        elif tag == "form" and self.form is not None:
            self.forms.append(self.form)
            self.form = None


def read_form(source, action):
    reader = FormReader()
    reader.feed(source)
    forms = [form for form in reader.forms if urlparse(form["action"]).path.lower().endswith(action)]
    if len(forms) != 1:
        raise ValueError(f"Expected exactly one {action} record form; found {len(forms)}")
    return forms[0]["fields"]


def expected_contact_ids(root, group):
    navigation = json.loads((root / f"{group}-contact-navigation.json").read_text())
    ids = [next((field.get("value") for field in form["inputs"] if field.get("name") == "contactid"), None) for form in navigation]
    if any(not value or not value.isdecimal() for value in ids) or len(set(ids)) != len(ids):
        raise ValueError(f"The {group} contact list has missing or duplicate original identifiers")
    return ids


def prepare_contacts(root, allow_incomplete=False):
    contacts = []
    expected = {group: expected_contact_ids(root, group) for group in ("active", "inactive")}
    if set(expected["active"]) & set(expected["inactive"]):
        raise ValueError("A source contact appears in both active and inactive lists")
    for group, ids in expected.items():
        for source_id in ids:
            path = root / "contact-html" / f"{group}-{source_id}.html"
            if not path.is_file():
                raise ValueError(f"Missing detailed {group} contact record {source_id}")
            source = path.read_text()
            try:
                fields = read_form(source, "upcontact2.cfm")
            except ValueError:
                if not allow_incomplete:
                    raise ValueError(f"Detailed {group} contact {source_id} is unavailable; recover it before importing") from None
                rows = json.loads((root / f"{group}-contacts-table.json").read_text())["rows"]
                contacts.append({
                    "sourceId": source_id,
                    "active": group == "active",
                    "sourcePage": "/treatment/upcontact1.cfm",
                    "sourceSha256": hashlib.sha256(source.encode()).hexdigest(),
                    "fields": None,
                    "listSummary": rows[ids.index(source_id)]["cells"],
                    "warnings": ["detail-unavailable"],
                })
                continue
            if fields.get("contactid") != source_id:
                raise ValueError(f"Source identifier mismatch in {path.name}")
            if fields.get("active") is not (group == "active"):
                raise ValueError(f"Active status mismatch in {path.name}")
            warnings = []
            if not str(fields.get("first", "")).strip() and not str(fields.get("last", "")).strip():
                warnings.append("missing-name")
            for auxiliary in ("b1", "zipzip", "pager", "remChars", "remCharss"):
                fields.pop(auxiliary, None)
            contacts.append({
                "sourceId": source_id,
                "active": group == "active",
                "sourcePage": "/treatment/upcontact1.cfm",
                "sourceSha256": hashlib.sha256(source.encode()).hexdigest(),
                "warnings": warnings,
                "fields": fields,
            })
    return contacts, {group: len(ids) for group, ids in expected.items()}


def prepare_entities(root, kind, navigation_name, id_field, record_action):
    navigation = json.loads((root / navigation_name).read_text())
    records = []
    seen = set()
    for form in navigation:
        source_id = next(field["value"] for field in form["inputs"] if field["name"] == id_field)
        if not source_id.isdecimal() or source_id in seen:
            raise ValueError(f"Invalid or duplicate {kind} identifier")
        seen.add(source_id)
        path = root / "entity-html" / f"{kind}-{source_id}.html"
        source = path.read_text()
        fields = read_form(source, record_action)
        if fields.get("id") != source_id:
            raise ValueError(f"Source identifier mismatch in {path.name}")
        for auxiliary in ("b1", "pager", "remChars", "remCharss"):
            fields.pop(auxiliary, None)
        records.append({
            "sourceId": source_id,
            "sourcePage": "/treatment/" + form["action"],
            "sourceSha256": hashlib.sha256(source.encode()).hexdigest(),
            "fields": fields,
        })
    return records


def prepare_report(root):
    report = json.loads((root / "requests-report.json").read_text())
    names = {"Unmatched Requests": "unmatched", "In Process Requests": "pending", "Completed Requests": "completed"}
    sections = {name: {"columns": [], "rows": []} for name in names.values()}
    current = None
    for table in report["tables"]:
        for index, cells in enumerate(table):
            if len(cells) == 1 and cells[0].strip() in names:
                current = names[cells[0].strip()]
            elif current and len(cells) >= 7:
                if "Discharge" in cells[0] and "Date" in cells[0]:
                    sections[current]["columns"] = cells
                elif cells[0].strip():
                    # Preserve duplicate historical rows and the original rendered dates.
                    # The old report formats birth information inconsistently.
                    sections[current]["rows"].append({"sourceReportRow": index, "cells": cells})
    return {"sourcePage": "/treatment/report1.cfm", "sections": sections}


def prepare_snapshot(root, allow_incomplete=False):
    contacts, counts = prepare_contacts(root, allow_incomplete)
    source_header = (root / "active-contacts-source.html").read_text()
    reported_total = re.search(r"([0-9]+)\s+Contacts", source_header)
    if not reported_total or int(reported_total.group(1)) != len(contacts):
        raise ValueError("Captured contact count does not match the legacy dashboard total")
    facilities = prepare_entities(root, "facility", "facility-navigation.json", "facid", "editfac2.cfm")
    requests = prepare_entities(root, "request", "unmatched-request-navigation.json", "id", "request4a.cfm")
    report = prepare_report(root)
    if len(requests) != len(report["sections"]["unmatched"]["rows"]):
        raise ValueError("Open request details do not match the report count")
    blockers = [{"kind": "contact", "sourceId": contact["sourceId"], "reason": "detail-unavailable"} for contact in contacts if contact["fields"] is None]
    return {
        "format": "area36-treatment-legacy-v1",
        "preparedAt": datetime.now(timezone.utc).isoformat(),
        "sourceOrigin": "https://www.ttcpcfcpa36.org",
        "sourceRecordsComplete": not blockers,
        "readyForImport": False,
        "blockers": blockers,
        "counts": {
            "contacts": len(contacts),
            "detailedContacts": len(contacts) - len(blockers),
            "activeContacts": counts["active"],
            "inactiveContacts": counts["inactive"],
            "facilities": len(facilities),
            "openRequests": len(requests),
            "pendingRequests": len(report["sections"]["pending"]["rows"]),
            "completedReportRows": len(report["sections"]["completed"]["rows"]),
        },
        "coverageNotes": [
            "Facility records contain the fields exposed by the legacy edit page; that page does not expose facility contact, phone, or email fields.",
            "Completed requests retain their report-rendered values; ambiguous birth and date values have not been interpreted.",
            "This file is a source snapshot. No destination database has been changed.",
        ],
        "importRequirements": [
            "Recover unavailable source records before a full migration.",
            "Map optional legacy fields and historical values into the destination schema before importing.",
        ],
        "contacts": contacts,
        "facilities": facilities,
        "openRequests": requests,
        "requestReport": report,
    }


def write_private_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write("\n")
    path.chmod(0o600)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="Directory containing private browser exports")
    parser.add_argument("--output", type=Path, required=True, help="Private JSON destination; keep outside tracked source")
    parser.add_argument("--allow-incomplete", action="store_true", help="Save an explicitly blocked review snapshot containing unavailable-record summaries")
    args = parser.parse_args()
    try:
        payload = prepare_snapshot(args.source, args.allow_incomplete)
    except (ValueError, FileNotFoundError) as error:
        parser.error(str(error))
    write_private_json(args.output, payload)
    print(json.dumps({"sourceRecordsComplete": payload["sourceRecordsComplete"], "readyForImport": payload["readyForImport"], "blockers": payload["blockers"], **payload["counts"]}))


if __name__ == "__main__":
    main()
