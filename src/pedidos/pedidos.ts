import type Database from "better-sqlite3";
import { chaveProduto, registrarHistoricoAvulso, type Produto } from "../catalogo/produtos.js";
import type { PedidoExtraido } from "../ia/contrato.js";
import type { Resultado } from "../ia/interpretacao.js";
import { inserir } from "../impressao/tickets.js";
import { lerPedido } from "../ia/validar.js";

import { camposCliente, extrairTelefoneJid, identificarCliente, type DadosCliente } from "../whatsapp/telefone.js";

export { removerPedido } from "./limpeza.js";

type Banco = Database.Database;
type Mudanca = { id: number; tipo: string; diferencas_json: string };
type Pedido = { id: number; estado: string; atual_json: string; original_json: string };
type Anexo = { anexo_recebido: number; anexo_tipo: string };
type ProdutosAtivos = Map<string, Pick<Produto, "id" | "nome" | "preco_centavos"> | null>;

function mapaProdutosAtivos(db: Banco): ProdutosAtivos {
  const mapa: ProdutosAtivos = new Map();
  const produtos = db.prepare<[], Pick<Produto, "id" | "nome" | "preco_centavos">>(
    "SELECT id, nome, preco_centavos FROM produtos WHERE ativo = 1");
  for (const produto of produtos.iterate()) {
    const chave = chaveProduto(produto.nome);
    if (chave) mapa.set(chave, mapa.has(chave) ? null : produto);
  }
  return mapa;
}

function precificarItensPedido(itens: PedidoExtraido["itens"], mapa: ProdutosAtivos) {
  let total_estimado_centavos = 0;
  let qtd_avulsos = 0;
  const itensPrecificados = itens.map(item => {
    const p = mapa.get(chaveProduto(item.nome));
    if (!p) {
      qtd_avulsos++;
      return { ...item, avulso: true, produto_id: null, unitario_centavos: null, subtotal_centavos: null };
    }
    const subtotal_centavos = item.quantidade * p.preco_centavos;
    total_estimado_centavos += subtotal_centavos;
    return { ...item, avulso: false, produto_id: p.id, unitario_centavos: p.preco_centavos, subtotal_centavos };
  });
  return { itensPrecificados, total_estimado_centavos, tem_avulso: qtd_avulsos > 0, qtd_avulsos };
}

function registrarAvulsos(db: Banco, itens: PedidoExtraido["itens"], agora: number) {
  const mapa = mapaProdutosAtivos(db);
  for (const item of itens) {
    if (!mapa.get(chaveProduto(item.nome))) registrarHistoricoAvulso(db, item.nome, 0, null, agora);
  }
}

