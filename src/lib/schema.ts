/** Increase when a change here means existing databases must be rebuilt. */
export const SCHEMA_VERSION = 2;

export const SCHEMA = /* sql */ `
PRAGMA user_version = ${SCHEMA_VERSION};
CREATE TABLE items (
  id TEXT PRIMARY KEY,            -- the bundle's item id
  collection TEXT NOT NULL,       -- a collection id from corpus.yaml
  title TEXT NOT NULL,
  date TEXT,                      -- as in the bundle: YYYY[-MM[-DD]], a range a/b, trailing ~ for approximate
  year INTEGER,                   -- first and last year of the date
  year_end INTEGER,
  num_pages INTEGER NOT NULL,     -- highest page number
  source_url TEXT,
  rights TEXT,
  fields TEXT                     -- JSON object of the fields declared in corpus.yaml
);
CREATE TABLE pages (
  id TEXT PRIMARY KEY,            -- <item>.p<page>
  item_id TEXT NOT NULL REFERENCES items(id),
  page INTEGER NOT NULL,
  label TEXT,                     -- printed page number, when it differs
  render_w INTEGER,               -- pixel size the region boxes are expressed in
  render_h INTEGER,
  image TEXT,                     -- key of the page's PDF or image in PDF_SOURCE
  ocr_model TEXT
);
CREATE INDEX pages_item ON pages(item_id, page);
CREATE TABLE regions (
  rowid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,        -- <item>.p<page>.r<idx>
  page_id TEXT NOT NULL REFERENCES pages(id),
  item_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  cls TEXT NOT NULL,              -- the source's own name for the kind of region (Section-header, Picture, …)
  grp TEXT NOT NULL,              -- region type used by filters
  x0 INTEGER, y0 INTEGER, x1 INTEGER, y1 INTEGER,  -- box in render_w × render_h pixels; NULL when unknown
  text TEXT NOT NULL
);
CREATE INDEX regions_page ON regions(page_id, idx);
CREATE TABLE stats (json TEXT NOT NULL);  -- one row, see stats.ts
CREATE VIRTUAL TABLE regions_fts USING fts5(
  text,
  content='regions',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);
`;
