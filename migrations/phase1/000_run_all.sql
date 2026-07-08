-- ============================================================
-- TRUSTABLE — Master Migration Entry Point
-- Single source of truth: schema.sql
-- Run: psql -U postgres -d trustable -f migrations/phase1/000_run_all.sql
-- ============================================================

-- The canonical schema is schema.sql in the project root.
-- All routes, services, and jobs are written against schema.sql.
-- Phase1 files (001–014) are archived in migrations/phase1/archive/

\i schema.sql

\echo '✅ TRUSTABLE schema loaded successfully.'
