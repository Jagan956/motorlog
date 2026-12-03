PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('customer','staff')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT,
  mode TEXT NOT NULL CHECK(mode IN ('register','login')),
  digest TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id), expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_windows (
  token TEXT PRIMARY KEY, hits INTEGER NOT NULL, resets_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS policies (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES accounts(id),
  plate TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(owner_id, plate)
);
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY, policy_id TEXT NOT NULL REFERENCES policies(id),
  kind TEXT NOT NULL CHECK(kind IN ('enrolment','renewal')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined')),
  created_at INTEGER NOT NULL, reviewer_id TEXT REFERENCES accounts(id),
  decided_at INTEGER, note TEXT NOT NULL DEFAULT '',
  insurer TEXT, number TEXT, starts TEXT, ends TEXT, paise INTEGER, doc_id TEXT,
  CHECK(kind='renewal' OR (insurer IS NOT NULL AND number IS NOT NULL AND starts IS NOT NULL
      AND ends IS NOT NULL AND ends >= starts AND paise IS NOT NULL AND paise >= 0 AND doc_id IS NOT NULL)),
  CHECK((status='pending' AND reviewer_id IS NULL AND decided_at IS NULL) OR
        (status!='pending' AND reviewer_id IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_request ON requests(policy_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS request_policy ON requests(policy_id,created_at);
CREATE INDEX IF NOT EXISTS request_doc ON requests(doc_id);
CREATE TABLE IF NOT EXISTS terms (
  id TEXT PRIMARY KEY, policy_id TEXT NOT NULL REFERENCES policies(id),
  request_id TEXT NOT NULL UNIQUE REFERENCES requests(id), insurer TEXT NOT NULL,
  number TEXT NOT NULL, starts TEXT NOT NULL, ends TEXT NOT NULL CHECK(ends>=starts),
  paise INTEGER NOT NULL CHECK(paise>=0), doc_id TEXT NOT NULL,
  UNIQUE(policy_id, doc_id)
);
CREATE INDEX IF NOT EXISTS term_doc ON terms(doc_id);
CREATE TABLE IF NOT EXISTS request_events (
  id INTEGER PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id),
  actor_id TEXT NOT NULL REFERENCES accounts(id),
  action TEXT NOT NULL CHECK(action IN ('submitted','approved','declined')),
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS request_event_id ON request_events(request_id, id);

CREATE TABLE IF NOT EXISTS correction_messages (
  id INTEGER PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id),
  author_id TEXT NOT NULL REFERENCES accounts(id), kind TEXT NOT NULL CHECK(kind IN ('ask','reply')),
  field TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, doc_id TEXT
);
CREATE INDEX IF NOT EXISTS correction_request ON correction_messages(request_id,id);
CREATE INDEX IF NOT EXISTS correction_doc ON correction_messages(doc_id);

CREATE TABLE IF NOT EXISTS request_covers (
  request_id TEXT PRIMARY KEY REFERENCES requests(id), names TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS document_deletions (
  doc_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ocr_reviews (
  request_id TEXT NOT NULL REFERENCES requests(id), field TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('correct','corrected','missing')),
  method TEXT NOT NULL, confidence TEXT NOT NULL, shape TEXT NOT NULL,
  PRIMARY KEY(request_id,field)
);
CREATE INDEX IF NOT EXISTS ocr_reviews_field ON ocr_reviews(field,outcome);

CREATE TABLE IF NOT EXISTS cover_periods (
  request_id TEXT NOT NULL REFERENCES requests(id), kind TEXT NOT NULL,
  starts TEXT NOT NULL, ends TEXT NOT NULL CHECK(ends>=starts), evidence TEXT NOT NULL,
  PRIMARY KEY(request_id, kind)
);
CREATE TABLE IF NOT EXISTS policy_drafts (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES accounts(id), doc_id TEXT NOT NULL,
  fields TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
  request_id TEXT UNIQUE REFERENCES requests(id)
);
CREATE INDEX IF NOT EXISTS drafts_owner ON policy_drafts(owner_id,updated_at);
CREATE TABLE IF NOT EXISTS fleets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fleet_members (
  fleet_id TEXT NOT NULL REFERENCES fleets(id), user_id TEXT NOT NULL REFERENCES accounts(id),
  role TEXT NOT NULL CHECK(role IN ('manager','reviewer')), PRIMARY KEY(fleet_id,user_id)
);
CREATE INDEX IF NOT EXISTS member_fleets ON fleet_members(user_id);
CREATE TABLE IF NOT EXISTS fleet_invites (
  fleet_id TEXT NOT NULL REFERENCES fleets(id), email TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY(fleet_id,email)
);
CREATE TABLE IF NOT EXISTS fleet_vehicles (
  policy_id TEXT PRIMARY KEY REFERENCES policies(id), fleet_id TEXT NOT NULL REFERENCES fleets(id)
);
CREATE INDEX IF NOT EXISTS fleet_vehicle_list ON fleet_vehicles(fleet_id);
CREATE TABLE IF NOT EXISTS fleet_assignments (
  request_id TEXT PRIMARY KEY REFERENCES requests(id), user_id TEXT NOT NULL REFERENCES accounts(id),
  assigned_by TEXT NOT NULL REFERENCES accounts(id), assigned_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS evaluation_sets (
  fingerprint TEXT PRIMARY KEY, partition TEXT NOT NULL CHECK(partition IN ('development','holdout'))
);
CREATE TABLE IF NOT EXISTS evaluation_runs (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, partition TEXT NOT NULL, model TEXT NOT NULL,
  reader_version TEXT NOT NULL, created_at INTEGER NOT NULL, published_at INTEGER
);
CREATE TABLE IF NOT EXISTS evaluation_cases (
  run_id TEXT NOT NULL REFERENCES evaluation_runs(id), fingerprint TEXT NOT NULL REFERENCES evaluation_sets(fingerprint),
  label TEXT NOT NULL, accepted INTEGER NOT NULL, field_counts TEXT NOT NULL,
  PRIMARY KEY(run_id,fingerprint)
);
CREATE TABLE IF NOT EXISTS review_fingerprints (
  request_id TEXT PRIMARY KEY REFERENCES requests(id), fingerprint TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS review_fingerprint ON review_fingerprints(fingerprint);
