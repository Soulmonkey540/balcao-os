BEGIN IMMEDIATE;

CREATE TABLE configuracao (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  nome_loja TEXT NOT NULL DEFAULT '',
  gemini_chave TEXT,
  gemini_modelo TEXT NOT NULL DEFAULT 'gemini-3.5-flash-lite',
  cardapio_regras TEXT NOT NULL DEFAULT '',
  incluir_catalogo INTEGER NOT NULL DEFAULT 1 CHECK (incluir_catalogo IN (0,1)),
  debounce_s INTEGER NOT NULL DEFAULT 15 CHECK (debounce_s BETWEEN 12 AND 15),
  contexto_limite INTEGER NOT NULL DEFAULT 12 CHECK (contexto_limite BETWEEN 10 AND 12),
  timeout_h INTEGER NOT NULL DEFAULT 3 CHECK (timeout_h BETWEEN 2 AND 4),
  leitura_pausada INTEGER NOT NULL DEFAULT 0 CHECK (leitura_pausada IN (0,1)),
  modo_impressao TEXT NOT NULL DEFAULT 'aprovacao'
    CHECK (modo_impressao IN ('automatico','aprovacao')),
  largura_mm INTEGER NOT NULL DEFAULT 58 CHECK (largura_mm IN (58,80)),
  transporte TEXT NOT NULL DEFAULT 'simulador'
    CHECK (transporte IN ('usb','tcp','simulador')),
  destino TEXT NOT NULL DEFAULT '',
  codificacao TEXT NOT NULL DEFAULT 'CP860'
    CHECK (codificacao IN ('CP860','CP850','ASCII')),
  cabecalho TEXT NOT NULL DEFAULT '',
  rodape TEXT NOT NULL DEFAULT '',
  som_alerta INTEGER NOT NULL DEFAULT 0 CHECK (som_alerta IN (0,1)),
  CHECK (transporte = 'simulador' OR length(trim(destino)) > 0)
);
INSERT INTO configuracao (id) VALUES (1);

CREATE TABLE sessoes (
  id INTEGER PRIMARY KEY,
  conversa TEXT NOT NULL,
  iniciada_em INTEGER NOT NULL,
  ultima_atividade_em INTEGER NOT NULL,
  encerrada_em INTEGER,
  ultimo_id_processado INTEGER NOT NULL DEFAULT 0,
  CHECK (ultima_atividade_em >= iniciada_em)
);
CREATE UNIQUE INDEX ux_sessao_aberta ON sessoes(conversa)
  WHERE encerrada_em IS NULL;
CREATE INDEX ix_sessao_expira ON sessoes(ultima_atividade_em)
  WHERE encerrada_em IS NULL;

CREATE TABLE mensagens (
  id INTEGER PRIMARY KEY,
  sessao_id INTEGER NOT NULL REFERENCES sessoes(id),
  chave_externa TEXT NOT NULL UNIQUE,
  remetente TEXT NOT NULL CHECK (remetente IN ('CLIENTE','ATENDENTE')),
  tipo TEXT NOT NULL CHECK (tipo IN ('texto','audio')),
  conteudo TEXT NOT NULL,
  enviada_em INTEGER NOT NULL,
  recebida_em INTEGER NOT NULL
);
CREATE INDEX ix_mensagem_janela ON mensagens(sessao_id, id DESC);

CREATE TABLE pedidos (
  id INTEGER PRIMARY KEY,
  sessao_id INTEGER NOT NULL REFERENCES sessoes(id),
  lote_final_id INTEGER NOT NULL REFERENCES mensagens(id),
  estado TEXT NOT NULL CHECK (estado IN ('confirmado','alterado','cancelado')),
  confianca TEXT NOT NULL CHECK (confianca IN ('baixa','media','alta')),
  resumo_curto TEXT NOT NULL,
  original_json TEXT NOT NULL CHECK (json_valid(original_json)),
  atual_json TEXT NOT NULL CHECK (json_valid(atual_json)),
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL,
  UNIQUE (sessao_id, lote_final_id)
);
CREATE INDEX ix_pedido_recente ON pedidos(sessao_id, id DESC);

CREATE TABLE alteracoes (
  id INTEGER PRIMARY KEY,
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
  lote_final_id INTEGER NOT NULL UNIQUE REFERENCES mensagens(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('alteracao_pos_pedido','cancelamento_pos_pedido')),
  aviso_operador TEXT NOT NULL CHECK (length(trim(aviso_operador)) > 0),
  diferencas_json TEXT NOT NULL
    CHECK (json_valid(diferencas_json) AND json_array_length(diferencas_json) > 0),
  resultado_json TEXT NOT NULL CHECK (json_valid(resultado_json)),
  criada_em INTEGER NOT NULL,
  vista_em INTEGER
);
CREATE INDEX ix_alteracao_pedido ON alteracoes(pedido_id, id);
CREATE INDEX ix_alertas_abertos ON alteracoes(id) WHERE vista_em IS NULL;

