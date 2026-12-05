import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("prepare_treatment", Path(__file__).with_name("prepare-treatment-migration.py"))
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


class TreatmentSnapshotTests(unittest.TestCase):
    def test_preserves_original_fields_and_checkbox_state_without_coercion(self):
        fields = migration.read_form('''<form action="upcontact2.cfm">
          <input name="contactid" value="42" type="hidden">
          <input name="active" type="checkbox" checked>
          <input name="first" value="Example &amp; Test">
          <input name="dob" value="1976">
          <input name="groupzip" value="831.0">
          <select name="gender"><option value="Male">Male</option><option value="Female" selected>Female</option></select>
          <textarea name="note1">One &amp; two\n  Keep whitespace.</textarea>
          <input name="reject1" type="checkbox">
        </form>''', "upcontact2.cfm")
        self.assertEqual(fields["contactid"], "42")
        self.assertIs(fields["active"], True)
        self.assertIs(fields["reject1"], False)
        self.assertEqual(fields["first"], "Example & Test")
        self.assertEqual(fields["dob"], "1976")
        self.assertEqual(fields["groupzip"], "831.0")
        self.assertEqual(fields["gender"], "Female")
        self.assertEqual(fields["note1"], "One & two\n  Keep whitespace.")

    def test_rejects_missing_detail_pages_instead_of_exporting_a_partial_set(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "active-contact-navigation.json").write_text(json.dumps([{"inputs": [{"name": "contactid", "value": "42"}]}]))
            (root / "inactive-contact-navigation.json").write_text("[]")
            with self.assertRaisesRegex(ValueError, "Missing detailed active contact record 42"):
                migration.prepare_contacts(root)

    def test_rejects_duplicate_source_identifiers(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            row = {"inputs": [{"name": "contactid", "value": "42"}]}
            (root / "active-contact-navigation.json").write_text(json.dumps([row, row]))
            with self.assertRaisesRegex(ValueError, "duplicate original identifiers"):
                migration.expected_contact_ids(root, "active")

    def test_private_output_does_not_inherit_world_readable_permissions(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "snapshot.json"
            path.write_text("old")
            path.chmod(0o644)
            migration.write_private_json(path, {"contacts": []})
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(json.loads(path.read_text()), {"contacts": []})

    def test_unavailable_record_is_blocked_and_can_be_archived_with_its_summary(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "contact-html").mkdir()
            (root / "active-contact-navigation.json").write_text("[]")
            (root / "inactive-contact-navigation.json").write_text(json.dumps([{"inputs": [{"name": "contactid", "value": "42"}]}]))
            (root / "inactive-contacts-table.json").write_text(json.dumps({"rows": [{"cells": ["Original summary"]}]}))
            (root / "contact-html" / "inactive-42.html").write_text("<html>Legacy server error</html>")
            with self.assertRaisesRegex(ValueError, "contact 42 is unavailable"):
                migration.prepare_contacts(root)
            contacts, counts = migration.prepare_contacts(root, allow_incomplete=True)
            self.assertEqual(counts, {"active": 0, "inactive": 1})
            self.assertIsNone(contacts[0]["fields"])
            self.assertEqual(contacts[0]["warnings"], ["detail-unavailable"])
            self.assertEqual(contacts[0]["listSummary"], ["Original summary"])

    def test_partial_mode_still_rejects_a_different_records_details(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "contact-html").mkdir()
            (root / "active-contact-navigation.json").write_text(json.dumps([{"inputs": [{"name": "contactid", "value": "42"}]}]))
            (root / "inactive-contact-navigation.json").write_text("[]")
            (root / "contact-html" / "active-42.html").write_text('<form action="upcontact2.cfm"><input name="contactid" value="99"></form>')
            with self.assertRaisesRegex(ValueError, "Source identifier mismatch"):
                migration.prepare_contacts(root, allow_incomplete=True)

    def test_historical_report_preserves_duplicate_rows_and_ambiguous_dates(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            header = ["Discharge\nDate", "Facility", "Client\nName", "Release To\nAddress", "Gender/Birthdate", "Assigned To", "Date", "Completed", "Outcome"]
            row = ["01/01/2020", "Example Facility", "Example Person", "Example City", "Female\n06/11/1905", "Example Contact", "01/02/2020", "01/03/2020", "No Answer"]
            (root / "requests-report.json").write_text(json.dumps({"tables": [[["Completed Requests"], header, row, row]]}))
            report = migration.prepare_report(root)["sections"]["completed"]
            self.assertEqual(report["columns"], header)
            self.assertEqual(len(report["rows"]), 2)
            self.assertEqual(report["rows"][0]["cells"], row)
            self.assertEqual(report["rows"][1]["cells"], row)

    def test_source_snapshot_does_not_claim_destination_import_readiness(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ["active-contact-navigation.json", "inactive-contact-navigation.json", "facility-navigation.json", "unmatched-request-navigation.json"]:
                (root / name).write_text("[]")
            (root / "requests-report.json").write_text('{"tables": []}')
            (root / "active-contacts-source.html").write_text("0 Contacts")
            snapshot = migration.prepare_snapshot(root)
            self.assertTrue(snapshot["sourceRecordsComplete"])
            self.assertFalse(snapshot["readyForImport"])
            self.assertIn("destination schema", snapshot["importRequirements"][1])

    def test_rejects_a_missing_contact_list_despite_complete_detail_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "active-contact-navigation.json").write_text("[]")
            (root / "inactive-contact-navigation.json").write_text("[]")
            (root / "active-contacts-source.html").write_text("3214 Contacts")
            with self.assertRaisesRegex(ValueError, "does not match the legacy dashboard"):
                migration.prepare_snapshot(root)


if __name__ == "__main__":
    unittest.main()
