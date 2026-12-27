BEGIN IMMEDIATE;
ALTER TABLE configuracao ADD COLUMN onboarding_concluido INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_concluido IN (0,1));
UPDATE configuracao SET onboarding_concluido = 1 WHERE length(trim(nome_loja)) > 0 OR length(coalesce(gemini_chave, '')) > 0;
PRAGMA user_version = 3;
COMMIT;