export function decidir(db: Banco, { sessao, ultimoId, interpretacao: r }: Resultado) {
  const agora = Date.now();
  const json = JSON.stringify(r.pedido);
  if (r.acao === "pedido_confirmado") {
    const s = db.prepare<[number], Anexo & { cliente_telefone: string; cliente_nome: string; conversa: string }>(
      `SELECT cliente_telefone,cliente_nome,conversa,anexo_pendente AS anexo_recebido,
        CASE WHEN anexo_pendente THEN anexo_tipo ELSE '' END AS anexo_tipo FROM sessoes WHERE id=?`).get(sessao)!;
    const telefoneCliente = s.cliente_telefone || extrairTelefoneJid(s.conversa);
    const pedido_id = Number(db.prepare(`INSERT INTO pedidos (sessao_id,lote_final_id,estado,confianca,
      resumo_curto,original_json,atual_json,criado_em,atualizado_em,cliente_telefone,cliente_nome_contato,
      anexo_recebido,anexo_tipo)
      VALUES (?,?,'confirmado',?,?,?,?,?,?,?,?,?,?)`).run(sessao, ultimoId, r.confianca, r.resumo_curto,
        json, json, agora, agora, telefoneCliente, s.cliente_nome, s.anexo_recebido, s.anexo_tipo).lastInsertRowid);
    if (s.anexo_recebido) db.prepare("UPDATE sessoes SET anexo_pendente=0 WHERE id=?").run(sessao);
    registrarAvulsos(db, r.pedido.itens, agora);
    const modo = db.prepare("SELECT modo_impressao FROM configuracao").pluck().get();
    inserir(db, { tipo: "pedido", id: pedido_id, ...r.pedido, telefone_cliente: telefoneCliente,
      nome_cliente: r.pedido.nome_cliente || s.cliente_nome }, "pedido/" + sessao + "/" + ultimoId,
      agora, null, modo === "automatico" ? "fila" : "aguarda_aprovacao");
    return { pedido_id, estado: "confirmado" };
  }
  if (r.acao !== "alteracao_pos_pedido" && r.acao !== "cancelamento_pos_pedido") return;
  const pedido = db.prepare<[number], Pedido>(
    "SELECT * FROM pedidos WHERE sessao_id=? ORDER BY id DESC LIMIT 1").get(sessao);
  if (!pedido || pedido.estado === "cancelado") throw new Error("Confira a referência do pedido.");
  const estado = r.acao === "alteracao_pos_pedido" ? "alterado" : "cancelado";
  if (estado === "alterado") registrarAvulsos(db, r.pedido.itens, agora);
  const alerta_id = Number(db.prepare(`INSERT INTO alteracoes (pedido_id,lote_final_id,tipo,aviso_operador,
    diferencas_json,resultado_json,criada_em) VALUES (?,?,?,?,?,?,?)`).run(pedido.id, ultimoId, r.acao,
      r.alteracao.aviso_operador, JSON.stringify(r.alteracao.diferencas), JSON.stringify(r), agora).lastInsertRowid);
  db.prepare("UPDATE pedidos SET estado=?, atual_json=?, resumo_curto=?, atualizado_em=? WHERE id=?")
    .run(estado, estado === "cancelado" ? pedido.atual_json : json, r.resumo_curto, agora, pedido.id);
  // Uma cópia solicitada antes da mudança ainda não recebeu a confirmação de versão histórica.
  db.prepare(`UPDATE tickets SET estado='invalidado', atualizado_em=?
    WHERE pedido_id=? AND copia_de IS NOT NULL AND estado='fila'`).run(agora, pedido.id);
  reconciliar(db, pedido.id);
  return { pedido_id: pedido.id, estado, alerta_id };
}

// Executar na mesma transação da decisão ou da resolução do transporte.
export function reconciliar(db: Banco, id: number) {
  const base = db.prepare<[number], { estado: string; versao: number }>(`
    SELECT estado, coalesce(alteracao_id,0) versao FROM tickets WHERE pedido_id=? AND tipo='pedido'
    ORDER BY (estado IN ('enviado','simulado')) DESC, id DESC LIMIT 1`).get(id);
  if (!base) throw new Error("Pedido sem ticket de origem.");
  if (["incerto", "enviando"].includes(base.estado)) return;
  const pendentes = db.prepare<[number, number], Mudanca>(`SELECT id,tipo,diferencas_json FROM alteracoes a
    WHERE pedido_id=? AND id>? AND NOT EXISTS (SELECT 1 FROM tickets WHERE alteracao_id=a.id AND copia_de IS NULL)
    ORDER BY id`).all(id, base.versao);
  const ultima = pendentes.at(-1);
  if (!ultima) return;
  const agora = Date.now();
  if (["enviado", "simulado"].includes(base.estado)) {
    for (const a of pendentes) {
      inserir(db, { tipo: "alteracao", pedido_id: id, cancelamento: a.tipo === "cancelamento_pos_pedido",
        diferencas: JSON.parse(a.diferencas_json) }, "alteracao/" + a.id, agora, a.id);
    }
    return;
  }
  db.prepare(`UPDATE tickets SET estado='invalidado', erro=NULL, atualizado_em=? WHERE pedido_id=?
    AND tipo='pedido' AND estado IN ('aguarda_aprovacao','fila','falhou')`).run(agora, id);
  if (ultima.tipo === "cancelamento_pos_pedido") return;
  const atual = db.prepare<[number], DadosCliente & { atual_json: string }>(`
    SELECT p.atual_json,${camposCliente} FROM pedidos p JOIN sessoes s ON s.id=p.sessao_id WHERE p.id=?`).get(id)!;
  const pedido = lerPedido(JSON.parse(atual.atual_json));
  const cliente = identificarCliente(atual);
  inserir(db, { tipo: "pedido", id, ...pedido, telefone_cliente: cliente.telefone_cliente,
    nome_cliente: pedido.nome_cliente || cliente.nome_contato },
    "alteracao/" + ultima.id, agora, ultima.id, "aguarda_aprovacao");
}

