-- Applied on every start, so each statement must be safe to run again.

CREATE TABLE IF NOT EXISTS products (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    position    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS audiences (
    id   TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS providers (
    id   TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

-- One documentation set: a Confluence space or page tree, or a GitHub folder.
CREATE TABLE IF NOT EXISTS sources (
    id             TEXT PRIMARY KEY,
    provider_id    TEXT NOT NULL REFERENCES providers(id),
    product_id     TEXT NOT NULL REFERENCES products(id),
    audience_id    TEXT NOT NULL REFERENCES audiences(id),
    name           TEXT NOT NULL,
    config         TEXT NOT NULL, -- JSON passed to the provider
    last_synced_at INTEGER
);

CREATE TABLE IF NOT EXISTS pages (
    id            TEXT PRIMARY KEY, -- hash of the source and the page's id there
    source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    summary       TEXT NOT NULL,
    content       TEXT NOT NULL, -- plain text, used for search
    html          TEXT NOT NULL, -- sanitised
    headings      TEXT NOT NULL, -- JSON
    source_path   TEXT NOT NULL,
    source_url    TEXT NOT NULL,
    position      INTEGER NOT NULL, -- reading order within the source
    last_modified INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pages_source ON pages(source_id, position);

CREATE TABLE IF NOT EXISTS page_relationships (
    from_page_id      TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    to_page_id        TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    relationship_type TEXT NOT NULL CHECK (
        relationship_type IN ('parent', 'next', 'previous')
    ),
    PRIMARY KEY (from_page_id, relationship_type)
);
CREATE INDEX IF NOT EXISTS idx_page_relationships_to
    ON page_relationships(to_page_id, relationship_type);

CREATE TABLE IF NOT EXISTS sync_log (
    id            TEXT PRIMARY KEY,
    source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    triggered_by  TEXT NOT NULL CHECK (triggered_by IN ('webhook', 'schedule', 'manual')),
    status        TEXT NOT NULL CHECK (status IN ('started', 'success', 'error')),
    pages_added   INTEGER NOT NULL DEFAULT 0,
    pages_updated INTEGER NOT NULL DEFAULT 0,
    pages_removed INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    started_at    INTEGER NOT NULL,
    completed_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sync_log_source ON sync_log(source_id, started_at);

-- Full-text search. The triggers keep the index in step with `pages`.
CREATE VIRTUAL TABLE IF NOT EXISTS page_search USING fts5(
    title,
    content,
    content = 'pages',
    content_rowid = 'rowid',
    tokenize = 'porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS pages_ai AFTER INSERT ON pages BEGIN
    INSERT INTO page_search(rowid, title, content)
    VALUES (new.rowid, new.title, new.content);
END;

CREATE TRIGGER IF NOT EXISTS pages_au AFTER UPDATE ON pages BEGIN
    INSERT INTO page_search(page_search, rowid, title, content)
    VALUES ('delete', old.rowid, old.title, old.content);
    INSERT INTO page_search(rowid, title, content)
    VALUES (new.rowid, new.title, new.content);
END;

CREATE TRIGGER IF NOT EXISTS pages_ad AFTER DELETE ON pages BEGIN
    INSERT INTO page_search(page_search, rowid, title, content)
    VALUES ('delete', old.rowid, old.title, old.content);
END;
