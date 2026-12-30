BEGIN IMMEDIATE;
ALTER TABLE configuracao ADD COLUMN limpeza_pedidos_dias INTEGER NOT NULL DEFAULT 0 CHECK (limpeza_pedidos_dias BETWEEN 0 AND 3650);
PRAGMA user_version = 5;
COMMIT;
