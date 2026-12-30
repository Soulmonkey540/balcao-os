BEGIN IMMEDIATE;
ALTER TABLE configuracao ADD COLUMN ia_nivel_rigor TEXT NOT NULL DEFAULT 'equilibrado' CHECK (ia_nivel_rigor IN ('muito_liberal','equilibrado','rigoroso'));
PRAGMA user_version = 6;
COMMIT;
