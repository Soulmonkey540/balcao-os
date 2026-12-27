import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

export class ErroCatalogo extends Error {
  constructor(readonly status: 400 | 404 | 409 = 400, mensagem = "Confira os dados do catálogo.") {
    super(mensagem);
  }
}

export function validarCampos(dados: unknown, campos: string[]): asserts dados is Record<string, unknown> {
  if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
      !Object.keys(dados).length || Object.keys(dados).some(campo => !campos.includes(campo))) {
    throw new ErroCatalogo();
  }
}

export function registrarMovimento(db: Database.Database, id: number, delta: number, chave = "ajuste/" + randomUUID()) {
  db.prepare("INSERT INTO movimentos (produto_id, delta, chave_operacao, criado_em) VALUES (?, ?, ?, ?)")
    .run(id, delta, chave, Date.now());
}

export function movimentar(db: Database.Database, id: number, dados: unknown) {
  validarCampos(dados, ["delta", "chave_operacao"]);
  const { delta, chave_operacao: chave } = dados;
  if (typeof delta !== "number" || !Number.isSafeInteger(delta) || !delta ||
      typeof chave !== "string" || !chave.trim() || chave.length > 128 || chave !== chave.trim()) {
    throw new ErroCatalogo();
  }
  return db.transaction(() => {
    const produto = db.prepare<[number], { estoque: number; ativo: number }>(
      "SELECT estoque, ativo FROM produtos WHERE id = ?").get(id);
    if (!produto) throw new ErroCatalogo(404, "Produto não encontrado.");
    const anterior = db.prepare<[string], { produto_id: number; delta: number }>(
      "SELECT produto_id, delta FROM movimentos WHERE chave_operacao = ?").get(chave);
    if (anterior) {
      if (anterior.produto_id !== id || anterior.delta !== delta) {
        throw new ErroCatalogo(409, "Chave já utilizada em outro movimento.");
      }
      return { estoque: produto.estoque, novo: false };
    }
    if (!produto.ativo) throw new ErroCatalogo(409, "Produto desativado.");
    const estoque = produto.estoque + delta;
    if (estoque < 0) throw new ErroCatalogo(409, "Estoque insuficiente.");
    if (!Number.isSafeInteger(estoque)) throw new ErroCatalogo();
    db.prepare("UPDATE produtos SET estoque = ? WHERE id = ?").run(estoque, id);
    registrarMovimento(db, id, delta, chave);
    return { estoque, novo: true };
  }).immediate();
}
