CREATE TABLE IF NOT EXISTS courses (
    id VARCHAR(191) PRIMARY KEY,
    slug VARCHAR(191) UNIQUE NOT NULL,
    title VARCHAR(512) NOT NULL,
    default_language VARCHAR(16) DEFAULT 'id',
    created_at VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS modules (
    id VARCHAR(191) PRIMARY KEY,
    course_id VARCHAR(191) NOT NULL,
    number INT NOT NULL,
    title VARCHAR(512) NOT NULL,
    sort_order INT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS submodules (
    id VARCHAR(191) PRIMARY KEY,
    module_id VARCHAR(191) NOT NULL,
    title VARCHAR(512) NOT NULL,
    sort_order INT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS labs (
    id VARCHAR(191) PRIMARY KEY,
    course_id VARCHAR(191) NOT NULL,
    export_id VARCHAR(191) UNIQUE NOT NULL,
    chapter VARCHAR(64) NOT NULL,
    part VARCHAR(64) NOT NULL,
    description TEXT NOT NULL,
    vars_json LONGTEXT,
    start_json LONGTEXT,
    finish_json LONGTEXT,
    slug VARCHAR(191),
    modifiable_ok TINYINT(1) DEFAULT 0,
    lab_md LONGTEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grade_cases (
    id VARCHAR(191) PRIMARY KEY,
    lab_id VARCHAR(191) NOT NULL,
    case_index INT NOT NULL,
    name TEXT NOT NULL,
    cmd LONGTEXT NOT NULL,
    expect TEXT NOT NULL,
    hint TEXT,
    debug VARCHAR(64),
    log_cmd LONGTEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS case_overlays (
    case_id VARCHAR(191) PRIMARY KEY,
    timeout_sec INT DEFAULT 30,
    poll_interval_sec INT DEFAULT 0,
    poll_max_sec INT DEFAULT 0,
    severity VARCHAR(64) DEFAULT 'required',
    points INT DEFAULT 1,
    depends_on TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS revisions (
    id VARCHAR(191) PRIMARY KEY,
    entity_type VARCHAR(64) NOT NULL,
    entity_id VARCHAR(191) NOT NULL,
    author_id VARCHAR(191) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    diff_json LONGTEXT NOT NULL,
    status VARCHAR(64) DEFAULT 'proposed',
    notes TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS targets (
    id VARCHAR(191) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    host VARCHAR(255) NOT NULL,
    port INT DEFAULT 22,
    user VARCHAR(191) NOT NULL,
    password TEXT,
    auth_ref TEXT,
    nusactl_username VARCHAR(191),
    nusactl_password TEXT,
    host_key_fingerprint VARCHAR(255),
    jump_host_json TEXT,
    modifiable TINYINT(1) DEFAULT 1,
    is_active TINYINT(1) DEFAULT 1,
    nusactl_path VARCHAR(255) DEFAULT 'nusactl',
    default_vars_json LONGTEXT,
    notes TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS runs (
    run_id VARCHAR(191) PRIMARY KEY,
    course VARCHAR(191) NOT NULL,
    chapter VARCHAR(64) NOT NULL,
    part VARCHAR(64) NOT NULL,
    lab_id VARCHAR(191) NOT NULL,
    target_id VARCHAR(191) NOT NULL,
    state VARCHAR(64) NOT NULL,
    mode VARCHAR(64) NOT NULL,
    status VARCHAR(64) NOT NULL,
    started_by VARCHAR(191) NOT NULL,
    started_at VARCHAR(64) NOT NULL,
    ended_at VARCHAR(64),
    scenario TEXT,
    vars_used_json LONGTEXT,
    lab_verdict VARCHAR(64),
    score_passed INT DEFAULT 0,
    score_total INT DEFAULT 0,
    validation TEXT,
    unparsed TINYINT(1) DEFAULT 0,
    raw_output LONGTEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS run_steps (
    id VARCHAR(191) PRIMARY KEY,
    run_id VARCHAR(191) NOT NULL,
    kind VARCHAR(64) NOT NULL,
    case_id VARCHAR(191),
    command_hash VARCHAR(191),
    started_at VARCHAR(64),
    ended_at VARCHAR(64),
    status VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS case_results (
    id VARCHAR(191) PRIMARY KEY,
    run_id VARCHAR(191) NOT NULL,
    case_index INT NOT NULL,
    name TEXT NOT NULL,
    mode VARCHAR(64) NOT NULL,
    expect TEXT NOT NULL,
    actual LONGTEXT NOT NULL,
    verdict VARCHAR(64) NOT NULL,
    cmd_exit_code INT,
    stdout LONGTEXT,
    stderr LONGTEXT,
    duration_ms INT,
    truncated TINYINT(1) DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS debug_logs (
    id VARCHAR(191) PRIMARY KEY,
    run_id VARCHAR(191) NOT NULL,
    case_index INT NOT NULL,
    log_cmd_output LONGTEXT,
    log_cmd_exit_code INT,
    log_cmd_status VARCHAR(64),
    diagnosis TEXT,
    likely_cause TEXT,
    suggested_fix TEXT,
    edited_by VARCHAR(191)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gates (
    id VARCHAR(191) PRIMARY KEY,
    run_id VARCHAR(191) NOT NULL,
    kind VARCHAR(64) NOT NULL,
    commands_json LONGTEXT NOT NULL,
    impact_notes TEXT,
    status VARCHAR(64) DEFAULT 'pending',
    decided_by VARCHAR(191),
    decided_at VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cross_checks (
    id VARCHAR(191) PRIMARY KEY,
    run_id VARCHAR(191) NOT NULL,
    case_index INT NOT NULL,
    manual_verdict VARCHAR(64),
    tool_verdict VARCHAR(64),
    agree TINYINT(1) NOT NULL,
    note TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS validation_cells (
    lab_id VARCHAR(191) NOT NULL,
    state VARCHAR(64) NOT NULL,
    latest_run_id VARCHAR(191),
    result VARCHAR(64) NOT NULL,
    reason TEXT,
    PRIMARY KEY(lab_id, state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS near_miss_scenarios (
    id VARCHAR(191) PRIMARY KEY,
    lab_id VARCHAR(191) NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    commands_json LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS findings (
    id VARCHAR(191) PRIMARY KEY,
    type VARCHAR(64) NOT NULL,
    priority VARCHAR(32) NOT NULL,
    title TEXT NOT NULL,
    location TEXT NOT NULL,
    evidence TEXT,
    confirmed TINYINT(1) DEFAULT 0,
    status VARCHAR(64) DEFAULT 'open',
    owner_id VARCHAR(191),
    source_baseline_ref VARCHAR(191)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lint_issues (
    id VARCHAR(191) PRIMARY KEY,
    rule_id VARCHAR(64) NOT NULL,
    entity_type VARCHAR(64) NOT NULL,
    entity_id VARCHAR(191) NOT NULL,
    severity VARCHAR(32) NOT NULL,
    message TEXT NOT NULL,
    suggestion TEXT,
    suspect TINYINT(1) DEFAULT 1,
    waiver_json LONGTEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS waivers (
    id VARCHAR(191) PRIMARY KEY,
    rule_id VARCHAR(64) NOT NULL,
    entity_id VARCHAR(191) NOT NULL,
    reason TEXT NOT NULL,
    by_user VARCHAR(191) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    expires_at VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_entries (
    id VARCHAR(191) PRIMARY KEY,
    kind VARCHAR(64) NOT NULL,
    ref VARCHAR(191) NOT NULL,
    language VARCHAR(16) NOT NULL,
    status_key VARCHAR(64) NOT NULL,
    keep_text TEXT,
    update_text TEXT,
    suggested_material TEXT,
    findings_text TEXT,
    main_changes TEXT,
    suggested_grading TEXT,
    source_codes_json TEXT,
    needs_verification TINYINT(1) DEFAULT 0,
    review_state VARCHAR(64) DEFAULT 'proposed',
    provenance_json TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sources (
    code VARCHAR(191) PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    accessed_on VARCHAR(64) NOT NULL,
    link_status VARCHAR(64) DEFAULT 'ok',
    last_checked_at VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS manifest_rows (
    id VARCHAR(191) PRIMARY KEY,
    component VARCHAR(191) NOT NULL,
    course_baseline VARCHAR(191) NOT NULL,
    verified_stable VARCHAR(191) NOT NULL,
    channel VARCHAR(64) DEFAULT 'stable',
    edition VARCHAR(128),
    arch VARCHAR(64),
    checksum_or_package TEXT,
    decision TEXT,
    check_date VARCHAR(64) NOT NULL,
    source_code VARCHAR(191),
    status VARCHAR(64) DEFAULT 'verified',
    notes TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS content_items (
    id VARCHAR(191) PRIMARY KEY,
    kind VARCHAR(64) NOT NULL,
    module_id VARCHAR(191) NOT NULL,
    title VARCHAR(512) NOT NULL,
    sort_order INT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS content_versions (
    id VARCHAR(191) PRIMARY KEY,
    content_id VARCHAR(191) NOT NULL,
    language VARCHAR(16) NOT NULL,
    body_markdown LONGTEXT NOT NULL,
    state VARCHAR(64) DEFAULT 'draft',
    author_id VARCHAR(191) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    provenance_json LONGTEXT,
    outputs_verified TINYINT(1) DEFAULT 0,
    parity_ok TINYINT(1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS glossary_terms (
    id VARCHAR(191) PRIMARY KEY,
    module_id VARCHAR(191),
    term VARCHAR(255) NOT NULL,
    definition_id TEXT,
    definition_en TEXT,
    keep_english TINYINT(1) DEFAULT 1,
    banned_variants_json TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS continuity_rows (
    id VARCHAR(191) PRIMARY KEY,
    module_id VARCHAR(191) NOT NULL,
    sort_order INT NOT NULL,
    content_id VARCHAR(191) NOT NULL,
    concepts_defined TEXT,
    commands_introduced TEXT,
    example_objects TEXT,
    prerequisite_ids TEXT,
    continued_by_ids TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS running_examples (
    id VARCHAR(191) PRIMARY KEY,
    module_id VARCHAR(191) NOT NULL,
    objects_json LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quiz_corrections (
    id VARCHAR(191) PRIMARY KEY,
    quiz_ref VARCHAR(191) NOT NULL,
    question_id VARCHAR(191) NOT NULL,
    problem TEXT NOT NULL,
    update_text TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS environment_baselines (
    id VARCHAR(191) PRIMARY KEY,
    course_id VARCHAR(191) NOT NULL,
    nodes TEXT,
    sizing_note TEXT,
    network_text TEXT,
    os_choice TEXT,
    os_lifecycle_source TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS priority_items (
    id VARCHAR(191) PRIMARY KEY,
    priority VARCHAR(32) NOT NULL,
    change_text TEXT NOT NULL,
    linked_finding_id VARCHAR(191),
    linked_audit_id VARCHAR(191)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity_logs (
    id VARCHAR(191) PRIMARY KEY,
    user_id VARCHAR(191) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    action VARCHAR(128) NOT NULL,
    entity_type VARCHAR(64) NOT NULL,
    entity_id VARCHAR(191) NOT NULL,
    before_value LONGTEXT,
    after_value LONGTEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(191) PRIMARY KEY,
    username VARCHAR(191) UNIQUE NOT NULL,
    role VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    password VARCHAR(255)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
    token VARCHAR(191) PRIMARY KEY,
    user_id VARCHAR(191) NOT NULL,
    username VARCHAR(191) NOT NULL,
    role VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    expires_at VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
    `key` VARCHAR(191) PRIMARY KEY,
    `value` LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
