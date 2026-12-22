-- Runs once, on first initialisation of the PostgreSQL volume.
-- The REPLAY backend stores run history, logs and reports in its own database,
-- separate from the Odoo database `replay_lab`.
CREATE DATABASE replay;
