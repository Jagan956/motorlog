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
  UNIQUE(policy_id, ends), UNIQUE(policy_id, doc_id)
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
