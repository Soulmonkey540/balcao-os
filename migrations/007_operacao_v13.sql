BEGIN IMMEDIATE;

ALTER TABLE configuracao ADD COLUMN remover_acentos INTEGER NOT NULL DEFAULT 0 CHECK (remover_acentos IN (0,1));
ALTER TABLE configuracao ADD COLUMN linhas_extras INTEGER NOT NULL DEFAULT 0 CHECK (linhas_extras BETWEEN 0 AND 12);

ALTER TABLE mensagens ADD COLUMN message_id TEXT NOT NULL DEFAULT '';
-- A chave externa da v6 era [conversa, remetente, id]. Preservar chaves legadas não JSON.
UPDATE mensagens SET message_id = trim(json_extract(chave_externa, '$[2]'))
  WHERE CASE WHEN json_valid(chave_externa) THEN json_type(chave_externa, '$[2]') = 'text' ELSE 0 END;
CREATE INDEX ix_mensagem_message_id ON mensagens(message_id, remetente) WHERE message_id <> '';

ALTER TABLE sessoes ADD COLUMN anexo_recebido INTEGER NOT NULL DEFAULT 0 CHECK (anexo_recebido IN (0,1));
ALTER TABLE sessoes ADD COLUMN anexo_tipo TEXT NOT NULL DEFAULT '';
ALTER TABLE sessoes ADD COLUMN anexo_em INTEGER;
ALTER TABLE sessoes ADD COLUMN anexo_pendente INTEGER NOT NULL DEFAULT 0 CHECK (anexo_pendente IN (0,1));
CREATE INDEX ix_sessao_telefone ON sessoes(cliente_telefone) WHERE encerrada_em IS NULL;

ALTER TABLE pedidos ADD COLUMN anexo_recebido INTEGER NOT NULL DEFAULT 0 CHECK (anexo_recebido IN (0,1));
ALTER TABLE pedidos ADD COLUMN anexo_tipo TEXT NOT NULL DEFAULT '';

CREATE TABLE itens_avulsos_historico (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL CHECK (length(trim(nome)) > 0),
  nome_normalizado TEXT NOT NULL UNIQUE CHECK (length(trim(nome_normalizado)) > 0),
  ultimo_preco_centavos INTEGER NOT NULL DEFAULT 0 CHECK (ultimo_preco_centavos >= 0),
  ocorrencias INTEGER NOT NULL DEFAULT 1 CHECK (ocorrencias >= 1),
  produto_id INTEGER REFERENCES produtos(id),
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL
);

CREATE INDEX ix_ticket_venda_original ON tickets(venda_id, id DESC) WHERE copia_de IS NULL;
CREATE INDEX ix_ticket_status ON tickets(transporte, destino, atualizado_em DESC, id DESC);
CREATE INDEX ix_produto_nome ON produtos(nome COLLATE NOCASE);
CREATE INDEX ix_avulso_recente ON itens_avulsos_historico(atualizado_em DESC, id DESC);
CREATE INDEX ix_pedido_dia ON pedidos(criado_em) WHERE estado <> 'cancelado';

PRAGMA user_version = 7;
COMMIT;
