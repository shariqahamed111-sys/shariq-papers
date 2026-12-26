-- Adds Draft / Published and the Unit Test and Short Notes types.
-- Safe to run more than once. Existing papers stay published.
BEGIN;

ALTER TABLE papers ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'published';
ALTER TABLE papers DROP CONSTRAINT IF EXISTS papers_status_check;
ALTER TABLE papers ADD CONSTRAINT papers_status_check CHECK (status IN ('draft', 'published'));

ALTER TABLE papers DROP CONSTRAINT IF EXISTS papers_paper_type_check;
ALTER TABLE papers ADD CONSTRAINT papers_paper_type_check CHECK (
  paper_type IN ('Past Paper', 'Term Test', 'Unit Test', 'Model Paper',
                 'School Paper', 'Marking Scheme', 'Short Notes')
);

-- Direct (anon key) reads must not reveal drafts.
DROP POLICY IF EXISTS "Public read papers" ON papers;
CREATE POLICY "Public read papers" ON papers FOR SELECT
  TO anon, authenticated USING (status = 'published');

COMMIT;
