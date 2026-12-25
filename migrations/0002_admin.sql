-- Who is signed in to /admin. The id is a hash, so this table cannot be used to sign in.
CREATE TABLE sessions (
  id     TEXT    PRIMARY KEY,
  at     INTEGER NOT NULL,
  until  INTEGER NOT NULL,
  place  TEXT    NOT NULL DEFAULT ''
) WITHOUT ROWID;

-- The last authenticator code that was used, so that none works twice.
CREATE TABLE kept (
  key   TEXT    PRIMARY KEY,
  value INTEGER NOT NULL
) WITHOUT ROWID;
