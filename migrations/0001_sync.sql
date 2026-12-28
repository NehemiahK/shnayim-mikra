-- Optional sync between devices. Everything readable here is meaningless on its
-- own: ids are hashes, names are keyed hashes, and data is encrypted by the reader.

CREATE TABLE sync_buckets (
  id TEXT PRIMARY KEY,
  -- Goes up with every write, so a device can ask for "everything since N".
  seq INTEGER NOT NULL DEFAULT 0,
  -- A deleted bucket keeps its row, so a device that was offline at the time
  -- learns of the deletion instead of uploading everything again.
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE sync_records (
  bucket TEXT NOT NULL,
  name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (bucket, name)
) WITHOUT ROWID;

-- Limits how many buckets one address can create in a day. Older days are removed.
CREATE TABLE sync_creations (
  day TEXT NOT NULL,
  ip TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, ip)
) WITHOUT ROWID;
