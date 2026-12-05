-- Legacy people may have no email or known age, and multiple people can share
-- an email. Public submissions retain a separate unique deduplication key.
CREATE TABLE treatment_contacts_migrating (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  email_normalized TEXT NOT NULL,
  submission_key TEXT UNIQUE,
  age INTEGER,
  gender TEXT NOT NULL,
  city TEXT NOT NULL,
  zip_code TEXT NOT NULL,
  home_group TEXT NOT NULL,
  home_group_city TEXT NOT NULL,
  sobriety_date TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  legacy_source_id TEXT UNIQUE,
  legacy_data TEXT,
  source_incomplete INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO treatment_contacts_migrating
  (id, first_name, last_name, phone, email, email_normalized, submission_key,
   age, gender, city, zip_code, home_group, home_group_city, sobriety_date,
   active, notes, created_at, updated_at)
SELECT id, first_name, last_name, phone, email, email_normalized, email_normalized,
       age, gender, city, zip_code, home_group, home_group_city, sobriety_date,
       active, notes, created_at, updated_at
FROM treatment_contacts;

CREATE TABLE treatment_recipients_migrating (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  age INTEGER,
  gender TEXT NOT NULL,
  discharge_date TEXT NOT NULL,
  city TEXT NOT NULL,
  zip_code TEXT NOT NULL,
  treatment_facility TEXT NOT NULL,
  treatment_facility_phone TEXT NOT NULL,
  treatment_facility_address TEXT NOT NULL,
  submission_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched', 'pending', 'completed')),
  notes TEXT,
  legacy_source_id TEXT UNIQUE,
  legacy_data TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO treatment_recipients_migrating
  (id, first_name, last_name, phone, age, gender, discharge_date, city, zip_code,
   treatment_facility, treatment_facility_phone, treatment_facility_address,
   submission_key, status, notes, created_at, updated_at)
SELECT id, first_name, last_name, phone, age, gender, discharge_date, city, zip_code,
       treatment_facility, treatment_facility_phone, treatment_facility_address,
       submission_key, status, notes, created_at, updated_at
FROM treatment_recipients;

-- Save matches before replacing their parent tables; foreign keys stay enabled.
CREATE TABLE treatment_matches_migrating AS SELECT * FROM treatment_matches;
DROP TABLE treatment_matches;
DROP TABLE treatment_contacts;
DROP TABLE treatment_recipients;
ALTER TABLE treatment_contacts_migrating RENAME TO treatment_contacts;
ALTER TABLE treatment_recipients_migrating RENAME TO treatment_recipients;
CREATE INDEX idx_treatment_contacts_active_zip ON treatment_contacts(active, zip_code);
CREATE INDEX idx_treatment_contacts_email ON treatment_contacts(email_normalized);
CREATE INDEX idx_treatment_recipients_status ON treatment_recipients(status);
CREATE INDEX idx_treatment_recipients_zip ON treatment_recipients(zip_code);
CREATE TABLE treatment_matches (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL REFERENCES treatment_recipients(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES treatment_contacts(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 1,
  matched_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  matched_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);
INSERT INTO treatment_matches SELECT * FROM treatment_matches_migrating;
DROP TABLE treatment_matches_migrating;
CREATE INDEX idx_treatment_matches_contact ON treatment_matches(contact_id);
CREATE UNIQUE INDEX idx_treatment_matches_one_active_per_recipient
  ON treatment_matches(recipient_id) WHERE is_active = 1;

CREATE TABLE treatment_facilities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  zip_code TEXT NOT NULL,
  legacy_source_id TEXT NOT NULL UNIQUE,
  legacy_data TEXT NOT NULL
);
CREATE TABLE treatment_legacy_report_rows (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('unmatched', 'pending', 'completed')),
  source_row INTEGER NOT NULL,
  columns_json TEXT NOT NULL,
  cells_json TEXT NOT NULL
);
