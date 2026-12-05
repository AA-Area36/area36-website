CREATE TABLE treatment_contacts (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  email_normalized TEXT NOT NULL UNIQUE,
  age INTEGER NOT NULL,
  gender TEXT NOT NULL,
  city TEXT NOT NULL,
  zip_code TEXT NOT NULL,
  home_group TEXT NOT NULL,
  home_group_city TEXT NOT NULL,
  sobriety_date TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_treatment_contacts_active_zip ON treatment_contacts(active, zip_code);

CREATE TABLE treatment_recipients (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  age INTEGER NOT NULL,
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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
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
CREATE INDEX idx_treatment_matches_contact ON treatment_matches(contact_id);
CREATE UNIQUE INDEX idx_treatment_matches_one_active_per_recipient
  ON treatment_matches(recipient_id) WHERE is_active = 1;
