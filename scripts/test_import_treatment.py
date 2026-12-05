import importlib.util
import json
import sqlite3
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("import_treatment", Path(__file__).with_name("import-treatment.py"))
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)
verify_spec = importlib.util.spec_from_file_location("verify_treatment", Path(__file__).with_name("verify-treatment-import.py"))
verifier = importlib.util.module_from_spec(verify_spec)
verify_spec.loader.exec_module(verifier)
MIGRATIONS = Path(__file__).resolve().parents[1] / "lib/db/migrations"


def snapshot():
    def contact(source_id, dob):
        return {"sourceId": source_id, "active": True, "sourcePage": "/treatment/upcontact1.cfm", "fields": {
            "contactid": source_id, "active": True, "first": "Example ' & é", "last": "",
            "email": "Shared@example.test", "dob": dob, "groupzip": "55101.0000",
            "groupcity": "Saint Paul", "gender": "Female", "note1": "Original note\nKeep it",
        }}
    return {
        "format": "area36-treatment-legacy-v1", "preparedAt": "2026-11-02T12:00:00+00:00",
        "sourceRecordsComplete": False,
        "blockers": [{"kind": "contact", "sourceId": "319", "reason": "detail-unavailable"}],
        "counts": {"contacts": 3, "detailedContacts": 2, "activeContacts": 2, "inactiveContacts": 1, "facilities": 1, "openRequests": 1, "pendingRequests": 0, "completedReportRows": 2},
        "contacts": [contact("42", "74"), contact("43", "1976"), {"sourceId": "319", "active": False, "sourcePage": "/treatment/upcontact1.cfm", "fields": None, "warnings": ["detail-unavailable"], "listSummary": ["", "Example Summary", "Example City", "Male\n0", "555-0133", "", "01/01/2020"]}],
        "facilities": [{"sourceId": "1", "sourcePage": "/treatment/editfac1.cfm", "fields": {"id": "1", "facname": "Example Facility", "faczip": "55101"}}],
        "openRequests": [{"sourceId": "9", "sourcePage": "/treatment/request4.cfm", "fields": {"id": "9", "first": "Example", "last": "Newcomer", "dob": "1976", "discharge": "01/01/2020", "groupaddress": "Destination address", "cell": "555-0100", "hfon": "555-0101", "pphone": "555-0102", "coordfon": "555-0103"}}],
        "requestReport": {"sections": {
            "unmatched": {"columns": ["Discharge Date"], "rows": [{"sourceReportRow": 1, "cells": ["Example open request"]}]},
            "pending": {"columns": [], "rows": []},
            "completed": {"columns": ["Birthdate", "Outcome"], "rows": [{"sourceReportRow": n, "cells": ["01/01/1905", "No answer"]} for n in (3, 4)]},
        }},
    }


def database():
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("CREATE TABLE users (id TEXT PRIMARY KEY)")
    db.executescript((MIGRATIONS / "0033_treatment_tcp.sql").read_text())
    return db


def import_rows(db, tables):
    db.executescript("\n".join(migration.insert(table, row) for table, rows in tables.items() for row in rows))


