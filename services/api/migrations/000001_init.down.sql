-- Rollback migrasi awal Fase 0 PDF SaaS
DROP TABLE IF EXISTS signature_audit_logs;
DROP TABLE IF EXISTS jobs;
DROP TABLE IF EXISTS workflows;
DROP TABLE IF EXISTS subscriptions;
DROP TABLE IF EXISTS entitlements;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS organizations;
