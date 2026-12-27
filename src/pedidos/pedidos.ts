import type Database from "better-sqlite3";
import type { Resultado } from "../ia/interpretacao.js";
import { inserir } from "../impressao/tickets.js";
import { lerPedido } from "../ia/validar.js";

import { camposCliente, extrairTelefoneJid, identificarCliente, type DadosCliente } from "../whatsapp/telefone.js";

type Banco = Database.Database;
type Mudanca = { id: number; tipo: string; diferencas_json: string };
type Pedido = { id: number; estado: string; atual_json: string; original_json: string };

export function decidir(db: Banco, { sessao, ultimoId, interpretacao: r }: Resultado) {
  const agora = Date.now();
  const json = JSON.stringify(r.pedido);
  if (r.acao === "pedido_confirmado") {
    const s = db.prepare<[number], { cliente_telefone: string; cliente_nome: string; conversa: string }>(
      "SELECT cliente_telefone,cliente_nome,conversa FROM sessoes WHERE id=?").get(sessao)!;
    const telefoneCliente = s.cliente_telefone || extrairTelefoneJid(s.conversa);
    const pedido_id = Number(db.prepare(`INSERT INTO pedidos (sessao_id,lote_final_id,estado,confianca,
      resumo_curto,original_json,atual_json,criado_em,atualizado_em,cliente_telefone,cliente_nome_contato)
      VALUES (?,?,'confirmado',?,?,?,?,?,?,?,?)`).run(sessao, ultimoId, r.confianca, r.resumo_curto,
        json, json, agora, agora, telefoneCliente, s.cliente_nome).lastInsertRowid);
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

export function listarPedidos(db: Banco) {
  return db.prepare<[], DadosCliente>(`SELECT ${camposCliente},p.id,p.estado,p.resumo_curto,p.criado_em,
    coalesce(json_extract(p.atual_json, '$.pagamento'), '') AS pagamento,
    v.id venda_id,t.id ticket_id,
    t.estado impressao,t.tipo, (SELECT max(id) FROM alteracoes WHERE pedido_id=p.id) versao
    FROM pedidos p JOIN sessoes s ON s.id=p.sessao_id LEFT JOIN vendas v ON v.pedido_id=p.id
    LEFT JOIN tickets t ON t.id=(SELECT max(id) FROM tickets WHERE pedido_id=p.id)
    ORDER BY p.id DESC LIMIT 30`).all().map(({ telefone, nomeCliente, nomeContato, ...linha }) => ({
      ...linha, nome_cliente: nomeCliente ?? "", ...identificarCliente({ telefone, nomeCliente, nomeContato })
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
  const linha = db.prepare<[number], Pedido & DadosCliente & {
    cliente_telefone: string; cliente_nome_contato: string;
  }>(`SELECT p.*, ${camposCliente}, v.id venda_id FROM pedidos p JOIN sessoes s ON s.id=p.sessao_id
    LEFT JOIN vendas v ON p.id=v.pedido_id WHERE p.id=?`).get(id);
  if (!linha) return;
  const { original_json, atual_json, telefone, nomeCliente, nomeContato, cliente_telefone, cliente_nome_contato, ...pedido } = linha;
  const tickets = db.prepare(`SELECT id,tipo,estado,copia_de,alteracao_id,erro FROM tickets
    WHERE pedido_id=? ORDER BY id DESC`).all(id);
  return { ...pedido, ...identificarCliente({ telefone, nomeCliente, nomeContato }), original: JSON.parse(original_json), atual: JSON.parse(atual_json),
    alteracoes: alteracoes(db, id), tickets };
}
