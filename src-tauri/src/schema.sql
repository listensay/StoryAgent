CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  schema_version INTEGER NOT NULL DEFAULT 2,
  proxy_mode TEXT NOT NULL DEFAULT 'system',
  proxy_url TEXT NOT NULL DEFAULT '',
  ai_provider_id TEXT NOT NULL DEFAULT '',
  ai_model TEXT NOT NULL DEFAULT '',
  ai_effort TEXT NOT NULL DEFAULT 'default',
  image_provider_id TEXT NOT NULL DEFAULT '',
  image_model TEXT NOT NULL DEFAULT '',
  cover_size TEXT NOT NULL DEFAULT '1024x1536',
  cover_quality TEXT NOT NULL DEFAULT 'auto',
  editor_font_size INTEGER NOT NULL DEFAULT 18,
  editor_background_color TEXT NOT NULL DEFAULT '#E8F1E6',
  editor_directory_width INTEGER NOT NULL DEFAULT 220,
  editor_tools_width INTEGER NOT NULL DEFAULT 420,
  article_rules_revision INTEGER NOT NULL DEFAULT 0,
  active_project_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS book_search_history (
  sort_order INTEGER PRIMARY KEY,
  query TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL,
  base_url TEXT NOT NULL,
  cli_preset TEXT,
  cli_command TEXT,
  cli_args TEXT,
  has_key INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  concurrency INTEGER,
  max_retries INTEGER NOT NULL DEFAULT 10,
  adv_temperature REAL NOT NULL DEFAULT 0.8,
  adv_sampling INTEGER NOT NULL DEFAULT 0,
  adv_max_tokens INTEGER NOT NULL DEFAULT 8192,
  adv_context_chars INTEGER NOT NULL DEFAULT 64000,
  adv_extra TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS provider_models (
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  model TEXT NOT NULL,
  PRIMARY KEY (provider_id, sort_order)
);

CREATE TABLE IF NOT EXISTS image_providers (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  has_key INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS image_provider_models (
  provider_id TEXT NOT NULL REFERENCES image_providers(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  model TEXT NOT NULL,
  PRIMARY KEY (provider_id, sort_order)
);

CREATE TABLE IF NOT EXISTS article_rules (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  name TEXT NOT NULL,
  site_url TEXT NOT NULL,
  encoding TEXT NOT NULL,
  catalog_title_selector TEXT NOT NULL,
  chapter_link_selector TEXT NOT NULL,
  chapter_title_selector TEXT NOT NULL,
  content_selector TEXT NOT NULL,
  exclude_selector TEXT NOT NULL,
  catalog_link_selector TEXT NOT NULL DEFAULT '',
  has_search INTEGER NOT NULL DEFAULT 0,
  search_url TEXT,
  search_method TEXT,
  search_body TEXT,
  search_encoding TEXT,
  search_result_selector TEXT,
  search_title_selector TEXT,
  search_link_selector TEXT,
  search_author_selector TEXT,
  search_intro_selector TEXT,
  search_next_selector TEXT,
  search_empty_selector TEXT
);

CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  resource_mode TEXT,
  origin_reference_id TEXT,
  extraction_job_id TEXT,
  source TEXT NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  builtin INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS skill_tasks (
  skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  task TEXT NOT NULL,
  PRIMARY KEY (skill_id, sort_order)
);

CREATE TABLE IF NOT EXISTS skill_files (
  skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (skill_id, sort_order)
);

CREATE TABLE IF NOT EXISTS skill_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  version TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  meta_name TEXT,
  meta_description TEXT,
  meta_resource_mode TEXT
);

CREATE TABLE IF NOT EXISTS skill_revision_tasks (
  revision_id INTEGER NOT NULL REFERENCES skill_revisions(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  task TEXT NOT NULL,
  PRIMARY KEY (revision_id, sort_order)
);

CREATE TABLE IF NOT EXISTS skill_revision_files (
  revision_id INTEGER NOT NULL REFERENCES skill_revisions(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (revision_id, sort_order)
);

CREATE TABLE IF NOT EXISTS styles (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS book_references (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  book_url TEXT
);

CREATE TABLE IF NOT EXISTS reference_rankings (
  reference_id TEXT PRIMARY KEY REFERENCES book_references(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  board TEXT NOT NULL,
  channel TEXT NOT NULL,
  category TEXT NOT NULL,
  source_url TEXT NOT NULL,
  collected_at TEXT NOT NULL,
  skipped INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reference_ranking_books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_id TEXT NOT NULL REFERENCES reference_rankings(reference_id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  book_id TEXT NOT NULL,
  rank INTEGER NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  genre TEXT NOT NULL,
  intro TEXT NOT NULL,
  words TEXT NOT NULL,
  status TEXT NOT NULL,
  url TEXT NOT NULL,
  cover_url TEXT
);

CREATE TABLE IF NOT EXISTS reference_ranking_metrics (
  ranking_book_id INTEGER NOT NULL REFERENCES reference_ranking_books(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  label TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (ranking_book_id, sort_order)
);

CREATE TABLE IF NOT EXISTS reference_collections (
  reference_id TEXT PRIMARY KEY REFERENCES book_references(id) ON DELETE CASCADE,
  catalog_book_url TEXT NOT NULL,
  catalog_title TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reference_collection_catalog_chapters (
  reference_id TEXT NOT NULL REFERENCES reference_collections(reference_id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  readable INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (reference_id, sort_order)
);

CREATE TABLE IF NOT EXISTS reference_collection_cached_chapters (
  reference_id TEXT NOT NULL REFERENCES reference_collections(reference_id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  start_pos INTEGER NOT NULL,
  end_pos INTEGER NOT NULL,
  PRIMARY KEY (reference_id, sort_order)
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_index INTEGER,
  deleted_at TEXT,
  writing_chapter_id TEXT,
  title TEXT NOT NULL,
  form TEXT NOT NULL,
  genre TEXT NOT NULL,
  theme TEXT NOT NULL,
  audience TEXT NOT NULL,
  target_words INTEGER NOT NULL DEFAULT 0,
  synopsis TEXT NOT NULL,
  outline TEXT NOT NULL,
  cover TEXT NOT NULL DEFAULT '',
  cover_draft_selected_id TEXT,
  style_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_references (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  reference_id TEXT NOT NULL,
  PRIMARY KEY (project_id, sort_order)
);

CREATE TABLE IF NOT EXISTS project_skills (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  skill_id TEXT NOT NULL,
  PRIMARY KEY (project_id, sort_order)
);

CREATE TABLE IF NOT EXISTS project_cover_draft_rounds (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  instruction TEXT NOT NULL,
  prompt TEXT NOT NULL,
  data_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, sort_order)
);

CREATE TABLE IF NOT EXISTS project_skill_pins (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  resource_mode TEXT,
  origin_reference_id TEXT,
  extraction_job_id TEXT,
  source TEXT NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  builtin INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS project_skill_pin_tasks (
  pin_uid INTEGER NOT NULL REFERENCES project_skill_pins(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  task TEXT NOT NULL,
  PRIMARY KEY (pin_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS project_skill_pin_files (
  pin_uid INTEGER NOT NULL REFERENCES project_skill_pins(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (pin_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS chapters (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_index INTEGER,
  deleted_next_id TEXT,
  deleted_prev_id TEXT,
  deleted_at TEXT,
  title TEXT NOT NULL,
  plan TEXT NOT NULL,
  content TEXT NOT NULL,
  summary TEXT NOT NULL,
  memory_hash TEXT,
  style_id TEXT NOT NULL DEFAULT '',
  editor_start INTEGER,
  editor_end INTEGER,
  editor_scroll_top REAL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chapters_project ON chapters(project_id, is_deleted, sort_order);

CREATE TABLE IF NOT EXISTS chapter_versions (
  chapter_uid INTEGER NOT NULL REFERENCES chapters(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (chapter_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS chapter_materials (
  chapter_uid INTEGER NOT NULL REFERENCES chapters(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  material_id TEXT NOT NULL,
  PRIMARY KEY (chapter_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS deleted_chapter_linked_notes (
  chapter_uid INTEGER NOT NULL REFERENCES chapters(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  note_id TEXT NOT NULL,
  PRIMARY KEY (chapter_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS notes (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  deleted_chapter_uid INTEGER REFERENCES chapters(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  chapter_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planned',
  relation_source_id TEXT,
  relation_target_id TEXT,
  graph_x REAL,
  graph_y REAL
);

CREATE INDEX IF NOT EXISTS idx_notes_project ON notes(project_id, deleted_chapter_uid, sort_order);

CREATE TABLE IF NOT EXISTS memory_sources (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  origin TEXT NOT NULL,
  subject TEXT,
  phase TEXT,
  hash TEXT,
  evidence_quote TEXT,
  evidence_start INTEGER,
  retired INTEGER
);

CREATE INDEX IF NOT EXISTS idx_memory_sources_project ON memory_sources(project_id, sort_order);

CREATE TABLE IF NOT EXISTS memory_links (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  origin TEXT NOT NULL,
  historical INTEGER,
  review_result TEXT,
  review_from_hash TEXT,
  review_to_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_memory_links_project ON memory_links(project_id, sort_order);

CREATE TABLE IF NOT EXISTS creation_drafts (
  id TEXT PRIMARY KEY,
  idea TEXT NOT NULL,
  genre TEXT,
  stage TEXT NOT NULL,
  sel_genre TEXT NOT NULL,
  sel_core TEXT NOT NULL,
  sel_outline TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creation_rounds (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id TEXT NOT NULL REFERENCES creation_drafts(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  stage TEXT NOT NULL,
  context_key TEXT NOT NULL,
  instruction TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creation_options (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  round_uid INTEGER NOT NULL REFERENCES creation_rounds(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  stage TEXT NOT NULL,
  title TEXT NOT NULL,
  genre TEXT,
  premise TEXT,
  theme TEXT,
  audience TEXT,
  form TEXT,
  target_words INTEGER,
  synopsis TEXT,
  setting TEXT,
  summary TEXT,
  outline TEXT
);

CREATE TABLE IF NOT EXISTS creation_option_characters (
  option_uid INTEGER NOT NULL REFERENCES creation_options(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  motivation TEXT NOT NULL,
  arc TEXT NOT NULL,
  relations TEXT NOT NULL,
  body TEXT,
  PRIMARY KEY (option_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS creation_option_relationships (
  option_uid INTEGER NOT NULL REFERENCES creation_options(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (option_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS creation_option_volumes (
  option_uid INTEGER NOT NULL REFERENCES creation_options(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  turning_points TEXT NOT NULL,
  ending TEXT NOT NULL,
  PRIMARY KEY (option_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS jobs (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL,
  scope TEXT NOT NULL, -- 'active' | 'deleted_project' | 'deleted_chapter'
  scope_project_id TEXT,
  scope_chapter_uid INTEGER REFERENCES chapters(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  hidden_from_task_list INTEGER,
  has_ai INTEGER NOT NULL DEFAULT 0,
  ai_provider_id TEXT,
  ai_model TEXT,
  ai_effort TEXT,
  ai_temperature REAL,
  ai_sampling INTEGER,
  ai_max_tokens INTEGER,
  ai_context_chars INTEGER,
  ai_extra TEXT,
  style_id TEXT NOT NULL,
  instruction TEXT NOT NULL,
  target_words INTEGER,
  source_id TEXT NOT NULL,
  source_text TEXT NOT NULL,
  source_title TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT NOT NULL,
  preparation_base TEXT,
  skill_target_id TEXT,
  skill_target_snapshot TEXT,
  novel_chat_base TEXT,
  novel_chat_before TEXT,
  novel_chat_applied_base TEXT,
  novel_chat_undone INTEGER,
  planning_chat_base TEXT,
  has_training INTEGER NOT NULL DEFAULT 0,
  training_skill_id TEXT,
  training_initial_skill TEXT,
  training_best_skill TEXT,
  training_best_score REAL,
  training_target_score REAL,
  training_judge TEXT,
  training_original TEXT,
  training_chapter_title TEXT,
  training_mode TEXT,
  training_parent_job_id TEXT,
  training_approved_at TEXT,
  training_review_round INTEGER,
  training_review_feedback TEXT,
  has_collection_task INTEGER NOT NULL DEFAULT 0,
  collection_book_url TEXT,
  collection_title TEXT,
  collection_scope TEXT,
  collection_chapter_id TEXT,
  collection_reference_id TEXT,
  collection_done INTEGER,
  collection_total INTEGER,
  has_article_task INTEGER NOT NULL DEFAULT 0,
  article_url TEXT,
  article_mode TEXT,
  article_page_title TEXT,
  article_page_url TEXT,
  article_page_text TEXT,
  article_reference_id TEXT,
  article_done INTEGER,
  article_total INTEGER,
  creation_draft_id TEXT,
  creation_round_id TEXT,
  creation_stage TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_scope ON jobs(scope, sort_order);

CREATE TABLE IF NOT EXISTS job_string_list (
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  list_kind TEXT NOT NULL, -- 'cleared_chapters' | 'skill_ids' | 'novel_prev_jobs' | 'planning_prev_jobs'
  sort_order INTEGER NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (job_uid, list_kind, sort_order)
);

CREATE TABLE IF NOT EXISTS job_skill_pins (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  resource_mode TEXT,
  origin_reference_id TEXT,
  extraction_job_id TEXT,
  source TEXT NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  builtin INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS job_skill_pin_tasks (
  pin_uid INTEGER NOT NULL REFERENCES job_skill_pins(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  task TEXT NOT NULL,
  PRIMARY KEY (pin_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_skill_pin_files (
  pin_uid INTEGER NOT NULL REFERENCES job_skill_pins(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (pin_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_article_rules (
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  role TEXT NOT NULL, -- 'collection' | 'article'
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  site_url TEXT NOT NULL,
  encoding TEXT NOT NULL,
  catalog_title_selector TEXT NOT NULL,
  chapter_link_selector TEXT NOT NULL,
  chapter_title_selector TEXT NOT NULL,
  content_selector TEXT NOT NULL,
  exclude_selector TEXT NOT NULL,
  catalog_link_selector TEXT NOT NULL DEFAULT '',
  has_search INTEGER NOT NULL DEFAULT 0,
  search_url TEXT,
  search_method TEXT,
  search_body TEXT,
  search_encoding TEXT,
  search_result_selector TEXT,
  search_title_selector TEXT,
  search_link_selector TEXT,
  search_author_selector TEXT,
  search_intro_selector TEXT,
  search_next_selector TEXT,
  search_empty_selector TEXT,
  PRIMARY KEY (job_uid, role)
);

CREATE TABLE IF NOT EXISTS job_article_links (
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  list_kind TEXT NOT NULL, -- 'links' | 'page_chapters'
  sort_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  PRIMARY KEY (job_uid, list_kind, sort_order)
);

CREATE TABLE IF NOT EXISTS job_training_cases (
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  original TEXT NOT NULL,
  PRIMARY KEY (job_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_training_resource_files (
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (job_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_training_evaluations (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  round INTEGER NOT NULL,
  feedback TEXT NOT NULL,
  decision TEXT NOT NULL,
  source TEXT NOT NULL,
  satisfied INTEGER
);

CREATE TABLE IF NOT EXISTS job_training_scores (
  owner_kind TEXT NOT NULL, -- 'evaluation' | 'review'
  owner_id INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  num_value REAL,
  is_empty INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_kind, owner_id, sort_order)
);

CREATE TABLE IF NOT EXISTS job_training_annotations (
  owner_kind TEXT NOT NULL, -- 'evaluation' | 'review'
  owner_id INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  case_index INTEGER NOT NULL,
  target TEXT NOT NULL,
  start_pos INTEGER NOT NULL,
  end_pos INTEGER NOT NULL,
  quote TEXT NOT NULL,
  feedback TEXT NOT NULL,
  PRIMARY KEY (owner_kind, owner_id, sort_order)
);

CREATE TABLE IF NOT EXISTS job_steps (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  job_uid INTEGER NOT NULL REFERENCES jobs(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  output TEXT NOT NULL,
  reasoning TEXT,
  exec_summary TEXT,
  exec_started_at TEXT,
  exec_finished_at TEXT,
  research_profile TEXT,
  base_content TEXT NOT NULL,
  base_plan TEXT NOT NULL,
  selection TEXT NOT NULL,
  selection_start INTEGER NOT NULL,
  selection_end INTEGER NOT NULL,
  section TEXT NOT NULL,
  aggregate INTEGER NOT NULL DEFAULT 0,
  intermediate INTEGER NOT NULL DEFAULT 0,
  stage TEXT,
  round INTEGER,
  case_index INTEGER,
  adoption_content TEXT
);

CREATE TABLE IF NOT EXISTS job_step_input_ids (
  step_uid INTEGER NOT NULL REFERENCES job_steps(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  input_id TEXT NOT NULL,
  PRIMARY KEY (step_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_step_review_issues (
  step_uid INTEGER NOT NULL REFERENCES job_steps(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  category TEXT NOT NULL,
  quote TEXT NOT NULL,
  paragraph INTEGER,
  reason TEXT NOT NULL,
  suggestion TEXT NOT NULL,
  replacement TEXT,
  start_pos INTEGER NOT NULL,
  status TEXT NOT NULL,
  checked_hash TEXT,
  checked_text TEXT,
  resolved_hash TEXT,
  PRIMARY KEY (step_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_step_adoption_edits (
  step_uid INTEGER NOT NULL REFERENCES job_steps(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  para_index INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (step_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_step_adoption_selected (
  step_uid INTEGER NOT NULL REFERENCES job_steps(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  para_index INTEGER NOT NULL,
  PRIMARY KEY (step_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_step_exec_skills (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  step_uid INTEGER NOT NULL REFERENCES job_steps(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  automatic INTEGER
);

CREATE TABLE IF NOT EXISTS job_step_exec_skill_files (
  exec_skill_uid INTEGER NOT NULL REFERENCES job_step_exec_skills(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  path TEXT NOT NULL,
  PRIMARY KEY (exec_skill_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_step_exec_skill_contents (
  exec_skill_uid INTEGER NOT NULL REFERENCES job_step_exec_skills(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (exec_skill_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_step_research_mechanisms (
  uid INTEGER PRIMARY KEY AUTOINCREMENT,
  step_uid INTEGER NOT NULL REFERENCES job_steps(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  trigger_text TEXT NOT NULL,
  effect TEXT NOT NULL,
  example TEXT NOT NULL,
  avoid TEXT NOT NULL,
  check_text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_step_research_steps (
  mechanism_uid INTEGER NOT NULL REFERENCES job_step_research_mechanisms(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  step_text TEXT NOT NULL,
  PRIMARY KEY (mechanism_uid, sort_order)
);

CREATE TABLE IF NOT EXISTS job_step_research_evidence (
  mechanism_uid INTEGER NOT NULL REFERENCES job_step_research_mechanisms(uid) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  start_pos INTEGER NOT NULL,
  end_pos INTEGER,
  quote TEXT,
  PRIMARY KEY (mechanism_uid, sort_order)
);