function comAnexo<T extends Anexo>({ anexo_recebido, ...linha }: T) {
  return { ...linha, anexo_recebido: Boolean(anexo_recebido) };
}

function resumoPrecos(json: string, mapa: ProdutosAtivos) {
  try {
    const atual: PedidoExtraido = JSON.parse(json);
    const { itensPrecificados, ...resumo } = precificarItensPedido(atual.itens, mapa);
    return resumo;
  } catch {
    return { total_estimado_centavos: 0, tem_avulso: false, qtd_avulsos: 0 };
  }
}

export function listarPedidos(db: Banco) {
  const mapa = mapaProdutosAtivos(db);
  return db.prepare<[], DadosCliente & Anexo & {
    id: number; estado: string; resumo_curto: string; criado_em: number; atual_json: string; pagamento: string;
    venda_id: number | null; ticket_id: number | null; impressao: string | null; tipo: string | null; versao: number | null;
  }>(`SELECT ${camposCliente},p.id,p.estado,p.resumo_curto,p.criado_em,
    p.atual_json,p.anexo_recebido,p.anexo_tipo,
    coalesce(json_extract(p.atual_json, '$.pagamento'), '') AS pagamento,
    v.id venda_id,t.id ticket_id,
    t.estado impressao,t.tipo, (SELECT max(id) FROM alteracoes WHERE pedido_id=p.id) versao
    FROM pedidos p JOIN sessoes s ON s.id=p.sessao_id LEFT JOIN vendas v ON v.pedido_id=p.id
    LEFT JOIN tickets t ON t.id=(SELECT max(id) FROM tickets WHERE pedido_id=p.id)
    ORDER BY p.id DESC LIMIT 30`).all().map(({ telefone, nomeCliente, nomeContato, atual_json, ...linha }) => ({
      ...comAnexo(linha), ...resumoPrecos(atual_json, mapa),
      nome_cliente: nomeCliente ?? "", ...identificarCliente({ telefone, nomeCliente, nomeContato })
    }));
}

export function alteracoes(db: Banco, pedido?: number) {
  const filtro = pedido ? "pedido_id=?" : "vista_em IS NULL";
  return db.prepare<number[], Mudanca & { resultado_json: string }>(
    "SELECT * FROM alteracoes WHERE " + filtro + " ORDER BY id").all(...(pedido ? [pedido] : []))
    .map(({ diferencas_json, resultado_json, ...linha }) => ({
      ...linha, diferencas: JSON.parse(diferencas_json), ...(pedido ? { resultado: JSON.parse(resultado_json) } : {})
    }));
}

export function detalhe(db: Banco, id: number) {
  const linha = db.prepare<[number], Pedido & DadosCliente & Anexo & {
    cliente_telefone: string; cliente_nome_contato: string; venda_id: number | null;
  }>(`SELECT p.*, ${camposCliente}, v.id venda_id FROM pedidos p JOIN sessoes s ON s.id=p.sessao_id
    LEFT JOIN vendas v ON p.id=v.pedido_id WHERE p.id=?`).get(id);
  if (!linha) return;
  const { original_json, atual_json, telefone, nomeCliente, nomeContato, cliente_telefone, cliente_nome_contato, ...pedido } = linha;
  const tickets = db.prepare(`SELECT id,tipo,estado,copia_de,alteracao_id,erro FROM tickets
    WHERE pedido_id=? ORDER BY id DESC`).all(id);
  const atual: PedidoExtraido = JSON.parse(atual_json);
  const { itensPrecificados, ...resumo } = precificarItensPedido(atual.itens ?? [], mapaProdutosAtivos(db));
  return { ...comAnexo(pedido), ...resumo, ...identificarCliente({ telefone, nomeCliente, nomeContato }),
    original: JSON.parse(original_json), atual: { ...atual, itens: itensPrecificados },
    alteracoes: alteracoes(db, id), tickets };
}
