-- Migration: 011_migrate_stc_to_irish.sql
-- Safely and idempotently update certificate_code prefix from STC- to IRISH-

UPDATE certificates
SET certificate_code = 'IRISH-' || SUBSTRING(certificate_code FROM 5)
WHERE certificate_code LIKE 'STC-%';

UPDATE certificate_audit_logs
SET certificate_code = 'IRISH-' || SUBSTRING(certificate_code FROM 5)
WHERE certificate_code LIKE 'STC-%';
