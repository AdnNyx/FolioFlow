-- Fase 0: Migrasi awal PostgreSQL untuk Platform Pemrosesan PDF SaaS
-- Mencakup: organizations, users, entitlements, subscriptions, workflows, jobs, signature_audit_logs

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Organizations (untuk paket Business / multi-seat / SSO)
CREATE TABLE organizations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            VARCHAR(120) NOT NULL,
    slug            VARCHAR(80) NOT NULL UNIQUE,
    sso_enabled     BOOLEAN NOT NULL DEFAULT FALSE,
    sso_provider    VARCHAR(40), -- 'okta' | 'azure_ad' | 'google_workspace' | 'oidc'
    sso_domain      VARCHAR(120) UNIQUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users
CREATE TABLE users (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id           UUID REFERENCES organizations(id) ON DELETE SET NULL,
    email            VARCHAR(255) NOT NULL UNIQUE,
    password_hash    TEXT, -- NULL jika pengguna masuk lewat SSO
    full_name        VARCHAR(120) NOT NULL,
    role             VARCHAR(24) NOT NULL DEFAULT 'member'
                     CHECK (role IN ('owner', 'admin', 'member')),
    preferred_region VARCHAR(24) NOT NULL DEFAULT 'ap-southeast'
                     CHECK (preferred_region IN ('ap-southeast', 'eu-central', 'us-east')),
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_org_id ON users(org_id);

-- 3. Entitlements (satu-satunya sumber kebenaran aturan paket; di-cache di Redis)
CREATE TABLE entitlements (
    plan                   VARCHAR(20) PRIMARY KEY
                           CHECK (plan IN ('free', 'premium', 'business')),
    max_file_size_mb       INT NOT NULL CHECK (max_file_size_mb > 0),
    max_daily_docs         INT, -- NULL = unlimited berbasis FUP teknis
    max_batch_files        INT NOT NULL CHECK (max_batch_files > 0),
    max_concurrent_jobs    INT NOT NULL CHECK (max_concurrent_jobs > 0),
    allow_workflows        BOOLEAN NOT NULL DEFAULT FALSE,
    allow_region_selection BOOLEAN NOT NULL DEFAULT FALSE,
    allow_ad_free          BOOLEAN NOT NULL DEFAULT FALSE,
    allow_sso              BOOLEAN NOT NULL DEFAULT FALSE,
    allowed_tools          JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed kebijakan default (selaras dengan services/api/internal/entitlement/engine.go)
INSERT INTO entitlements (
    plan, max_file_size_mb, max_daily_docs, max_batch_files, max_concurrent_jobs,
    allow_workflows, allow_region_selection, allow_ad_free, allow_sso, allowed_tools
) VALUES
(
    'free', 25, 5, 2, 1,
    FALSE, FALSE, FALSE, FALSE,
    '["merge_pdf","split_pdf","compress_pdf","rotate_pdf","organize_pdf","jpg_to_pdf","pdf_to_jpg"]'::jsonb
),
(
    'premium', 200, NULL, 20, 3,
    TRUE, TRUE, TRUE, FALSE,
    '["merge_pdf","split_pdf","compress_pdf","pdf_to_word","pdf_to_ppt","pdf_to_excel","word_to_pdf","ppt_to_pdf","excel_to_pdf","edit_pdf","pdf_to_jpg","jpg_to_pdf","sign_pdf","watermark_pdf","rotate_pdf","html_to_pdf","unlock_pdf","protect_pdf","organize_pdf","pdf_to_pdfa"]'::jsonb
),
(
    'business', 500, NULL, 100, 15,
    TRUE, TRUE, TRUE, TRUE,
    '["merge_pdf","split_pdf","compress_pdf","pdf_to_word","pdf_to_ppt","pdf_to_excel","word_to_pdf","ppt_to_pdf","excel_to_pdf","edit_pdf","pdf_to_jpg","jpg_to_pdf","sign_pdf","watermark_pdf","rotate_pdf","html_to_pdf","unlock_pdf","protect_pdf","organize_pdf","pdf_to_pdfa"]'::jsonb
);

-- 4. Subscriptions
CREATE TABLE subscriptions (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id              UUID REFERENCES users(id) ON DELETE CASCADE,
    org_id               UUID REFERENCES organizations(id) ON DELETE CASCADE,
    plan                 VARCHAR(20) NOT NULL REFERENCES entitlements(plan),
    billing_cycle        VARCHAR(20) NOT NULL
                         CHECK (billing_cycle IN ('monthly', 'annual', 'custom')),
    status               VARCHAR(20) NOT NULL
                         CHECK (status IN ('active', 'trialing', 'past_due', 'canceled')),
    provider             VARCHAR(40) NOT NULL, -- 'stripe' | 'paddle' | 'manual_contract'
    provider_customer_id VARCHAR(120),
    provider_sub_id      VARCHAR(120) UNIQUE,
    current_period_start TIMESTAMPTZ NOT NULL,
    current_period_end   TIMESTAMPTZ NOT NULL,
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_subscription_owner CHECK (
        (user_id IS NOT NULL AND org_id IS NULL) OR
        (user_id IS NULL AND org_id IS NOT NULL)
    )
);

CREATE INDEX idx_subscriptions_user_status ON subscriptions(user_id, status);
CREATE INDEX idx_subscriptions_org_status ON subscriptions(org_id, status);

-- 5. Workflows (pipeline DAG JSON untuk pelanggan Premium & Business)
CREATE TABLE workflows (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    org_id      UUID REFERENCES organizations(id) ON DELETE CASCADE,
    name        VARCHAR(120) NOT NULL,
    region      VARCHAR(24) NOT NULL DEFAULT 'ap-southeast'
                CHECK (region IN ('ap-southeast', 'eu-central', 'us-east')),
    dag_json    JSONB NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_workflows_user_id ON workflows(user_id);

-- 6. Jobs (tanpa menyimpan kata sandi PDF atau isi dokumen!)
CREATE TABLE jobs (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key  VARCHAR(128) NOT NULL UNIQUE,
    user_id          UUID REFERENCES users(id) ON DELETE SET NULL,
    org_id           UUID REFERENCES organizations(id) ON DELETE SET NULL,
    workflow_id      UUID REFERENCES workflows(id) ON DELETE SET NULL,
    tool             VARCHAR(40) NOT NULL,
    execution_tier   VARCHAR(20) NOT NULL
                     CHECK (execution_tier IN ('client_wasm', 'fast_queue', 'heavy_queue')),
    status           VARCHAR(20) NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'expired')),
    region           VARCHAR(24) NOT NULL
                     CHECK (region IN ('ap-southeast', 'eu-central', 'us-east')),
    input_object_key TEXT,
    output_object_key TEXT,
    input_size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (input_size_bytes >= 0),
    cpu_ms           BIGINT NOT NULL DEFAULT 0 CHECK (cpu_ms >= 0),      -- metering FinOps
    egress_bytes     BIGINT NOT NULL DEFAULT 0 CHECK (egress_bytes >= 0), -- metering FinOps
    error_code       VARCHAR(64),
    error_message    TEXT,
    retry_count      SMALLINT NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    expires_at       TIMESTAMPTZ NOT NULL, -- auto-delete S3 1-2 jam
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at     TIMESTAMPTZ
);

CREATE INDEX idx_jobs_user_created ON jobs(user_id, created_at DESC);
CREATE INDEX idx_jobs_status_tier ON jobs(status, execution_tier, created_at);
CREATE INDEX idx_jobs_expires_at ON jobs(expires_at) WHERE status IN ('completed', 'failed');

-- 7. Signature Audit Logs (sesuai ADR-0001: e-sign visual + hash SHA-256; CA/PSrE add-on)
CREATE TABLE signature_audit_logs (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id           UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    document_sha256  CHAR(64) NOT NULL,
    signer_email     VARCHAR(255) NOT NULL,
    signature_level  VARCHAR(24) NOT NULL DEFAULT 'visual_esign'
                     CHECK (signature_level IN ('visual_esign', 'pades_ca')),
    signer_ip        INET,
    user_agent       TEXT,
    metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
    signed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sig_audit_job_id ON signature_audit_logs(job_id);
CREATE INDEX idx_sig_audit_doc_hash ON signature_audit_logs(document_sha256);
