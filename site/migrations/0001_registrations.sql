-- Every registration submitted on /enroll, stored before anything else
-- happens to it. The Google Sheet (via Apps Script) is the staff view; this
-- table is the backup that guarantees nothing is lost if Google is down,
-- and the queue of deliveries still owed to the sheet.
CREATE TABLE IF NOT EXISTS registrations (
  id            TEXT PRIMARY KEY,          -- ISP26-XXXXXX, shown to the parent
  created_at    TEXT NOT NULL,             -- ISO 8601, UTC
  payload       TEXT NOT NULL,             -- the validated registration, JSON
  total_due     REAL NOT NULL,             -- fee + donation, USD
  delivered_at  TEXT,                      -- when the sheet + email accepted it
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT
);
CREATE INDEX IF NOT EXISTS registrations_pending ON registrations (delivered_at, created_at);