class TreatmentImportTests(unittest.TestCase):
    def test_open_request_date_comes_from_matching_report_rows(self):
        source = snapshot()
        fields = source["openRequests"][0]["fields"]
        fields.update(facility="Example Facility", recdate="11/02/2026")
        report = source["requestReport"]["sections"]["unmatched"]
        report["columns"] = ["Discharge\nDate", "Facility", "Client\nName", "Date\nReceived"]
        report["rows"][0]["cells"] = ["01/01/2020", "Example Facility", "Example Newcomer", "12/31/2019"]
        tables = migration.map_snapshot(source, allow_incomplete=True)
        row = tables["treatment_recipients"][0]
        self.assertEqual(row["created_at"], "2019-12-31")
        self.assertEqual(json.loads(row["legacy_data"])["fields"]["recdate"], "11/02/2026")
        report["rows"].append({"cells": ["01/01/2020", "Example Facility", "Example Newcomer", "01/01/2020"]})
        self.assertEqual(migration.request_received_date(fields, report), "")

    def test_round_trip_keeps_shared_emails_original_birth_values_and_all_report_rows(self):
        source = snapshot()
        tables = migration.map_snapshot(source, allow_incomplete=True)
        with database() as db:
            db.executescript((MIGRATIONS / "0034_treatment_legacy_import.sql").read_text())
            import_rows(db, tables)
            contacts = db.execute("SELECT first_name, email, age, zip_code, legacy_data FROM treatment_contacts WHERE source_incomplete=0").fetchall()
            self.assertEqual(len(contacts), 2)
            self.assertEqual(contacts[0][:4], ("Example ' & é", "Shared@example.test", None, "55101"))
            self.assertEqual({json.loads(row[4])["fields"]["dob"] for row in contacts}, {"74", "1976"})
            summary = db.execute("SELECT active, source_incomplete, age, zip_code, legacy_data FROM treatment_contacts WHERE legacy_source_id='319'").fetchone()
            self.assertEqual(summary[:4], (0, 1, None, ""))
            self.assertEqual(db.execute("SELECT city, phone, sobriety_date FROM treatment_contacts WHERE legacy_source_id='319'").fetchone(), ("Example City", "555-0133", ""))
            self.assertEqual(json.loads(summary[4])["listSummary"], source["contacts"][2]["listSummary"])
            recipient = db.execute("SELECT treatment_facility_address, legacy_data FROM treatment_recipients").fetchone()
            self.assertEqual(recipient[0], "")
            self.assertEqual(json.loads(recipient[1])["fields"]["groupaddress"], "Destination address")
            self.assertEqual(db.execute("SELECT count(*) FROM treatment_legacy_report_rows WHERE status='completed'").fetchone()[0], 2)
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_rerun_does_not_overwrite_coordinator_edits_or_status(self):
        tables = migration.map_snapshot(snapshot(), allow_incomplete=True)
        with database() as db:
            db.executescript((MIGRATIONS / "0034_treatment_legacy_import.sql").read_text())
            import_rows(db, tables)
            db.execute("UPDATE treatment_contacts SET notes='Coordinator work' WHERE legacy_source_id='42'")
            db.execute("UPDATE treatment_recipients SET status='completed'")
            import_rows(db, tables)
            self.assertEqual(db.execute("SELECT count(*) FROM treatment_contacts").fetchone()[0], 3)
            self.assertEqual(db.execute("SELECT notes FROM treatment_contacts WHERE legacy_source_id='42'").fetchone()[0], "Coordinator work")
            self.assertEqual(db.execute("SELECT status FROM treatment_recipients").fetchone()[0], "completed")

    def test_schema_upgrade_preserves_existing_people_and_matches_with_foreign_keys_enabled(self):
        with database() as db:
            contact_columns = "id,first_name,last_name,phone,email,email_normalized,age,gender,city,zip_code,home_group,home_group_city,sobriety_date"
            db.execute(f"INSERT INTO treatment_contacts ({contact_columns}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", ("contact", "Example", "Person", "555", "example@example.test", "example@example.test", 40, "Female", "City", "55101", "Group", "City", "2020-01-01"))
            request_columns = "id,first_name,last_name,phone,age,gender,discharge_date,city,zip_code,treatment_facility,treatment_facility_phone,treatment_facility_address"
            db.execute(f"INSERT INTO treatment_recipients ({request_columns}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", ("request", "Example", "Newcomer", "555", 40, "Female", "2026-01-01", "City", "55101", "Facility", "555", "Address"))
            db.execute("INSERT INTO treatment_matches (id, recipient_id, contact_id) VALUES ('match','request','contact')")
            db.executescript((MIGRATIONS / "0034_treatment_legacy_import.sql").read_text())
            self.assertEqual(db.execute("SELECT contact_id,recipient_id FROM treatment_matches").fetchall(), [("contact", "request")])
            self.assertEqual(db.execute("SELECT submission_key FROM treatment_contacts").fetchone()[0], "example@example.test")
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            db.execute("DELETE FROM treatment_contacts WHERE id='contact'")
            self.assertEqual(db.execute("SELECT count(*) FROM treatment_matches").fetchone()[0], 0)

    def test_requires_explicit_partial_import_and_rejects_duplicate_identifiers_or_counts(self):
        with self.assertRaisesRegex(ValueError, "explicit --allow-incomplete"):
            migration.map_snapshot(snapshot())
        source = snapshot()
        source["contacts"][1]["sourceId"] = "42"
        with self.assertRaisesRegex(ValueError, "duplicate contact"):
            migration.map_snapshot(source, allow_incomplete=True)
        source = snapshot()
        source["counts"]["contacts"] = 999
        with self.assertRaisesRegex(ValueError, "counts do not reconcile"):
            migration.map_snapshot(source, allow_incomplete=True)
        source = snapshot()
        source["blockers"] = []
        with self.assertRaisesRegex(ValueError, "completeness flags"):
            migration.map_snapshot(source, allow_incomplete=True)

    def test_only_normalizes_unambiguous_zip_values_and_calendar_dates(self):
        self.assertEqual(migration.legacy_zip("55101.0000"), "55101")
        self.assertEqual(migration.legacy_zip("831.0"), "")
        self.assertEqual(migration.legacy_zip("0.0"), "")
        self.assertEqual(migration.legacy_zip("55101.5"), "")
        self.assertEqual(migration.legacy_date("02/31/2020"), "")
        self.assertEqual(migration.legacy_date("02/29/2020"), "2020-02-29")

    def test_verifier_detects_changed_fields_even_when_record_counts_match(self):
        source = snapshot()
        with database() as db:
            db.row_factory = sqlite3.Row
            db.executescript((MIGRATIONS / "0034_treatment_legacy_import.sql").read_text())
            import_rows(db, migration.map_snapshot(source, allow_incomplete=True))
            self.assertTrue(verifier.verify(db, source)["verified"])
            db.execute("UPDATE treatment_contacts SET phone='Unexpected value' WHERE legacy_source_id='42'")
            with self.assertRaisesRegex(ValueError, "source 42, field phone"):
                verifier.verify(db, source)

    def test_verifier_detects_changed_original_report_cells(self):
        source = snapshot()
        with database() as db:
            db.row_factory = sqlite3.Row
            db.executescript((MIGRATIONS / "0034_treatment_legacy_import.sql").read_text())
            import_rows(db, migration.map_snapshot(source, allow_incomplete=True))
            db.execute("UPDATE treatment_legacy_report_rows SET cells_json='[\"Changed\"]' WHERE id='legacy-treatment-report-completed-3'")
            with self.assertRaisesRegex(ValueError, "field cells_json"):
                verifier.verify(db, source)


if __name__ == "__main__":
    unittest.main()
