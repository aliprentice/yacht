-- D1 schema for the ai-tracker database (exported 13 Dec 2026). Structure only, no data.

CREATE TABLE answers (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER UNIQUE, run_id INTEGER, prompt_id INTEGER, engine TEXT, model TEXT, text TEXT, created_at TEXT DEFAULT (datetime('now')), in_tok INTEGER DEFAULT 0, out_tok INTEGER DEFAULT 0, searches INTEGER DEFAULT 0, x_in INTEGER DEFAULT 0, x_out INTEGER DEFAULT 0, cached_tok INTEGER DEFAULT 0, reason_tok INTEGER DEFAULT 0);

CREATE TABLE article_copy (cat TEXT PRIMARY KEY, run_id INTEGER, json TEXT, updated_at TEXT DEFAULT (datetime('now')));

CREATE TABLE articles (slug TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, body TEXT NOT NULL, cat TEXT, run_id INTEGER, status TEXT DEFAULT 'draft', published_at TEXT, updated_at TEXT DEFAULT (datetime('now')));

CREATE TABLE articles_backup_20261203(
  slug TEXT,
  title TEXT,
  description TEXT,
  body TEXT,
  cat TEXT,
  run_id INT,
  status TEXT,
  published_at TEXT,
  updated_at TEXT
);

CREATE TABLE articles_backup_20261205(
  slug TEXT,
  title TEXT,
  description TEXT,
  body TEXT,
  cat TEXT,
  run_id INT,
  status TEXT,
  published_at TEXT,
  updated_at TEXT
);

CREATE TABLE articles_backup_20261211(
  slug TEXT,
  title TEXT,
  description TEXT,
  body TEXT,
  cat TEXT,
  run_id INT,
  status TEXT,
  published_at TEXT,
  updated_at TEXT
);

CREATE TABLE batch_results (job_id INTEGER PRIMARY KEY, body TEXT, created_at TEXT DEFAULT (datetime('now')));

CREATE TABLE brands (id INTEGER PRIMARY KEY AUTOINCREMENT, category_id TEXT NOT NULL, name TEXT NOT NULL, aliases TEXT DEFAULT '[]', exhibitor INTEGER DEFAULT 0, booth TEXT, website TEXT, kind TEXT DEFAULT 'maker', note TEXT);

CREATE TABLE candidates (id INTEGER PRIMARY KEY AUTOINCREMENT, category_id TEXT, norm TEXT, raw_name TEXT, seen INTEGER DEFAULT 1, status TEXT DEFAULT 'pending', brand_id INTEGER, UNIQUE(category_id, norm));

CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER DEFAULT 1);

CREATE TABLE checks (id TEXT PRIMARY KEY, created_at TEXT DEFAULT (datetime('now')), company TEXT, product TEXT, website TEXT, email TEXT, ip TEXT, status TEXT DEFAULT 'pending', result TEXT, named INTEGER, interest INTEGER DEFAULT 0, cost_usd REAL);

CREATE TABLE citations (id INTEGER PRIMARY KEY AUTOINCREMENT, answer_id INTEGER, run_id INTEGER, url TEXT, domain TEXT);

CREATE TABLE contact_scan (row INTEGER PRIMARY KEY, url TEXT, status TEXT DEFAULT 'pending', result TEXT, updated_at TEXT);

CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (datetime('now')), kind TEXT NOT NULL, path TEXT, target TEXT, label TEXT, plan TEXT, from_path TEXT, country TEXT, bot INTEGER NOT NULL DEFAULT 0, owner INTEGER NOT NULL DEFAULT 0, ip TEXT, ua TEXT);

CREATE TABLE fit_scan (row INTEGER, kind TEXT, url TEXT, result TEXT, at TEXT, PRIMARY KEY(row,kind,url));

CREATE TABLE form_scan_b28 (brand_id INTEGER PRIMARY KEY, cat TEXT, rank INTEGER, name TEXT, ans INTEGER, own TEXT, status TEXT DEFAULT 'pending', result TEXT, at TEXT);

CREATE TABLE indexnow_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), n INTEGER, status INTEGER, note TEXT, urls TEXT);

CREATE TABLE jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, prompt_id INTEGER NOT NULL, engine TEXT NOT NULL, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, error TEXT, updated_at TEXT DEFAULT (datetime('now')), batch_id TEXT);

CREATE TABLE leads (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, value TEXT, email TEXT, company TEXT, website TEXT, note TEXT, ip TEXT, created_at TEXT DEFAULT (datetime('now')));

CREATE TABLE mentions (id INTEGER PRIMARY KEY AUTOINCREMENT, answer_id INTEGER, run_id INTEGER, engine TEXT, brand_id INTEGER, raw_name TEXT, position INTEGER, norm TEXT);

CREATE TABLE named_scan (slug TEXT PRIMARY KEY, company TEXT, cat TEXT, rank INTEGER, own TEXT, named TEXT, generic TEXT, pages TEXT, status TEXT, at TEXT DEFAULT (datetime('now')));

CREATE TABLE new_league_cand (run_id INTEGER, cat TEXT, brand_id INTEGER, name TEXT, kind TEXT, rank INTEGER, nm INTEGER, ans INTEGER, score REAL, leader_id INTEGER, leader TEXT, ld_score REAL, own TEXT, PRIMARY KEY(run_id, brand_id));

CREATE TABLE outreach_pages (slug TEXT PRIMARY KEY, company TEXT NOT NULL, bname TEXT NOT NULL, brand_id INTEGER NOT NULL, cat TEXT NOT NULL, run_id INTEGER NOT NULL, rank INTEGER, nm INTEGER, score REAL, leader_id INTEGER, ld_score REAL, own TEXT, ld_dom TEXT, pubs TEXT, views INTEGER DEFAULT 0, last_view TEXT, created_at TEXT DEFAULT (datetime('now')));

CREATE TABLE prompts (id INTEGER PRIMARY KEY AUTOINCREMENT, category_id TEXT NOT NULL, n INTEGER NOT NULL, text TEXT NOT NULL, persona TEXT, version INTEGER DEFAULT 1, active INTEGER DEFAULT 1, core INTEGER DEFAULT 1, weight INTEGER DEFAULT 1);

CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, category_id TEXT NOT NULL, label TEXT, prompt_limit INTEGER, created_at TEXT DEFAULT (datetime('now')), status TEXT DEFAULT 'running');

CREATE INDEX events_created ON events(created_at);

CREATE INDEX events_kind_target ON events(kind, target);

CREATE INDEX ix_answers_run ON answers(run_id);

CREATE INDEX ix_checks_created ON checks(created_at);

CREATE INDEX ix_citations_answer ON citations(answer_id);

CREATE INDEX ix_citations_run ON citations(run_id);

CREATE INDEX ix_jobs_run ON jobs(run_id);

CREATE INDEX ix_jobs_status ON jobs(status);

CREATE INDEX ix_mentions_answer ON mentions(answer_id);

CREATE INDEX ix_mentions_run ON mentions(run_id);

CREATE INDEX jobs_status ON jobs(status);

CREATE INDEX mentions_run ON mentions(run_id);
