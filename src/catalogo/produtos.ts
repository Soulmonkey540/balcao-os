import type Database from "better-sqlite3";
import { ErroCatalogo, registrarMovimento, validarCampos } from "./estoque.js";

export interface Produto {
  id: number;
  nome: string;
  codigo: string | null;
  preco_centavos: number;
  estoque: number;
  estoque_minimo: number;
  ativo: number;
}

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function publico(produto: Produto) {
  return { ...produto, ativo: Boolean(produto.ativo) };
}

const colunas = "id, nome, codigo, preco_centavos, estoque, estoque_minimo, ativo";

export function listar(db: Database.Database, busca: unknown = "", ativos: unknown = "1") {
  if (typeof busca !== "string" || (ativos !== "0" && ativos !== "1")) throw new ErroCatalogo();
  const termo = normalizar(busca.trim());
  const produtos = db.prepare<[number], Produto>(
    `SELECT ${colunas} FROM produtos WHERE ativo >= ? ORDER BY nome COLLATE NOCASE, id`
  ).all(Number(ativos));
  return produtos.filter(p => normalizar(p.nome).includes(termo) ||
    normalizar(p.codigo ?? "").includes(termo)).map(publico);
}

function inteiro(valor: unknown): number {
  if (typeof valor !== "number" || !Number.isSafeInteger(valor) || valor < 0) throw new ErroCatalogo();
  return valor;
}

function texto(valor: unknown): string {
  if (typeof valor !== "string" || /[\u0000-\u001f\u007f]/.test(valor)) throw new ErroCatalogo();
  return valor.trim();
}

export function salvar(db: Database.Database, dados: unknown, id?: number) {
  const campos = ["nome", "codigo", "preco_centavos", "estoque", "estoque_minimo"];
  if (id !== undefined) campos.push("ativo");
  validarCampos(dados, campos);
  return db.transaction(() => {
    const anterior = id === undefined ? undefined :
      db.prepare<[number], Produto>(`SELECT ${colunas} FROM produtos WHERE id = ?`).get(id);
    if (id !== undefined && !anterior) throw new ErroCatalogo(404, "Produto não encontrado.");
    const valores: Record<string, unknown> = {
      estoque: 0, estoque_minimo: 0, codigo: null,
      ...anterior, ...dados
    };
    const nome = texto(valores.nome);
    const codigo = valores.codigo === null ? null : texto(valores.codigo) || null;
    const preco = inteiro(valores.preco_centavos);
    const estoque = inteiro(valores.estoque);
    const minimo = inteiro(valores.estoque_minimo);
    if (!nome || ("ativo" in dados && dados.ativo !== false)) throw new ErroCatalogo();
    if (anterior && !anterior.ativo) throw new ErroCatalogo(409, "Produto desativado.");
    if (codigo && db.prepare("SELECT 1 FROM produtos WHERE codigo = ? AND id <> ?").get(codigo, id ?? 0)) {
      throw new ErroCatalogo(409, "Código já cadastrado.");
    }
    const ativo = dados.ativo === false ? 0 : 1;
    const produto = anterior
      ? db.prepare<unknown[], Produto>(`UPDATE produtos SET nome = ?, codigo = ?, preco_centavos = ?,
          estoque = ?, estoque_minimo = ?, ativo = ? WHERE id = ? RETURNING ${colunas}`)
          .get(nome, codigo, preco, estoque, minimo, ativo, anterior.id)
      : db.prepare<unknown[], Produto>(`INSERT INTO produtos (nome, codigo, preco_centavos, estoque, estoque_minimo)
          VALUES (?, ?, ?, ?, ?) RETURNING ${colunas}`).get(nome, codigo, preco, estoque, minimo);
    if (!produto) throw new Error("Falha ao gravar produto.");
    const delta = estoque - (anterior?.estoque ?? 0);
    if (delta) registrarMovimento(db, produto.id, delta);
    return { produto: publico(produto), delta };
  }).immediate();
}
