-- Notes left by visitors. Nobody but the owner sees one until ok = 1.
CREATE TABLE notes (
  id    INTEGER PRIMARY KEY,
  place TEXT    NOT NULL,
  text  TEXT    NOT NULL,
  name  TEXT    NOT NULL DEFAULT '',
  who   TEXT    NOT NULL,
  at    INTEGER NOT NULL,
  ok    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX notes_shown ON notes (ok, place, at DESC);
CREATE UNIQUE INDEX notes_once ON notes (who, place, text);

-- One best score per visitor and race.
CREATE TABLE scores (
  race  TEXT    NOT NULL,
  who   TEXT    NOT NULL,
  name  TEXT    NOT NULL DEFAULT '',
  score INTEGER NOT NULL,
  at    INTEGER NOT NULL,
  PRIMARY KEY (race, who)
) WITHOUT ROWID;
CREATE INDEX scores_order ON scores (race, score, at);

-- How often somebody did something today. The key is a salted hash that changes daily; old days are deleted.
CREATE TABLE hits (
  day INTEGER NOT NULL,
  key TEXT    NOT NULL,
  n   INTEGER NOT NULL,
  PRIMARY KEY (day, key)
) WITHOUT ROWID;