CREATE TABLE produtos (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL CHECK (length(trim(nome)) > 0),
  codigo TEXT UNIQUE,
  preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0),
  estoque INTEGER NOT NULL DEFAULT 0 CHECK (estoque >= 0),
  estoque_minimo INTEGER NOT NULL DEFAULT 0 CHECK (estoque_minimo >= 0),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1))
);
CREATE INDEX ix_produto_lista ON produtos(ativo, nome COLLATE NOCASE);

CREATE TABLE vendas (
  id INTEGER PRIMARY KEY,
  chave_operacao TEXT NOT NULL UNIQUE,
  pedido_id INTEGER UNIQUE REFERENCES pedidos(id),
  pagamento TEXT NOT NULL CHECK (length(trim(pagamento)) > 0),
  observacao TEXT NOT NULL DEFAULT '',
  total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0),
  criada_em INTEGER NOT NULL
);
CREATE INDEX ix_venda_dia ON vendas(criada_em);

CREATE TABLE itens_venda (
  id INTEGER PRIMARY KEY,
  venda_id INTEGER NOT NULL REFERENCES vendas(id),
  produto_id INTEGER REFERENCES produtos(id),
  nome TEXT NOT NULL CHECK (length(trim(nome)) > 0),
  quantidade INTEGER NOT NULL CHECK (quantidade > 0),
  unitario_centavos INTEGER NOT NULL CHECK (unitario_centavos >= 0),
  baixar_estoque INTEGER NOT NULL CHECK (baixar_estoque IN (0,1)),
  CHECK (produto_id IS NOT NULL OR baixar_estoque = 0)
);
CREATE INDEX ix_item_venda ON itens_venda(venda_id);

CREATE TABLE movimentos (
  id INTEGER PRIMARY KEY,
  chave_operacao TEXT NOT NULL UNIQUE,
  produto_id INTEGER NOT NULL REFERENCES produtos(id),
  item_venda_id INTEGER UNIQUE REFERENCES itens_venda(id),
  delta INTEGER NOT NULL CHECK (delta <> 0),
  criado_em INTEGER NOT NULL,
  CHECK (item_venda_id IS NULL OR delta < 0)
);
CREATE INDEX ix_movimento_produto ON movimentos(produto_id, id DESC);

CREATE TABLE tickets (
  id INTEGER PRIMARY KEY,
  chave_origem TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL CHECK (tipo IN ('pedido','alteracao','venda','teste')),
  pedido_id INTEGER REFERENCES pedidos(id),
  alteracao_id INTEGER REFERENCES alteracoes(id),
  venda_id INTEGER REFERENCES vendas(id),
  copia_de INTEGER REFERENCES tickets(id),
  estado TEXT NOT NULL CHECK (estado IN
    ('aguarda_aprovacao','fila','enviando','enviado','simulado',
     'falhou','incerto','invalidado')),
  previa TEXT NOT NULL,
  escpos BLOB NOT NULL,
  transporte TEXT NOT NULL CHECK (transporte IN ('usb','tcp','simulador')),
  destino TEXT NOT NULL,
  erro TEXT,
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL,
  CHECK (
    (tipo = 'pedido' AND pedido_id IS NOT NULL AND venda_id IS NULL) OR
    (tipo = 'alteracao' AND pedido_id IS NOT NULL AND alteracao_id IS NOT NULL
      AND venda_id IS NULL) OR
    (tipo = 'venda' AND venda_id IS NOT NULL AND pedido_id IS NULL
      AND alteracao_id IS NULL) OR
    (tipo = 'teste' AND pedido_id IS NULL AND alteracao_id IS NULL
      AND venda_id IS NULL)
  )
);
CREATE INDEX ix_ticket_fila ON tickets(estado, id);
CREATE INDEX ix_ticket_pedido ON tickets(pedido_id, id DESC);
CREATE UNIQUE INDEX ux_ticket_original ON tickets(pedido_id)
  WHERE tipo = 'pedido' AND copia_de IS NULL AND alteracao_id IS NULL;
CREATE UNIQUE INDEX ux_ticket_mudanca ON tickets(alteracao_id)
  WHERE alteracao_id IS NOT NULL AND copia_de IS NULL;
CREATE UNIQUE INDEX ux_ticket_venda ON tickets(venda_id)
  WHERE tipo = 'venda' AND copia_de IS NULL;

PRAGMA user_version = 1;
COMMIT;
