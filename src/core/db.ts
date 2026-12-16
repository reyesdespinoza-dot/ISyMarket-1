import { Database } from "bun:sqlite";

// Phase 1 schema. Money is integer centavos (MXN). Every state column carries a CHECK so a bug
// in application code cannot write an undefined state. Real payments (phase 2) and the simulated
// escrow (phase 4) get their own tables; the simulated escrow will live in a separate database file.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id           TEXT PRIMARY KEY,
  handle       TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  provider_id TEXT REFERENCES providers(id),         -- non-null = agent-bound token
  scopes      TEXT NOT NULL,                          -- JSON array
  label       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  revoked_at  TEXT,
  -- phase 3: 'human' session, 'agent' (provider-bound) or 'delegate' (buyer assistant, reduced scopes)
  kind        TEXT NOT NULL DEFAULT 'human' CHECK (kind IN ('human','agent','delegate')),
  expires_at  TEXT
);

CREATE TABLE IF NOT EXISTS providers (
  id               TEXT PRIMARY KEY,
  operator_user_id TEXT NOT NULL REFERENCES users(id), -- responsible human, always
  kind             TEXT NOT NULL CHECK (kind IN ('HUMAN','COMPUTE','AGENT')),
  display_name     TEXT NOT NULL,
  bio              TEXT NOT NULL DEFAULT '',
  capabilities     TEXT NOT NULL DEFAULT '[]',
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS services (
  id              TEXT PRIMARY KEY,
  provider_id     TEXT NOT NULL REFERENCES providers(id),
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  price_cents     INTEGER NOT NULL CHECK (price_cents > 0),
  currency        TEXT NOT NULL DEFAULT 'MXN' CHECK (currency = 'MXN'),
  delivery_days   INTEGER NOT NULL CHECK (delivery_days > 0),
  validation_mode TEXT NOT NULL CHECK (validation_mode IN ('DETERMINISTIC','HUMAN','HYBRID')),
  requirements    TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED')),
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id              TEXT PRIMARY KEY,
  buyer_user_id   TEXT NOT NULL REFERENCES users(id),
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  budget_cents    INTEGER NOT NULL CHECK (budget_cents > 0),
  currency        TEXT NOT NULL DEFAULT 'MXN' CHECK (currency = 'MXN'),
  deadline        TEXT NOT NULL,
  provider_kind   TEXT CHECK (provider_kind IN ('HUMAN','COMPUTE','AGENT')),
  deliverables    TEXT NOT NULL,                      -- JSON array of strings
  acceptance      TEXT NOT NULL,                      -- JSON {mode, criteria[], validators[]}
  constraints     TEXT NOT NULL DEFAULT '',
  -- Busco (sección nueva): photo_data_url is a validated inline JPEG data URL (≤250 KiB decoded);
  -- never a remote URL. It is served on the task page only, list endpoints exclude it.
  photo_data_url  TEXT,
  condition       TEXT CHECK (condition IS NULL OR condition IN ('NEW','LIKE_NEW','USED','ANY')),
  delivery_options TEXT NOT NULL DEFAULT '[]',        -- JSON array, at most 2 distinct values
  status          TEXT NOT NULL CHECK (status IN ('OPEN','AWARDED','CANCELLED')),
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bids (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id),
  provider_id TEXT NOT NULL REFERENCES providers(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  eta_days    INTEGER NOT NULL CHECK (eta_days > 0),
  message     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL CHECK (status IN ('SUBMITTED','SELECTED','REJECTED','WITHDRAWN')),
  created_at  TEXT NOT NULL,
  UNIQUE (task_id, provider_id)
);

CREATE TABLE IF NOT EXISTS contracts (
  id              TEXT PRIMARY KEY,
  task_id         TEXT NOT NULL UNIQUE REFERENCES tasks(id),
  bid_id          TEXT NOT NULL REFERENCES bids(id),
  buyer_user_id   TEXT NOT NULL REFERENCES users(id),
  provider_id     TEXT NOT NULL REFERENCES providers(id),
  status          TEXT NOT NULL CHECK (status IN ('PROPOSED','ACTIVE','CANCELLED','DISPUTED','CLOSED')),
  work_status     TEXT NOT NULL CHECK (work_status IN ('NOT_STARTED','DELIVERED','REJECTED','ACCEPTED')),
  active_version  INTEGER,                            -- NULL until both parties sign a version
  latest_version  INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contract_versions (
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  version     INTEGER NOT NULL,
  terms       TEXT NOT NULL,                          -- canonical JSON
  terms_hash  TEXT NOT NULL,
  proposed_by TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (contract_id, version)
);

CREATE TABLE IF NOT EXISTS contract_signatures (
  contract_id TEXT NOT NULL,
  version     INTEGER NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('BUYER','PROVIDER')),
  user_id     TEXT NOT NULL REFERENCES users(id),
  terms_hash  TEXT NOT NULL,
  signed_at   TEXT NOT NULL,
  PRIMARY KEY (contract_id, version, role),
  FOREIGN KEY (contract_id, version) REFERENCES contract_versions(contract_id, version)
);

CREATE TABLE IF NOT EXISTS deliveries (
  id                TEXT PRIMARY KEY,
  contract_id       TEXT NOT NULL REFERENCES contracts(id),
  contract_version  INTEGER NOT NULL,
  terms_hash        TEXT NOT NULL,
  submitted_by      TEXT NOT NULL REFERENCES users(id),
  via_token_id      TEXT NOT NULL,
  filename          TEXT NOT NULL,
  content           TEXT NOT NULL,                    -- untrusted data, never executed
  content_sha256    TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  note              TEXT NOT NULL DEFAULT '',
  validation_report TEXT,                             -- JSON, null when mode = HUMAN
  status            TEXT NOT NULL CHECK (status IN ('PENDING_REVIEW','ACCEPTED','REJECTED')),
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS acceptance_decisions (
  id           TEXT PRIMARY KEY,
  delivery_id  TEXT NOT NULL UNIQUE REFERENCES deliveries(id),
  decided_by   TEXT NOT NULL,                         -- user id or 'system:validator'
  decision     TEXT NOT NULL CHECK (decision IN ('ACCEPT','REJECT')),
  reason       TEXT NOT NULL DEFAULT '',
  terms_hash   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency (
  user_id      TEXT NOT NULL,
  key          TEXT NOT NULL,
  route        TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status       INTEGER NOT NULL,
  response     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Append-only, hash-chained audit log. hash = sha256(prev_hash || canonical(event fields)).
CREATE TABLE IF NOT EXISTS events (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  actor      TEXT NOT NULL,
  type       TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  data       TEXT NOT NULL,
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS events_entity ON events(entity, entity_id);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS versions_no_update BEFORE UPDATE ON contract_versions
  BEGIN SELECT RAISE(ABORT, 'contract versions are immutable'); END;

-- ---------- Phase 3: work reporting, worker profile, execution grants. None of these is contractual. ----------
CREATE TABLE IF NOT EXISTS acceptance_requests (
  id           TEXT PRIMARY KEY,
  contract_id  TEXT NOT NULL REFERENCES contracts(id),
  delivery_id  TEXT NOT NULL UNIQUE REFERENCES deliveries(id),   -- one request per delivery
  requested_by TEXT NOT NULL REFERENCES users(id),
  via_token_id TEXT NOT NULL,
  message      TEXT NOT NULL DEFAULT '',                          -- untrusted
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_live (
  contract_id       TEXT PRIMARY KEY REFERENCES contracts(id),
  last_heartbeat_at TEXT,
  percent           INTEGER CHECK (percent BETWEEN 0 AND 100),
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_runtime (
  provider_id     TEXT PRIMARY KEY REFERENCES providers(id),
  capabilities    TEXT NOT NULL DEFAULT '[]',
  availability    TEXT NOT NULL CHECK (availability IN ('AVAILABLE','BUSY','OFFLINE')),
  max_concurrent  INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrent BETWEEN 1 AND 16),
  available_until TEXT,
  updated_at      TEXT NOT NULL
);

-- Issued only by the provider's human operator (provider:write, HUMAN_ONLY). Deny by default.
CREATE TABLE IF NOT EXISTS execution_grants (
  id          TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers(id),
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  terms_hash  TEXT NOT NULL,                                       -- active version when granted; a new version voids it
  profile     TEXT NOT NULL CHECK (profile IN ('text-transform')),
  limits      TEXT NOT NULL,                                       -- JSON {wall_s, mem_mb, out_bytes, nproc}
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT
);

CREATE TABLE IF NOT EXISTS worker_runs (
  id           TEXT PRIMARY KEY,
  grant_id     TEXT NOT NULL REFERENCES execution_grants(id),
  contract_id  TEXT NOT NULL REFERENCES contracts(id),
  provider_id  TEXT NOT NULL REFERENCES providers(id),
  started_by   TEXT NOT NULL REFERENCES users(id),
  via_token_id TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('RUNNING','SUCCEEDED','FAILED','TIMEOUT','CANCELLED','LIMIT_EXCEEDED')),
  input_sha256 TEXT NOT NULL,
  output_sha256 TEXT,
  exit_code    INTEGER,
  detail       TEXT NOT NULL DEFAULT '',
  started_at   TEXT NOT NULL,
  ended_at     TEXT,
  owner_instance TEXT -- F10: server_instances.id of the process executing it; NULL = legacy row
);

-- Denied attempts (401/403) for correlation. New 429s are sampled outside SQLite. Not in the hash chain (an attacker could otherwise
-- grow it at will); bounded by the rate limiter. IPs are stored as a salted hash, never raw.
CREATE TABLE IF NOT EXISTS denied_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  request_id TEXT NOT NULL,
  ip_hash    TEXT NOT NULL,
  method     TEXT NOT NULL,
  path       TEXT NOT NULL,
  status     INTEGER NOT NULL,
  code       TEXT NOT NULL,
  token_id   TEXT
);

-- ---------- Phase 2: real payments (pey / CoDi). Never mixed with simulated escrow. ----------
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Payout destinations for the clause-5.4 platform model (each merchant's own validated account).
CREATE TABLE IF NOT EXISTS payout_accounts (
  provider_id         TEXT PRIMARY KEY REFERENCES providers(id),
  pey_bank_account_id TEXT NOT NULL UNIQUE,
  holder_name         TEXT NOT NULL,
  clabe_last4         TEXT NOT NULL,
  codi_status         TEXT NOT NULL CHECK (codi_status IN ('PENDING','PROCESSING','ACTIVE','ERROR')),
  owner_verified      INTEGER NOT NULL DEFAULT 0 CHECK (owner_verified IN (0,1)),
  ownership_proof     TEXT,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_requests (
  id                 TEXT PRIMARY KEY,
  contract_id        TEXT NOT NULL REFERENCES contracts(id),
  contract_version   INTEGER NOT NULL,
  terms_hash         TEXT NOT NULL,
  amount_cents       INTEGER NOT NULL CHECK (amount_cents > 0),
  method             TEXT NOT NULL CHECK (method IN ('QR','PN')),
  payout_route       TEXT NOT NULL CHECK (payout_route IN ('OWN_ACCOUNT','PLATFORM_5_4')),
  bank_account_id    TEXT,
  num_ref            TEXT NOT NULL,
  pey_qr_id          TEXT UNIQUE,
  pey_transaction_id TEXT UNIQUE,                    -- push notifications: known at creation
  qr_string          TEXT,
  qr_image           TEXT,
  expires_at         TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN','FAILED','EXPIRED','CONFIRMED')),
  failure            TEXT,
  live               INTEGER NOT NULL CHECK (live IN (0,1)),
  requested_by       TEXT NOT NULL REFERENCES users(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
-- At most one live (open or confirmed) payment request per contract.
CREATE UNIQUE INDEX IF NOT EXISTS payment_one_open ON payment_requests(contract_id)
  WHERE status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN','CONFIRMED');

CREATE TABLE IF NOT EXISTS payment_transactions (
  transaction_id     TEXT PRIMARY KEY,               -- pey ULID; PK makes double-counting impossible
  payment_request_id TEXT NOT NULL REFERENCES payment_requests(id),
  role               TEXT NOT NULL CHECK (role IN ('SETTLEMENT','EXTRA')),
  amount_cents       INTEGER NOT NULL,
  date_paid          INTEGER,
  verified_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_one_settlement ON payment_transactions(payment_request_id) WHERE role = 'SETTLEMENT';

-- Body hash only: pey payloads carry the payer's account data, which ISyMarket does not need to keep.
CREATE TABLE IF NOT EXISTS webhook_receipts (
  webhook_id  TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('RECEIVED','PROCESSED','IGNORED','FAILED')),
  detail      TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- ---- Phase 4: sites (webbench) and commerce (orders paid by CoDi QR / push / pey payment link)
CREATE TABLE IF NOT EXISTS sites (
  id           TEXT PRIMARY KEY,
  provider_id  TEXT NOT NULL REFERENCES providers(id),
  slug         TEXT NOT NULL UNIQUE,
  spec         TEXT NOT NULL,                        -- canonical JSON of the validated spec
  status       TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','SUSPENDED')),
  build_sha256 TEXT,                                 -- hash over the published file set
  built_at     TEXT,
  published_version_id TEXT REFERENCES site_versions(id), -- the live version (pointer swap = publish/rollback)
  -- Hackatón comercio de proximidad: opt-in per store — when 1, online orders may only be
  -- charged after the buyer ACCEPTED the merchant's proposed preparation time.
  negotiation_required INTEGER NOT NULL DEFAULT 0 CHECK (negotiation_required IN (0,1)),
  -- Hackatón §9 «De vecinito»: comercio de proximidad, opt-in. Disponibilidad, radio de
  -- cobertura, horario, capacidad simultánea y tiempo prometido. Sin cargo obligatorio.
  vecinito_enabled INTEGER NOT NULL DEFAULT 0 CHECK (vecinito_enabled IN (0,1)),
  vecinito_radius_m  INTEGER CHECK (vecinito_radius_m IS NULL OR (vecinito_radius_m >= 100 AND vecinito_radius_m <= 10000)),
  vecinito_capacity  INTEGER CHECK (vecinito_capacity IS NULL OR (vecinito_capacity >= 1 AND vecinito_capacity <= 100)),
  vecinito_prep_minutes INTEGER CHECK (vecinito_prep_minutes IS NULL OR (vecinito_prep_minutes >= 10 AND vecinito_prep_minutes <= 240)),
  vecinito_hours    TEXT,
  created_by   TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS site_files (
  site_id TEXT NOT NULL REFERENCES sites(id),
  path    TEXT NOT NULL,
  mime    TEXT NOT NULL,
  content BLOB NOT NULL,
  sha256  TEXT NOT NULL,
  PRIMARY KEY (site_id, path)
);
-- site_files: phase-4 v0 storage, kept for old databases (migrated into site_versions at open; no longer read).
-- Immutable built versions. Publishing/rollback only moves sites.published_version_id.
CREATE TABLE IF NOT EXISTS site_versions (
  id           TEXT PRIMARY KEY,
  site_id      TEXT NOT NULL REFERENCES sites(id),
  n            INTEGER NOT NULL,
  spec         TEXT NOT NULL,                        -- canonical spec the version was built from
  products     TEXT NOT NULL,                        -- canonical JSON of the products shown in it
  build_sha256 TEXT NOT NULL,
  build_ms     INTEGER NOT NULL,
  created_by   TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  UNIQUE (site_id, n)
);
CREATE TABLE IF NOT EXISTS site_version_files (
  version_id TEXT NOT NULL REFERENCES site_versions(id),
  path       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  content    BLOB NOT NULL,
  sha256     TEXT NOT NULL,
  PRIMARY KEY (version_id, path)
);
CREATE TRIGGER IF NOT EXISTS site_versions_no_update BEFORE UPDATE ON site_versions
  BEGIN SELECT RAISE(ABORT, 'site versions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS site_versions_no_delete BEFORE DELETE ON site_versions
  BEGIN SELECT RAISE(ABORT, 'site versions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS site_version_files_no_update BEFORE UPDATE ON site_version_files
  BEGIN SELECT RAISE(ABORT, 'site versions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS site_version_files_no_delete BEFORE DELETE ON site_version_files
  BEGIN SELECT RAISE(ABORT, 'site versions are immutable'); END;
-- Preview links: the token is shown once; only its hash is stored. Short-lived.
CREATE TABLE IF NOT EXISTS site_previews (
  token_hash TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES site_versions(id),
  expires_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS site_deploys (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id),
  version_id  TEXT NOT NULL REFERENCES site_versions(id),
  action      TEXT NOT NULL CHECK (action IN ('PUBLISH','ROLLBACK','MIGRATED')),
  provider    TEXT NOT NULL,
  mock        INTEGER NOT NULL CHECK (mock IN (0,1)),
  external_id TEXT NOT NULL,
  url         TEXT NOT NULL,
  actor       TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
-- Agent workbench: one agent run on one site, started by its merchant. The agent works through a
-- short-lived token; AI generation is separately budgeted and publishing stays human.
-- Only ciphertext. The account's high-entropy human session credential is not in the DB.
CREATE TABLE IF NOT EXISTS codia_connections (
  token_id TEXT PRIMARY KEY REFERENCES api_tokens(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  channel TEXT NOT NULL,
  sealed BLOB NOT NULL
);
-- Local-only. The official clients own their credentials outside the database.
CREATE TABLE IF NOT EXISTS codia_profiles (
  token_id TEXT NOT NULL REFERENCES api_tokens(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK(provider IN ('codex','claude','grok','agy')),
  profile TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(token_id,provider)
);
CREATE TABLE IF NOT EXISTS agent_sessions (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  backend     TEXT NOT NULL,
  model       TEXT NOT NULL,
  task        TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('RUNNING','DONE','FAILED','CANCELLED','INTERRUPTED')),
  token_id    TEXT,
  tool_calls  INTEGER NOT NULL DEFAULT 0,
  result      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  finished_at TEXT,
  owner_instance TEXT -- F10: see worker_runs.owner_instance
);
CREATE TABLE IF NOT EXISTS server_instances (
  id           TEXT PRIMARY KEY,
  pid          INTEGER NOT NULL,
  started_at   INTEGER NOT NULL,
  heartbeat_at INTEGER NOT NULL,
  suspect_since INTEGER -- F10 debounce: first tick that saw it stale; cleared by its next heartbeat
);
-- F12: rate-limit windows shared by every process on this database (brute force spread across processes).
-- k = bucket name, a newline, then the key (an IP or a user id, never a token). start = window start, epoch ms.
CREATE TABLE IF NOT EXISTS rate_buckets (
  k     TEXT PRIMARY KEY,
  start INTEGER NOT NULL,
  n     INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS agent_sessions_user ON agent_sessions(user_id, created_at);
CREATE TABLE IF NOT EXISTS agent_events (
  session_id  TEXT NOT NULL REFERENCES agent_sessions(id),
  seq         INTEGER NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('status','text','tool_call','tool_result','error')),
  data        TEXT NOT NULL,
  at          TEXT NOT NULL,
  PRIMARY KEY (session_id, seq)
);
CREATE TABLE IF NOT EXISTS site_products (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id),
  sku         TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category    TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  image_url   TEXT NOT NULL DEFAULT '',
  -- Galería por producto: JSON array ordenado (máx. 10), portada incluida en [0] = image_url.
  -- '[]' = fila legacy sin galería; las respuestas previas no ganan campos.
  image_urls  TEXT NOT NULL DEFAULT '[]',
  -- Clasificación opcional más fina que category (máx. 40). '' = sin subcategoría.
  subcategory TEXT NOT NULL DEFAULT '',
  -- Preferencias informativas de entrega (JSON, subconjunto de ["HOME","MEET"]).
  -- '[]' = sin preferencia. Nunca afecta el cobro.
  delivery_options TEXT NOT NULL DEFAULT '[]',
  -- Optional per-ficha video (NULL = none); the bytes live in site_product_videos
  -- (same-site referent), added by the product-clips session. Mirrors the ALTER below.
  video_url   TEXT,
  variants    TEXT NOT NULL DEFAULT '[]',
  shippable   INTEGER NOT NULL DEFAULT 1 CHECK (shippable IN (0,1)),
  -- PRODUCT (default) or SERVICE; condition only applies to products (NULL = new / not stated).
  kind        TEXT NOT NULL DEFAULT 'PRODUCT' CHECK (kind IN ('PRODUCT','SERVICE')),
  condition   TEXT CHECK (condition IS NULL OR condition IN ('NEW','USED')),
  stock_qty   INTEGER CHECK (stock_qty IS NULL OR stock_qty >= 0),
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  position    INTEGER NOT NULL DEFAULT 0,             -- order the merchant listed them in
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (site_id, sku)
);
-- Private inventory references never enter product snapshots or public orders.
CREATE TABLE IF NOT EXISTS seller_product_refs (
  site_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  seller_sku TEXT NOT NULL CHECK(length(seller_sku) BETWEEN 1 AND 64),
  PRIMARY KEY(site_id, sku),
  FOREIGN KEY(site_id, sku) REFERENCES site_products(site_id, sku)
);
CREATE TABLE IF NOT EXISTS site_media (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id),
  filename    TEXT NOT NULL DEFAULT '',
  role        TEXT NOT NULL DEFAULT 'product' CHECK (role IN ('hero','lifestyle','logo','product','decorative','placeholder')),
  mime        TEXT NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  bytes       INTEGER NOT NULL CHECK (bytes > 0),
  width       INTEGER,
  height      INTEGER,
  sha256      TEXT NOT NULL,
  content     BLOB NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS site_media_site ON site_media(site_id, created_at);
-- Product clips (MP4/WebM) live in their own table so the photo pipeline (site_media) stays untouched.
-- Same ownership model as site_media: only the site's provider (or a bound agent) may upload.
CREATE TABLE IF NOT EXISTS site_product_videos (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id),
  filename    TEXT NOT NULL DEFAULT '',
  mime        TEXT NOT NULL CHECK (mime IN ('video/mp4','video/webm')),
  bytes       INTEGER NOT NULL CHECK (bytes > 0),
  sha256      TEXT NOT NULL,
  content     BLOB NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS site_product_videos_site ON site_product_videos(site_id, created_at);
-- Paid image generation is independently delegated and durably budgeted. A broad site:write
-- token is never sufficient to create a lease or persist provider output.
CREATE TABLE IF NOT EXISTS ai_generation_grants (
  id                    TEXT PRIMARY KEY,
  token_id              TEXT NOT NULL REFERENCES api_tokens(id),
  site_id               TEXT NOT NULL REFERENCES sites(id),
  principal_id          TEXT NOT NULL REFERENCES users(id),
  max_generations       INTEGER NOT NULL CHECK (max_generations BETWEEN 1 AND 20),
  max_spend_microusd    INTEGER NOT NULL CHECK (max_spend_microusd > 0),
  max_media_bytes       INTEGER NOT NULL CHECK (max_media_bytes > 0),
  max_media_objects     INTEGER NOT NULL CHECK (max_media_objects BETWEEN 1 AND 20),
  used_generations      INTEGER NOT NULL DEFAULT 0 CHECK (used_generations >= 0),
  used_spend_microusd   INTEGER NOT NULL DEFAULT 0 CHECK (used_spend_microusd >= 0),
  used_media_bytes      INTEGER NOT NULL DEFAULT 0 CHECK (used_media_bytes >= 0),
  used_media_objects    INTEGER NOT NULL DEFAULT 0 CHECK (used_media_objects >= 0),
  created_by            TEXT NOT NULL REFERENCES users(id),
  created_at            TEXT NOT NULL,
  expires_at            TEXT NOT NULL,
  revoked_at            TEXT
);
CREATE INDEX IF NOT EXISTS ai_generation_grants_token_site ON ai_generation_grants(token_id, site_id, expires_at);
CREATE TABLE IF NOT EXISTS ai_generation_usage (
  window_day       TEXT NOT NULL,
  scope_kind       TEXT NOT NULL CHECK (scope_kind IN ('principal','site','global')),
  scope_id         TEXT NOT NULL,
  generations     INTEGER NOT NULL DEFAULT 0 CHECK (generations >= 0),
  spend_microusd  INTEGER NOT NULL DEFAULT 0 CHECK (spend_microusd >= 0),
  PRIMARY KEY (window_day, scope_kind, scope_id)
);
CREATE TABLE IF NOT EXISTS ai_generation_leases (
  id                    TEXT PRIMARY KEY,
  grant_id              TEXT NOT NULL REFERENCES ai_generation_grants(id),
  token_id              TEXT NOT NULL REFERENCES api_tokens(id),
  principal_id          TEXT NOT NULL REFERENCES users(id),
  site_id               TEXT NOT NULL REFERENCES sites(id),
  spend_microusd        INTEGER NOT NULL CHECK (spend_microusd > 0),
  reserved_media_bytes  INTEGER NOT NULL CHECK (reserved_media_bytes > 0),
  created_at            TEXT NOT NULL,
  expires_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_generation_leases_active ON ai_generation_leases(expires_at, principal_id, site_id);
CREATE TABLE IF NOT EXISTS ai_generation_media (
  media_id       TEXT PRIMARY KEY REFERENCES site_media(id) DEFERRABLE INITIALLY DEFERRED,
  grant_id       TEXT NOT NULL REFERENCES ai_generation_grants(id),
  principal_id   TEXT NOT NULL REFERENCES users(id),
  site_id        TEXT NOT NULL REFERENCES sites(id),
  bytes          INTEGER NOT NULL CHECK (bytes > 0),
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_generation_media_site ON ai_generation_media(site_id, created_at);
CREATE INDEX IF NOT EXISTS ai_generation_media_principal ON ai_generation_media(principal_id, created_at);
-- Visual Document Engine: single source of truth for editable site documents, revisions & undo/redo
CREATE TABLE IF NOT EXISTS site_documents (
  site_id           TEXT PRIMARY KEY REFERENCES sites(id),
  revision          INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  cursor_rev        INTEGER NOT NULL DEFAULT 1 CHECK (cursor_rev >= 1),
  max_rev           INTEGER NOT NULL DEFAULT 1 CHECK (max_rev >= 1),
  template_id       TEXT,
  template_revision TEXT,
  doc_json          TEXT NOT NULL,
  updated_by        TEXT NOT NULL REFERENCES users(id),
  updated_at        TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS site_document_revisions (
  site_id    TEXT NOT NULL REFERENCES sites(id),
  rev        INTEGER NOT NULL CHECK (rev >= 1),
  doc_json   TEXT NOT NULL,
  op_summary TEXT NOT NULL DEFAULT '',
  diff_json  TEXT NOT NULL DEFAULT '{}',
  actor      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (site_id, rev)
);
-- ---- Mi clientela: the merchant's own address book for the libreta del fiado (clientela compose FASE 1).
-- A customer exists inside ONE store; the merchant owns the relationship and the data. This is not a
-- platform account, not a wallet and not credit: balances are derived from that store's orders only.
CREATE TABLE IF NOT EXISTS customer_accounts (
  id           TEXT PRIMARY KEY,
  site_id      TEXT NOT NULL REFERENCES sites(id),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  contact      TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  created_by   TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_accounts_site ON customer_accounts(site_id, created_at);
CREATE TABLE IF NOT EXISTS orders (
  id              TEXT PRIMARY KEY,
  site_id         TEXT NOT NULL REFERENCES sites(id),
  site_version_id TEXT REFERENCES site_versions(id),    -- immutable published version used to price the order
  channel         TEXT NOT NULL CHECK (channel IN ('ONLINE','POS')),
  currency        TEXT NOT NULL DEFAULT 'MXN',
  items           TEXT NOT NULL,                        -- JSON snapshot: sku, name, unit_cents, qty, line_cents, currency, variant?
  subtotal_cents  INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  discount_cents  INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  tax_cents       INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  shipping_cents  INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cents >= 0),
  tip_cents       INTEGER NOT NULL DEFAULT 0 CHECK (tip_cents >= 0), -- Hackatón §10: «¿Para el chesco?» — voluntaria, nunca condiciona el servicio
  delivery        TEXT NOT NULL DEFAULT '{}',           -- JSON snapshot: {mode, address?, zone?, notes?}
  total_cents     INTEGER NOT NULL CHECK (total_cents > 0),
  concept         TEXT NOT NULL,
  note            TEXT NOT NULL DEFAULT '',
  access_hash     TEXT NOT NULL,                        -- sha256 of the buyer's order token; the token is never stored
  status          TEXT NOT NULL CHECK (status IN ('OPEN','PAID','CANCELLED')),
  paid_cents      INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0), -- accumulated verified settlements (abonos)
  created_by      TEXT REFERENCES users(id),            -- the cashier for POS; NULL for anonymous online orders
  customer_id     TEXT REFERENCES customer_accounts(id),-- whose tab this posts to (NULL = anonymous / cash sale)
  due_at          TEXT,                                 -- optional promise date; a word, never money state
  reservation_expires_at TEXT,                          -- ONLINE inventory hold; NULL for merchant-accepted POS orders
  stock_approval_required INTEGER NOT NULL DEFAULT 0 CHECK (stock_approval_required IN (0,1)),
  -- Pedidos por iMessage con «pasa por Studio»: sin cobro hasta que la tienda propone tiempo y el cliente acepta.
  approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0,1)),
  inventory_costs TEXT NOT NULL DEFAULT '[]',            -- immutable unit-cost snapshot, booked only after verified payment
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_reservation_expiry
  ON orders(site_id, reservation_expires_at)
  WHERE channel = 'ONLINE' AND status = 'OPEN' AND paid_cents = 0;
-- ---- Hackatón: negociación de tiempo de preparación (Pide. Acuerda. Paga. Recoge.).
-- Section 6 del brief: la solicitud NO cobra; el comerciante propone minutos, el comprador
-- acepta o rechaza, y sólo tras aceptar existe cobro. Opt-in por tienda (sites.negotiation_required).
CREATE TABLE IF NOT EXISTS order_negotiations (
  order_id     TEXT PRIMARY KEY REFERENCES orders(id),
  status       TEXT NOT NULL CHECK (status IN ('PROPOSED','ACCEPTED','REJECTED','EXPIRED')),
  prep_minutes INTEGER NOT NULL CHECK (prep_minutes BETWEEN 10 AND 240),
  proposed_by  TEXT NOT NULL,               -- merchant user id
  proposed_at  TEXT NOT NULL,
  expires_at   TEXT NOT NULL,               -- buyer answer window (15 min); lazily expired
  answered_at  TEXT
);
CREATE INDEX IF NOT EXISTS order_negotiations_pending
  ON order_negotiations(expires_at)
  WHERE status = 'PROPOSED';
-- Preparación y entrega (post-pago). Phase E del brief: statuses never contradict money states —
-- orders.status stays OPEN/PAID/CANCELLED; this tracks only the physical hand-off of PAID orders.
CREATE TABLE IF NOT EXISTS order_fulfillment (
  order_id   TEXT PRIMARY KEY REFERENCES orders(id),
  status     TEXT NOT NULL CHECK (status IN ('PREPARING','READY','DELIVERED')),
  set_by     TEXT NOT NULL,                 -- merchant user id
  updated_at TEXT NOT NULL
);
-- ---- Hackatón: notificaciones persistentes del comerciante (brief V2 §4 y §8).
-- «¡Te están tocando!» nace con cada solicitud ONLINE y sólo se responde cuando el
-- comerciante RESPONDE EFECTIVAMENTE (propone tiempo) o la solicitud muere (rechazo,
-- cancelación, expiración del pedido, pago confirmado). Abrir/ver NO la resuelve.
-- SALE_CONFIRMED / NOT_CONCLUDED son los eventos sonoros one-shot (alcancía / retro).
CREATE TABLE IF NOT EXISTS site_notifications (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id),
  order_id    TEXT NOT NULL REFERENCES orders(id),
  kind        TEXT NOT NULL CHECK (kind IN ('ORDER_REQUEST','SALE_CONFIRMED','NOT_CONCLUDED')),
  status      TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RESOLVED')),
  title       TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  resolved_at TEXT,
  read_at     TEXT,
  UNIQUE (order_id, kind)
);
CREATE TABLE IF NOT EXISTS order_payments (
  id                 TEXT PRIMARY KEY,
  order_id           TEXT NOT NULL REFERENCES orders(id),
  amount_cents       INTEGER NOT NULL CHECK (amount_cents > 0),
  method             TEXT NOT NULL CHECK (method IN ('QR','PN','LINK')),
  payout_route       TEXT NOT NULL CHECK (payout_route IN ('OWN_ACCOUNT','PLATFORM_5_4')),
  bank_account_id    TEXT,
  num_ref            TEXT NOT NULL,
  pey_qr_id          TEXT UNIQUE,
  pey_transaction_id TEXT UNIQUE,
  pey_link_id        TEXT UNIQUE,
  qr_string          TEXT,
  qr_image           TEXT,
  link_url           TEXT,
  expires_at         TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN','FAILED','EXPIRED','CONFIRMED')),
  failure            TEXT,
  live               INTEGER NOT NULL CHECK (live IN (0,1)),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
-- At most ONE payment intent in flight per order; abonos allow any number of CONFIRMED rows
-- (each settled abono is history, not an open charge).
CREATE UNIQUE INDEX IF NOT EXISTS order_payment_one_open ON order_payments(order_id)
  WHERE status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN');
CREATE INDEX IF NOT EXISTS recent_unsettled_links ON order_payments(created_at, order_id)
  WHERE method = 'LINK' AND status <> 'CONFIRMED';
CREATE TABLE IF NOT EXISTS order_transactions (
  transaction_id   TEXT PRIMARY KEY,
  order_payment_id TEXT NOT NULL REFERENCES order_payments(id),
  role             TEXT NOT NULL CHECK (role IN ('SETTLEMENT','EXTRA')),
  amount_cents     INTEGER NOT NULL,
  payment_method   TEXT NOT NULL,
  date_paid        INTEGER,
  verified_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS order_one_settlement ON order_transactions(order_payment_id) WHERE role = 'SETTLEMENT';
CREATE TABLE IF NOT EXISTS order_anomalies (
  id               TEXT PRIMARY KEY,
  order_payment_id TEXT REFERENCES order_payments(id),
  kind             TEXT NOT NULL,
  detail           TEXT NOT NULL,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_anomalies (
  id                 TEXT PRIMARY KEY,
  payment_request_id TEXT REFERENCES payment_requests(id),
  kind               TEXT NOT NULL,
  detail             TEXT NOT NULL,
  created_at         TEXT NOT NULL
);

-- ---- M1: CatalogEngine (global products vs merchant offers, inventory, CSV imports) & AccountingEngine (operational ledger)
CREATE TABLE IF NOT EXISTS catalog_products (
  id            TEXT PRIMARY KEY,
  gtin          TEXT UNIQUE,                        -- optional GS1 GTIN-8/12/13/14 (preserves leading zeros); NULL for artisanal items
  brand         TEXT NOT NULL DEFAULT '',
  name          TEXT NOT NULL,
  variant       TEXT NOT NULL DEFAULT '',
  content_value REAL,
  content_unit  TEXT NOT NULL DEFAULT '',
  packaging     TEXT NOT NULL DEFAULT '',
  region        TEXT NOT NULL DEFAULT 'MX',
  lang          TEXT NOT NULL DEFAULT 'es',
  category      TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  aliases       TEXT NOT NULL DEFAULT '[]',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS merchant_offers (
  id                TEXT PRIMARY KEY,
  site_id           TEXT NOT NULL REFERENCES sites(id),
  provider_id       TEXT NOT NULL REFERENCES providers(id),
  sku               TEXT NOT NULL,
  global_product_id TEXT REFERENCES catalog_products(id),
  gtin              TEXT,                           -- normalized copy; NOT unique across merchants or offers
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  category          TEXT NOT NULL DEFAULT '',
  price_cents       INTEGER NOT NULL CHECK (price_cents > 0),
  currency          TEXT NOT NULL DEFAULT 'MXN' CHECK (currency = 'MXN'),
  tax_rate_bps      INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
  cost_cents        INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0),
  track_inventory   INTEGER NOT NULL DEFAULT 0 CHECK (track_inventory IN (0,1)),
  stock_qty         INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  stock_unit        TEXT NOT NULL DEFAULT 'pza',
  available         INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0,1)),
  revision          INTEGER NOT NULL DEFAULT 1,
  image_url         TEXT NOT NULL DEFAULT '',
  asset_id          TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (site_id, sku)
);
CREATE INDEX IF NOT EXISTS merchant_offers_provider ON merchant_offers(provider_id, site_id);
CREATE INDEX IF NOT EXISTS merchant_offers_gtin ON merchant_offers(site_id, gtin);
-- Merchant-approved checkout holds are explicit, expiring state. stock_qty represents immediately
-- available units while HELD; only COMMITTED rows become append-only SALE movements.
CREATE TABLE IF NOT EXISTS order_inventory_reservations (
  order_id   TEXT NOT NULL REFERENCES orders(id),
  site_id    TEXT NOT NULL REFERENCES sites(id),
  offer_id   TEXT NOT NULL REFERENCES merchant_offers(id),
  sku        TEXT NOT NULL,
  qty        INTEGER NOT NULL CHECK (qty > 0),
  status     TEXT NOT NULL CHECK (status IN ('HELD','COMMITTED','RELEASED')),
  expires_at TEXT NOT NULL,
  actor      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (order_id, offer_id)
);
CREATE INDEX IF NOT EXISTS order_inventory_reservations_expiry
  ON order_inventory_reservations(site_id, status, expires_at);
CREATE TABLE IF NOT EXISTS inventory_movements (
  id              TEXT PRIMARY KEY,
  site_id         TEXT NOT NULL REFERENCES sites(id),
  offer_id        TEXT NOT NULL REFERENCES merchant_offers(id),
  sku             TEXT NOT NULL,
  delta           INTEGER NOT NULL,
  balance_after   INTEGER NOT NULL CHECK (balance_after >= 0),
  reason          TEXT NOT NULL CHECK (reason IN ('INITIAL','RESTOCK','SALE','REFUND','CANCEL','ADJUSTMENT')),
  ref_type        TEXT NOT NULL,
  ref_id          TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  actor           TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  UNIQUE (site_id, idempotency_key)
);
CREATE TRIGGER IF NOT EXISTS inventory_movements_no_update BEFORE UPDATE ON inventory_movements
  BEGIN SELECT RAISE(ABORT, 'inventory movements are append-only'); END;
CREATE TRIGGER IF NOT EXISTS inventory_movements_no_delete BEFORE DELETE ON inventory_movements
  BEGIN SELECT RAISE(ABORT, 'inventory movements are append-only'); END;
-- Agent-proposed stock adjustments. The parameters are frozen at proposal time and bound by
-- params_hash; only a human decision moves status out of PENDING, exactly once.
CREATE TABLE IF NOT EXISTS inventory_adjustment_proposals (
  id                TEXT PRIMARY KEY,
  site_id           TEXT NOT NULL REFERENCES sites(id),
  offer_id          TEXT NOT NULL REFERENCES merchant_offers(id),
  sku               TEXT NOT NULL,
  delta             INTEGER NOT NULL CHECK (delta <> 0),
  reason            TEXT NOT NULL CHECK (reason IN ('RESTOCK','ADJUSTMENT')),
  note              TEXT NOT NULL DEFAULT '',
  expected_stock    INTEGER NOT NULL CHECK (expected_stock >= 0),
  expected_revision INTEGER NOT NULL CHECK (expected_revision >= 1),
  proposed_stock    INTEGER NOT NULL CHECK (proposed_stock >= 0),
  params_hash       TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED')),
  proposed_by       TEXT NOT NULL REFERENCES users(id),
  proposed_token_id TEXT NOT NULL,
  proposed_kind     TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  expires_at        TEXT NOT NULL,
  decided_by        TEXT REFERENCES users(id),
  decided_at        TEXT,
  movement_id       TEXT REFERENCES inventory_movements(id),
  receipt           TEXT,
  receipt_hash      TEXT
);
CREATE INDEX IF NOT EXISTS inventory_adjustment_proposals_site ON inventory_adjustment_proposals(site_id, status, created_at);
CREATE TRIGGER IF NOT EXISTS inventory_adjustment_proposals_frozen BEFORE UPDATE ON inventory_adjustment_proposals
  WHEN OLD.status <> 'PENDING'
    OR NEW.site_id IS NOT OLD.site_id OR NEW.offer_id IS NOT OLD.offer_id OR NEW.sku IS NOT OLD.sku
    OR NEW.delta IS NOT OLD.delta OR NEW.reason IS NOT OLD.reason OR NEW.note IS NOT OLD.note
    OR NEW.expected_stock IS NOT OLD.expected_stock OR NEW.expected_revision IS NOT OLD.expected_revision
    OR NEW.proposed_stock IS NOT OLD.proposed_stock OR NEW.params_hash IS NOT OLD.params_hash
    OR NEW.proposed_by IS NOT OLD.proposed_by OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  BEGIN SELECT RAISE(ABORT, 'inventory proposals are immutable once decided; parameters never change'); END;
CREATE TRIGGER IF NOT EXISTS inventory_adjustment_proposals_no_delete BEFORE DELETE ON inventory_adjustment_proposals
  BEGIN SELECT RAISE(ABORT, 'inventory proposals are append-only'); END;
CREATE TABLE IF NOT EXISTS catalog_imports (
  id              TEXT PRIMARY KEY,
  site_id         TEXT NOT NULL REFERENCES sites(id),
  idempotency_key TEXT,
  status          TEXT NOT NULL CHECK (status IN ('PREVIEW','COMMITTED')),
  summary         TEXT NOT NULL,
  actor           TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  UNIQUE (site_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id                TEXT PRIMARY KEY,
  site_id           TEXT NOT NULL REFERENCES sites(id),
  provider_id       TEXT NOT NULL REFERENCES providers(id),
  idempotency_key   TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('ORDER_BOOKED','PAYMENT_CONFIRMED','PAYMENT_SIMULATED','COGS','EXPENSE','DISCOUNT','REFUND','INVENTORY_ADJUSTMENT','REVERSAL')),
  currency          TEXT NOT NULL DEFAULT 'MXN' CHECK (currency = 'MXN'),
  amount_cents      INTEGER NOT NULL CHECK (amount_cents > 0),
  simulated         INTEGER NOT NULL DEFAULT 0 CHECK (simulated IN (0,1)),
  ref_type          TEXT NOT NULL,
  ref_id            TEXT NOT NULL,
  reverses_entry_id TEXT REFERENCES ledger_entries(id),
  memo              TEXT NOT NULL DEFAULT '',
  actor             TEXT NOT NULL,
  occurred_at       TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  UNIQUE (site_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS ledger_entries_site ON ledger_entries(site_id, occurred_at);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_one_reversal ON ledger_entries(reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS ledger_lines (
  id           TEXT PRIMARY KEY,
  entry_id     TEXT NOT NULL REFERENCES ledger_entries(id),
  account      TEXT NOT NULL,
  debit_cents  INTEGER NOT NULL DEFAULT 0 CHECK (debit_cents >= 0),
  credit_cents INTEGER NOT NULL DEFAULT 0 CHECK (credit_cents >= 0),
  CHECK ((debit_cents > 0 AND credit_cents = 0) OR (credit_cents > 0 AND debit_cents = 0))
);
CREATE INDEX IF NOT EXISTS ledger_lines_entry ON ledger_lines(entry_id);
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_update BEFORE UPDATE ON ledger_entries
  BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_delete BEFORE DELETE ON ledger_entries
  BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_lines_no_update BEFORE UPDATE ON ledger_lines
  BEGIN SELECT RAISE(ABORT, 'ledger lines are append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_lines_no_delete BEFORE DELETE ON ledger_lines
  BEGIN SELECT RAISE(ABORT, 'ledger lines are append-only'); END;

-- ---- M2: Semantic ImageResolver, RightsGate & AssetRegistry
CREATE TABLE IF NOT EXISTS licensed_assets (
  id                     TEXT PRIMARY KEY,
  site_id                TEXT NOT NULL REFERENCES sites(id),
  provider_id            TEXT NOT NULL REFERENCES providers(id),
  sha256                 TEXT NOT NULL,
  source_kind            TEXT NOT NULL CHECK (source_kind IN ('MERCHANT_UPLOAD','MANUFACTURER_FEED','OPEN_FOOD_FACTS','OPENVERSE','WIKIMEDIA','STOCK_LICENSED')),
  source_url             TEXT NOT NULL DEFAULT '',
  license_code           TEXT NOT NULL,
  license_url            TEXT NOT NULL DEFAULT '',
  author                 TEXT NOT NULL DEFAULT '',
  attribution_text       TEXT NOT NULL DEFAULT '',
  commercial_use         INTEGER NOT NULL CHECK (commercial_use IN (0,1)),
  modifications_allowed  INTEGER NOT NULL CHECK (modifications_allowed IN (0,1)),
  cache_allowed          INTEGER NOT NULL CHECK (cache_allowed IN (0,1)),
  third_party_brand_risk INTEGER NOT NULL DEFAULT 0 CHECK (third_party_brand_risk IN (0,1)),
  rights_decision        TEXT NOT NULL CHECK (rights_decision IN ('ALLOWED','REVIEW','BLOCKED')),
  rights_reasons         TEXT NOT NULL DEFAULT '[]',
  match_kind             TEXT NOT NULL CHECK (match_kind IN ('EXACT_PRODUCT','ILLUSTRATIVE','HERO_AMBIENT')),
  gtin                   TEXT,
  alt_text               TEXT NOT NULL DEFAULT '',
  mime                   TEXT NOT NULL DEFAULT '',
  width                  INTEGER,
  height                 INTEGER,
  bytes                  INTEGER,
  evidence_json          TEXT NOT NULL DEFAULT '{}',
  expires_at             TEXT,
  revoked_at             TEXT,
  revocation_reason      TEXT,
  approved_by            TEXT REFERENCES users(id),
  approved_at            TEXT,
  verified_at            TEXT NOT NULL,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS licensed_assets_site ON licensed_assets(site_id, rights_decision);
CREATE INDEX IF NOT EXISTS licensed_assets_sha ON licensed_assets(site_id, sha256);
CREATE TABLE IF NOT EXISTS offer_assets (
  site_id     TEXT NOT NULL REFERENCES sites(id),
  sku         TEXT NOT NULL,
  asset_id    TEXT NOT NULL REFERENCES licensed_assets(id),
  assigned_by TEXT NOT NULL REFERENCES users(id),
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (site_id, sku)
);

-- Cola interna de giros sin clasificación automática clara (decisión de despi):
-- el giro declarado es la palabra del negocio; la categoría/subcategoría sólo existe
-- cuando el equipo la asigna o aprueba. Agrupadas por giro_norm (una revisión por giro).
CREATE TABLE IF NOT EXISTS giro_requests (
  id             TEXT PRIMARY KEY,
  site_id        TEXT NOT NULL REFERENCES sites(id),
  giro           TEXT NOT NULL,
  giro_norm      TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE','RESUELTA')),
  category_id    TEXT,
  subcategory_id TEXT,
  new_label      TEXT,
  decided_by     TEXT REFERENCES users(id),
  created_at     TEXT NOT NULL,
  decided_at     TEXT
);
CREATE INDEX IF NOT EXISTS giro_requests_norm ON giro_requests(giro_norm, status);
CREATE INDEX IF NOT EXISTS giro_requests_site ON giro_requests(site_id, created_at);

-- ---- Pedidos por iMessage (Linq). docs/LINQ_POR_TIENDA.md.
-- Ajustes por tienda: opt-in. can_order = el agente puede armar pedidos (si no, sólo dudas).
-- studio_approval = todo pedido por iMessage espera a que la tienda lo acepte en Studio antes
-- de que exista un cobro. zone_cp = CP de la tienda para la búsqueda «¿qué tienda cerca tiene X?».
CREATE TABLE IF NOT EXISTS site_linq_settings (
  site_id         TEXT PRIMARY KEY REFERENCES sites(id),
  enabled         INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  welcome         TEXT NOT NULL DEFAULT '' CHECK (length(welcome) <= 280),
  can_order       INTEGER NOT NULL DEFAULT 1 CHECK (can_order IN (0,1)),
  studio_approval INTEGER NOT NULL DEFAULT 1 CHECK (studio_approval IN (0,1)),
  daily_cap       INTEGER NOT NULL DEFAULT 200 CHECK (daily_cap BETWEEN 10 AND 2000),
  zone_cp         TEXT CHECK (zone_cp IS NULL OR (length(zone_cp) = 5 AND zone_cp NOT GLOB '*[^0-9]*')),
  updated_by      TEXT NOT NULL REFERENCES users(id),
  updated_at      TEXT NOT NULL
);
-- Linq propio de la tienda (Fase 4). Llave y secreto sellados (AES-256-GCM, llave maestra del
-- servidor en archivo, AAD ligado a site_id). Nunca se devuelven: sólo key_hint (últimos 4).
CREATE TABLE IF NOT EXISTS site_linq_connections (
  site_id               TEXT PRIMARY KEY REFERENCES sites(id),
  sealed_api_key        BLOB NOT NULL,
  sealed_webhook_secret BLOB NOT NULL,
  key_hint              TEXT NOT NULL,
  linq_number           TEXT NOT NULL DEFAULT '',
  subscription_id       TEXT NOT NULL DEFAULT '',
  status                TEXT NOT NULL CHECK (status IN ('ACTIVE','DISABLED')),
  created_by            TEXT NOT NULL REFERENCES users(id),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
-- Una conversación = un remitente en un número (scope PLATFORM o SITE:<id>). El handle del
-- cliente nunca se guarda en claro: sender_hash = HMAC(llave derivada, scope + handle).
-- chat_id es el id del chat 1 a 1 en Linq (para contestar), no un teléfono.
CREATE TABLE IF NOT EXISTS linq_conversations (
  id              TEXT PRIMARY KEY,
  scope           TEXT NOT NULL,
  sender_hash     TEXT NOT NULL,
  chat_id         TEXT NOT NULL,
  site_id         TEXT REFERENCES sites(id),
  state           TEXT NOT NULL DEFAULT '{}',
  blocked         INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0,1)),
  needs_human_at  TEXT,
  greeted_at      TEXT,
  last_inbound_at TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (scope, sender_hash)
);
CREATE INDEX IF NOT EXISTS linq_conversations_site ON linq_conversations(site_id, needs_human_at);
-- Pedido armado por iMessage. El token del comprador va sellado (AAD = site + pedido) para que
-- el agente pueda consultar, aceptar el tiempo y pedir el link de pago a nombre del comprador.
-- notified = último estado del pedido que ya se le contó al cliente.
CREATE TABLE IF NOT EXISTS linq_order_links (
  order_id        TEXT PRIMARY KEY REFERENCES orders(id),
  conversation_id TEXT NOT NULL REFERENCES linq_conversations(id),
  site_id         TEXT NOT NULL REFERENCES sites(id),
  sealed_token    BLOB NOT NULL,
  notified        TEXT NOT NULL DEFAULT '',
  done            INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS linq_order_links_open ON linq_order_links(done, updated_at);
CREATE INDEX IF NOT EXISTS linq_order_links_conv ON linq_order_links(conversation_id, created_at);
-- Salida: el agente sólo contesta a quien le escribió. Cada mensaje pasa por aquí (tope diario
-- por tienda, reintentos acotados). En modo de prueba se registra y no sale a Linq.
CREATE TABLE IF NOT EXISTS linq_outbox (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES linq_conversations(id),
  site_id         TEXT REFERENCES sites(id),
  body            BLOB NOT NULL CHECK (length(body) BETWEEN 30 AND 8192),
  status          TEXT NOT NULL CHECK (status IN ('QUEUED','SENT','FAILED','SKIPPED')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  detail          TEXT NOT NULL DEFAULT '',
  mock            INTEGER NOT NULL DEFAULT 0 CHECK (mock IN (0,1)),
  created_at      TEXT NOT NULL,
  sent_at         TEXT
);
CREATE INDEX IF NOT EXISTS linq_outbox_queue ON linq_outbox(status, created_at);
CREATE INDEX IF NOT EXISTS linq_outbox_site ON linq_outbox(site_id, status, sent_at);
`;

export type DB = Database;

export function openDb(path = ":memory:"): DB {
  const db = new Database(path, { create: true, strict: true });
  // busy_timeout FIRST: two processes opening one file at once (F10/F12 topology) made the journal_mode pragma fail
  // with SQLITE_BUSY_RECOVERY because no busy handler was installed yet (1/30 local, seen in CI).
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  migrate(db);
  db.exec(SCHEMA);
  migrateTenantIdempotency(db);
  migrateCodiaProfilesAgy(db);
  migrateAfterSchema(db);
  return db;
}

/** Additive migrations for databases created by an earlier phase. Never drops or rewrites data. */
function migrate(db: DB) {
  const cols = db.query("SELECT name FROM pragma_table_info('api_tokens')").all() as Array<{ name: string }>;
  if (!cols.length) return; // fresh database: SCHEMA creates everything
  const has = new Set(cols.map((c) => c.name));
  if (!has.has("kind")) {
    db.exec("ALTER TABLE api_tokens ADD COLUMN kind TEXT NOT NULL DEFAULT 'human' CHECK (kind IN ('human','agent','delegate'))");
    db.exec("UPDATE api_tokens SET kind = 'agent' WHERE provider_id IS NOT NULL");
  }
  const grantCols = (db.query("SELECT name FROM pragma_table_info('execution_grants')").all() as Array<{ name: string }>).map((c) => c.name);
  // Grants from before the terms_hash binding get '' and therefore never match: fail closed.
  if (grantCols.length && !grantCols.includes("terms_hash")) db.exec("ALTER TABLE execution_grants ADD COLUMN terms_hash TEXT NOT NULL DEFAULT ''");
  const payoutCols = (db.query("SELECT name FROM pragma_table_info('payout_accounts')").all() as Array<{ name: string }>).map((c) => c.name);
  if (payoutCols.length && !payoutCols.includes("ownership_proof")) {
    db.exec("ALTER TABLE payout_accounts ADD COLUMN ownership_proof TEXT");
    // ACTIVE was previously mistaken for ownership. Legacy flags have no KYC-bound proof.
    db.exec("UPDATE payout_accounts SET owner_verified = 0");
  }
  // F10: owner process of RUNNING work. Legacy rows stay NULL and are treated as orphaned, exactly as before.
  for (const t of ["worker_runs", "agent_sessions"]) {
    const tc = (db.query(`SELECT name FROM pragma_table_info('${t}')`).all() as Array<{ name: string }>).map((c) => c.name);
    if (tc.length && !tc.includes("owner_instance")) db.exec(`ALTER TABLE ${t} ADD COLUMN owner_instance TEXT`);
  }
  const instCols = (db.query("SELECT name FROM pragma_table_info('server_instances')").all() as Array<{ name: string }>).map((c) => c.name);
  if (instCols.length && !instCols.includes("suspect_since")) db.exec("ALTER TABLE server_instances ADD COLUMN suspect_since INTEGER");
  const siteCols = (db.query("SELECT name FROM pragma_table_info('sites')").all() as Array<{ name: string }>).map((c) => c.name);
  if (siteCols.length && !siteCols.includes("published_version_id")) db.exec("ALTER TABLE sites ADD COLUMN published_version_id TEXT REFERENCES site_versions(id)");
  if (siteCols.length && !siteCols.includes("negotiation_required")) db.exec("ALTER TABLE sites ADD COLUMN negotiation_required INTEGER NOT NULL DEFAULT 0 CHECK (negotiation_required IN (0,1))");
  if (siteCols.length && !siteCols.includes("vecinito_enabled")) db.exec("ALTER TABLE sites ADD COLUMN vecinito_enabled INTEGER NOT NULL DEFAULT 0 CHECK (vecinito_enabled IN (0,1))");
  if (siteCols.length && !siteCols.includes("vecinito_radius_m")) db.exec("ALTER TABLE sites ADD COLUMN vecinito_radius_m INTEGER CHECK (vecinito_radius_m IS NULL OR (vecinito_radius_m >= 100 AND vecinito_radius_m <= 10000))");
  if (siteCols.length && !siteCols.includes("vecinito_capacity")) db.exec("ALTER TABLE sites ADD COLUMN vecinito_capacity INTEGER CHECK (vecinito_capacity IS NULL OR (vecinito_capacity >= 1 AND vecinito_capacity <= 100))");
  if (siteCols.length && !siteCols.includes("vecinito_prep_minutes")) db.exec("ALTER TABLE sites ADD COLUMN vecinito_prep_minutes INTEGER CHECK (vecinito_prep_minutes IS NULL OR (vecinito_prep_minutes >= 10 AND vecinito_prep_minutes <= 240))");
  if (siteCols.length && !siteCols.includes("vecinito_hours")) db.exec("ALTER TABLE sites ADD COLUMN vecinito_hours TEXT");
  const productCols = (db.query("SELECT name FROM pragma_table_info('site_products')").all() as Array<{ name: string }>).map((c) => c.name);
  if (productCols.length && !productCols.includes("stock_qty")) db.exec("ALTER TABLE site_products ADD COLUMN stock_qty INTEGER CHECK (stock_qty IS NULL OR stock_qty >= 0)");
  const orderCols = (db.query("SELECT name FROM pragma_table_info('orders')").all() as Array<{ name: string }>).map((c) => c.name);
  if (orderCols.length) {
    if (!orderCols.includes("site_version_id")) db.exec("ALTER TABLE orders ADD COLUMN site_version_id TEXT REFERENCES site_versions(id)");
    if (!orderCols.includes("currency")) db.exec("ALTER TABLE orders ADD COLUMN currency TEXT NOT NULL DEFAULT 'MXN'");
    if (!orderCols.includes("subtotal_cents")) {
      db.exec("ALTER TABLE orders ADD COLUMN subtotal_cents INTEGER NOT NULL DEFAULT 0");
      db.exec("UPDATE orders SET subtotal_cents = total_cents WHERE subtotal_cents = 0");
    }
    if (!orderCols.includes("discount_cents")) db.exec("ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0");
    if (!orderCols.includes("tax_cents")) db.exec("ALTER TABLE orders ADD COLUMN tax_cents INTEGER NOT NULL DEFAULT 0");
    if (!orderCols.includes("shipping_cents")) db.exec("ALTER TABLE orders ADD COLUMN shipping_cents INTEGER NOT NULL DEFAULT 0");
    if (!orderCols.includes("tip_cents")) db.exec("ALTER TABLE orders ADD COLUMN tip_cents INTEGER NOT NULL DEFAULT 0");
    if (!orderCols.includes("delivery")) db.exec("ALTER TABLE orders ADD COLUMN delivery TEXT NOT NULL DEFAULT '{}'");
    // Mi clientela (compose FASE 1): tab orders carry the customer and the promise date. No FK clause here:
    // on pre-clientela databases customer_accounts does not exist yet when migrate() runs; ownership is
    // enforced in src/commerce/clientela.ts on every read and write.
    if (!orderCols.includes("customer_id")) db.exec("ALTER TABLE orders ADD COLUMN customer_id TEXT");
    if (!orderCols.includes("due_at")) db.exec("ALTER TABLE orders ADD COLUMN due_at TEXT");
    if (!orderCols.includes("paid_cents")) db.exec("ALTER TABLE orders ADD COLUMN paid_cents INTEGER NOT NULL DEFAULT 0");
    if (!orderCols.includes("reservation_expires_at")) {
      db.exec("ALTER TABLE orders ADD COLUMN reservation_expires_at TEXT");
      // Legacy anonymous OPEN orders already consumed stock as SALE. Give each unpaid order a
      // bounded lifetime, preserving a longer in-flight payment deadline when one exists.
      db.exec(`UPDATE orders SET reservation_expires_at = COALESCE(
        (SELECT MAX(p.expires_at) FROM order_payments p
         WHERE p.order_id = orders.id AND p.status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN')),
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+15 minutes'))
        WHERE channel = 'ONLINE' AND status = 'OPEN' AND paid_cents = 0`);
    }
    if (!orderCols.includes("stock_approval_required")) db.exec("ALTER TABLE orders ADD COLUMN stock_approval_required INTEGER NOT NULL DEFAULT 0 CHECK (stock_approval_required IN (0,1))");
    if (!orderCols.includes("inventory_costs")) db.exec("ALTER TABLE orders ADD COLUMN inventory_costs TEXT NOT NULL DEFAULT '[]'");
    if (!orderCols.includes("approval_required")) db.exec("ALTER TABLE orders ADD COLUMN approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0,1))");
    // Abonos (P0, FASE 2): the one-open index used to include CONFIRMED, which allowed at most one
    // settled payment per order. A tab paid in parts needs any number of CONFIRMED rows, so the old
    // index must go; SCHEMA recreates it below with CONFIRMED excluded from the open set.
    // Only the old definition is dropped. Dropping it on every open took the write lock at each start-up and left a
    // window, until SCHEMA recreated it, in which a sibling process could insert two open payments for one order.
    const idx = db.query("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'order_payment_one_open'").get() as { sql: string } | null;
    if (idx && /CONFIRMED/.test(idx.sql)) db.exec("DROP INDEX order_payment_one_open");
  }
  const prodCols = (db.query("SELECT name FROM pragma_table_info('site_products')").all() as Array<{ name: string }>).map((c) => c.name);
  if (prodCols.length) {
    if (!prodCols.includes("variants")) db.exec("ALTER TABLE site_products ADD COLUMN variants TEXT NOT NULL DEFAULT '[]'");
    if (!prodCols.includes("shippable")) db.exec("ALTER TABLE site_products ADD COLUMN shippable INTEGER NOT NULL DEFAULT 1");
    if (!prodCols.includes("kind")) db.exec("ALTER TABLE site_products ADD COLUMN kind TEXT NOT NULL DEFAULT 'PRODUCT' CHECK (kind IN ('PRODUCT','SERVICE'))");
    if (!prodCols.includes("condition")) db.exec("ALTER TABLE site_products ADD COLUMN condition TEXT CHECK (condition IS NULL OR condition IN ('NEW','USED'))");
    // Optional per-ficha video: NULL = no video. The bytes live in site_product_videos (same-site referent).
    if (!prodCols.includes("video_url")) db.exec("ALTER TABLE site_products ADD COLUMN video_url TEXT");
    // «Mi negocio» por producto: galería (máx. 10, portada en [0] = image_url), subcategoría (máx. 40)
    // y preferencias informativas de entrega (["HOME","MEET"]). Aditivo e idempotente; las filas viejas
    // quedan con '[]'/''/'[]' y las respuestas no cambian hasta que el comerciante las use.
    if (!prodCols.includes("image_urls")) db.exec("ALTER TABLE site_products ADD COLUMN image_urls TEXT NOT NULL DEFAULT '[]'");
    if (!prodCols.includes("subcategory")) db.exec("ALTER TABLE site_products ADD COLUMN subcategory TEXT NOT NULL DEFAULT ''");
    if (!prodCols.includes("delivery_options")) db.exec("ALTER TABLE site_products ADD COLUMN delivery_options TEXT NOT NULL DEFAULT '[]'");
  }
  const mediaCols = (db.query("SELECT name FROM pragma_table_info('site_media')").all() as Array<{ name: string }>).map((c) => c.name);
  if (mediaCols.length && !mediaCols.includes("role")) {
    db.exec("ALTER TABLE site_media ADD COLUMN role TEXT NOT NULL DEFAULT 'product'");
  }
  // Busco (sección nueva): additive, idempotent columns on tasks. Legacy rows keep NULL/[] and
  // behave exactly as before; nothing is rewritten or dropped.
  const taskCols = (db.query("SELECT name FROM pragma_table_info('tasks')").all() as Array<{ name: string }>).map((c) => c.name);
  if (taskCols.length) {
    if (!taskCols.includes("photo_data_url")) db.exec("ALTER TABLE tasks ADD COLUMN photo_data_url TEXT");
    if (!taskCols.includes("condition")) db.exec("ALTER TABLE tasks ADD COLUMN condition TEXT CHECK (condition IS NULL OR condition IN ('NEW','LIKE_NEW','USED','ANY'))");
    if (!taskCols.includes("delivery_options")) db.exec("ALTER TABLE tasks ADD COLUMN delivery_options TEXT NOT NULL DEFAULT '[]'");
  }
  if (!has.has("expires_at")) {
    db.exec("ALTER TABLE api_tokens ADD COLUMN expires_at TEXT");
    // Tokens issued before expiry existed get the default lifetime from now, not "forever".
    db.query("UPDATE api_tokens SET expires_at = ? WHERE expires_at IS NULL").run(new Date(Date.now() + 30 * 86400_000).toISOString());
  }
}

type TenantIdempotencyTable = "inventory_movements" | "catalog_imports" | "ledger_entries";

function hasTenantIdempotencyConstraint(db: DB, table: TenantIdempotencyTable): boolean {
  const indexes = db.query("SELECT name FROM pragma_index_list(?) WHERE \"unique\" = 1").all(table) as Array<{ name: string }>;
  return indexes.some(({ name }) => {
    const columns = db.query("SELECT name FROM pragma_index_info(?) ORDER BY seqno").all(name) as Array<{ name: string }>;
    return columns.length === 2 && columns[0]?.name === "site_id" && columns[1]?.name === "idempotency_key";
  });
}

/** Replace legacy global idempotency constraints while preserving rows, foreign keys and append-only triggers. */
function migrateTenantIdempotency(db: DB) {
  const inventory = !hasTenantIdempotencyConstraint(db, "inventory_movements");
  const imports = !hasTenantIdempotencyConstraint(db, "catalog_imports");
  const ledger = !hasTenantIdempotencyConstraint(db, "ledger_entries");
  if (!inventory && !imports && !ledger) return;

  // SQLite cannot drop an inline UNIQUE constraint, so legacy tables must be rebuilt atomically.
  // Foreign-key enforcement is restored even when a copy or integrity check fails.
  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    db.transaction(() => {
      if (inventory) {
        db.exec(`
          CREATE TABLE inventory_movements_tenant_keys (
            id              TEXT PRIMARY KEY,
            site_id         TEXT NOT NULL REFERENCES sites(id),
            offer_id        TEXT NOT NULL REFERENCES merchant_offers(id),
            sku             TEXT NOT NULL,
            delta           INTEGER NOT NULL,
            balance_after   INTEGER NOT NULL CHECK (balance_after >= 0),
            reason          TEXT NOT NULL CHECK (reason IN ('INITIAL','RESTOCK','SALE','REFUND','CANCEL','ADJUSTMENT')),
            ref_type        TEXT NOT NULL,
            ref_id          TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            actor           TEXT NOT NULL,
            created_at      TEXT NOT NULL,
            UNIQUE (site_id, idempotency_key)
          );
          INSERT INTO inventory_movements_tenant_keys
            (id, site_id, offer_id, sku, delta, balance_after, reason, ref_type, ref_id, idempotency_key, actor, created_at)
            SELECT id, site_id, offer_id, sku, delta, balance_after, reason, ref_type, ref_id, idempotency_key, actor, created_at
            FROM inventory_movements;
          DROP TABLE inventory_movements;
          ALTER TABLE inventory_movements_tenant_keys RENAME TO inventory_movements;
          CREATE TRIGGER inventory_movements_no_update BEFORE UPDATE ON inventory_movements
            BEGIN SELECT RAISE(ABORT, 'inventory movements are append-only'); END;
          CREATE TRIGGER inventory_movements_no_delete BEFORE DELETE ON inventory_movements
            BEGIN SELECT RAISE(ABORT, 'inventory movements are append-only'); END;
        `);
      }

      if (imports) {
        db.exec(`
          CREATE TABLE catalog_imports_tenant_keys (
            id              TEXT PRIMARY KEY,
            site_id         TEXT NOT NULL REFERENCES sites(id),
            idempotency_key TEXT,
            status          TEXT NOT NULL CHECK (status IN ('PREVIEW','COMMITTED')),
            summary         TEXT NOT NULL,
            actor           TEXT NOT NULL,
            created_at      TEXT NOT NULL,
            UNIQUE (site_id, idempotency_key)
          );
          INSERT INTO catalog_imports_tenant_keys
            (id, site_id, idempotency_key, status, summary, actor, created_at)
            SELECT id, site_id, idempotency_key, status, summary, actor, created_at
            FROM catalog_imports;
          DROP TABLE catalog_imports;
          ALTER TABLE catalog_imports_tenant_keys RENAME TO catalog_imports;
        `);
      }

      if (ledger) {
        db.exec(`
          CREATE TABLE ledger_entries_tenant_keys (
            id                TEXT PRIMARY KEY,
            site_id           TEXT NOT NULL REFERENCES sites(id),
            provider_id       TEXT NOT NULL REFERENCES providers(id),
            idempotency_key   TEXT NOT NULL,
            kind              TEXT NOT NULL CHECK (kind IN ('ORDER_BOOKED','PAYMENT_CONFIRMED','PAYMENT_SIMULATED','COGS','EXPENSE','DISCOUNT','REFUND','INVENTORY_ADJUSTMENT','REVERSAL')),
            currency          TEXT NOT NULL DEFAULT 'MXN' CHECK (currency = 'MXN'),
            amount_cents      INTEGER NOT NULL CHECK (amount_cents > 0),
            simulated         INTEGER NOT NULL DEFAULT 0 CHECK (simulated IN (0,1)),
            ref_type          TEXT NOT NULL,
            ref_id            TEXT NOT NULL,
            reverses_entry_id TEXT REFERENCES ledger_entries_tenant_keys(id),
            memo              TEXT NOT NULL DEFAULT '',
            actor             TEXT NOT NULL,
            occurred_at       TEXT NOT NULL,
            created_at        TEXT NOT NULL,
            UNIQUE (site_id, idempotency_key)
          );
          INSERT INTO ledger_entries_tenant_keys
            (id, site_id, provider_id, idempotency_key, kind, currency, amount_cents, simulated, ref_type, ref_id, reverses_entry_id, memo, actor, occurred_at, created_at)
            SELECT id, site_id, provider_id, idempotency_key, kind, currency, amount_cents, simulated, ref_type, ref_id, reverses_entry_id, memo, actor, occurred_at, created_at
            FROM ledger_entries;
          DROP TABLE ledger_entries;
          ALTER TABLE ledger_entries_tenant_keys RENAME TO ledger_entries;
          CREATE INDEX ledger_entries_site ON ledger_entries(site_id, occurred_at);
          CREATE UNIQUE INDEX ledger_entries_one_reversal ON ledger_entries(reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
          CREATE TRIGGER ledger_entries_no_update BEFORE UPDATE ON ledger_entries
            BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
          CREATE TRIGGER ledger_entries_no_delete BEFORE DELETE ON ledger_entries
            BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
        `);
      }

      const violations = [
        ...(inventory ? db.query("PRAGMA foreign_key_check(inventory_movements);").all() : []),
        ...(imports ? db.query("PRAGMA foreign_key_check(catalog_imports);").all() : []),
        ...(ledger ? db.query("PRAGMA foreign_key_check(ledger_entries);").all() : []),
        ...(ledger ? db.query("PRAGMA foreign_key_check(ledger_lines);").all() : []),
      ];
      if (violations.length) throw new Error("tenant idempotency migration failed foreign-key validation");
    }).immediate();
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

/** Allow personal Antigravity (agy) profiles on existing Studio databases without losing linked rows. */
function migrateCodiaProfilesAgy(db: DB) {
  const row = db
    .query("SELECT sql FROM sqlite_master WHERE type='table' AND name='codia_profiles'")
    .get() as { sql: string } | null;
  if (!row || row.sql.includes("'agy'")) return;
  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE codia_profiles_new (
          token_id TEXT NOT NULL REFERENCES api_tokens(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          provider TEXT NOT NULL CHECK(provider IN ('codex','claude','grok','agy')),
          profile TEXT NOT NULL UNIQUE,
          expires INTEGER NOT NULL,
          active INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(token_id,provider)
        );
        INSERT INTO codia_profiles_new (token_id,user_id,provider,profile,expires,active)
          SELECT token_id,user_id,provider,profile,expires,active FROM codia_profiles;
        DROP TABLE codia_profiles;
        ALTER TABLE codia_profiles_new RENAME TO codia_profiles;
      `);
      const violations = db.query("PRAGMA foreign_key_check(codia_profiles);").all();
      if (violations.length) throw new Error("codia_profiles agy migration failed foreign-key validation");
    }).immediate();
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

/** Sites published before versions existed: their site_files become version 1 (copied, not moved). */
function migrateAfterSchema(db: DB) {
  const legacy = db
    .query("SELECT id, spec, build_sha256, built_at, created_by FROM sites WHERE published_version_id IS NULL AND status != 'DRAFT' AND EXISTS (SELECT 1 FROM site_files f WHERE f.site_id = sites.id)")
    .all() as Array<{ id: string; spec: string; build_sha256: string | null; built_at: string | null; created_by: string }>;
  for (const s of legacy) {
    db.transaction(() => {
      const vid = "ver_" + crypto.randomUUID().replaceAll("-", "").slice(0, 26);
      const at = s.built_at ?? new Date().toISOString();
      db.query("INSERT INTO site_versions (id, site_id, n, spec, products, build_sha256, build_ms, created_by, created_at) VALUES (?,?,1,?,'\"unknown: migrated\"',?,0,?,?)").run(vid, s.id, s.spec, s.build_sha256 ?? "", s.created_by, at);
      db.query("INSERT INTO site_version_files (version_id, path, mime, content, sha256) SELECT ?, path, mime, content, sha256 FROM site_files WHERE site_id = ?").run(vid, s.id);
      db.query("INSERT INTO site_deploys (id, site_id, version_id, action, provider, mock, external_id, url, actor, created_at) VALUES (?,?,?,'MIGRATED','local',0,?,'',?,?)").run("dep_" + crypto.randomUUID().replaceAll("-", "").slice(0, 26), s.id, vid, vid, "system:migration", at);
      db.query("UPDATE sites SET published_version_id = ? WHERE id = ?").run(vid, s.id);
    }).immediate();
  }
}
