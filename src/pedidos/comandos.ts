import type Database from "better-sqlite3";
import { textoSeguro } from "../impressao/escpos.js";
import { reconciliar } from "./pedidos.js";

export class ErroPedido extends Error {
  constructor(readonly status: 400 | 404 | 409 = 409) {
    super(status === 409 ? "A situação do ticket mudou. Confira a impressão." :
      status === 404 ? "Registro não encontrado." : "Confira os dados enviados.");
  }
}

export function corpo(valor: unknown, campo?: string): unknown {
  if (!valor || typeof valor !== "object" || Array.isArray(valor) ||
      Object.keys(valor).length !== Number(!!campo) || (campo && !Object.hasOwn(valor, campo))) {
    throw new ErroPedido(400);
  }
  return campo ? (valor as Record<string, unknown>)[campo] : undefined;
}

const colunas = "id,pedido_id,estado,copia_de";
type Ticket = { id: number; pedido_id: number | null; estado: string; copia_de: number | null };
export function comando(db: Database.Database, id: number, acao: string, dados: unknown) {
  return db.transaction(() => {
    const t = db.prepare<[number], Ticket>("SELECT " + colunas + " FROM tickets WHERE id=?").get(id);
    if (!t) throw new ErroPedido(404);
    const agora = Date.now();
    if (acao === "reimprimir") {
      const chave = corpo(dados, "chave_operacao");
      if (typeof chave !== "string" || !/^[\w./-]{1,128}$/.test(chave) ||
          (!textoSeguro(chave) && !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(chave))) {
        throw new ErroPedido(400);
      }
      const origem = "copia/" + chave;
      const copia = db.prepare<[string], Ticket>("SELECT " + colunas + " FROM tickets WHERE chave_origem=?").get(origem);
      if (copia) {
        if (copia.copia_de !== id) throw new ErroPedido();
        return copia;
      }
      if (!["enviado", "simulado", "falhou"].includes(t.estado) ||
          db.prepare(`SELECT 1 FROM tickets WHERE (pedido_id=? OR copia_de=?)
            AND estado IN ('fila','enviando','incerto')`).get(t.pedido_id, id)) throw new ErroPedido();
      return db.prepare<[string, number, number, number], Ticket>(`INSERT INTO tickets
        (chave_origem,tipo,pedido_id,alteracao_id,venda_id,copia_de,estado,previa,escpos,
         transporte,destino,criado_em,atualizado_em)
        SELECT ?,tipo,pedido_id,alteracao_id,venda_id,id,'fila',previa,escpos,transporte,destino,?,?
        FROM tickets WHERE id=? RETURNING ${colunas}`).get(origem, agora, agora, id)!;
    }
    const conferir = acao === "conferir";
    const saiu = corpo(dados, conferir ? "saiu" : undefined);
    if (conferir && typeof saiu !== "boolean") throw new ErroPedido(400);
    if (t.estado !== (conferir ? "incerto" : "aguarda_aprovacao")) throw new ErroPedido();
    const estado = conferir ? (saiu ? "enviado" : "falhou") : "fila";
    db.prepare("UPDATE tickets SET estado=?,erro=NULL,atualizado_em=? WHERE id=?").run(estado, agora, id);
    if (conferir && t.pedido_id) reconciliar(db, t.pedido_id);
    return db.prepare<[number], Ticket>("SELECT " + colunas + " FROM tickets WHERE id=?").get(id)!;
  }).immediate();
}
