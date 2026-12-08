-- Crawl job scope: 'full' reads every selected page; 'failed' retries only the
-- pages whose last attempt failed and deletes nothing. Applied by hand, like
-- 0022 onwards. Must be applied BEFORE the code that reads it starts, because
-- the worker selects whole crawl_jobs rows.
ALTER TABLE crawl_jobs ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'full';
