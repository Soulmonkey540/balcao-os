import type Database from "better-sqlite3";
import type { Log } from "../logs.js";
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

export function chaveProduto(nome: string): string {
  return nome.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function publico(produto: Produto) {
  return { ...produto, ativo: Boolean(produto.ativo) };
}

const colunas = "id, nome, codigo, preco_centavos, estoque, estoque_minimo, ativo";

export function alternarDisponibilidade(db: Database.Database, id: number, dados: unknown, log?: Log) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
      (Object.getPrototypeOf(dados) !== Object.prototype && Object.getPrototypeOf(dados) !== null) ||
      Reflect.ownKeys(dados).some(k => k !== "ativo")) throw new ErroCatalogo(400);
  const definir = "ativo" in dados;
  const ativo = definir ? dados.ativo : undefined;
  if (definir && typeof ativo !== "boolean") throw new ErroCatalogo(400);
  const resultado = db.transaction(() => {
    const anterior = db.prepare<[number], { ativo: number }>("SELECT ativo FROM produtos WHERE id = ?").get(id);
    if (!anterior) throw new ErroCatalogo(404, "Produto não encontrado.");
    const novoAtivo = ativo === undefined ? 1 - anterior.ativo : Number(ativo);
    const atualizado = db.prepare<[number, number], Produto>(
      `UPDATE produtos SET ativo = ? WHERE id = ? RETURNING ${colunas}`).get(novoAtivo, id)!;
    return { produto: publico(atualizado), mudou: anterior.ativo !== novoAtivo };
  }).immediate();
  if (resultado.mudou) log?.("produto_disponibilidade_alterada");
  return resultado;
}

export function registrarHistoricoAvulso(db: Database.Database, nomeBruto: string, precoCentavos: number,
                                         produtoId: number | null, agora = Date.now()): void {
  const nome = nomeBruto.trim();
  const norm = chaveProduto(nome);
  if (!nome || !norm) return;
  db.prepare(`INSERT INTO itens_avulsos_historico
    (nome, nome_normalizado, ultimo_preco_centavos, ocorrencias, produto_id, criado_em, atualizado_em)
    VALUES (?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(nome_normalizado) DO UPDATE SET
      nome = excluded.nome,
      ultimo_preco_centavos = CASE WHEN excluded.ultimo_preco_centavos > 0
        THEN excluded.ultimo_preco_centavos ELSE ultimo_preco_centavos END,
      ocorrencias = ocorrencias + 1,
      produto_id = coalesce(excluded.produto_id, produto_id),
      atualizado_em = excluded.atualizado_em`).run(nome, norm, precoCentavos, produtoId, agora, agora);
}

export function listarAvulsosHistorico(db: Database.Database) {
  return db.prepare<[], {
    id: number; nome: string; nome_normalizado: string; ultimo_preco_centavos: number;
    ocorrencias: number; produto_id: number | null; criado_em: number; atualizado_em: number;
  }>(`SELECT id, nome, nome_normalizado, ultimo_preco_centavos, ocorrencias, produto_id, criado_em, atualizado_em
    FROM itens_avulsos_historico ORDER BY atualizado_em DESC, id DESC LIMIT 100`).all();
}

export function listar(db: Database.Database, busca: unknown = "", ativos: unknown = "1") {
  if (typeof busca !== "string" || (ativos !== "0" && ativos !== "1")) throw new ErroCatalogo();
  const termo = normalizar(busca.trim());
  const filtro = ativos === "1" ? "WHERE ativo = 1" : "";
  const produtos = db.prepare<[], Produto>(
    `SELECT ${colunas} FROM produtos ${filtro} ORDER BY nome COLLATE NOCASE, id`
  ).iterate();
  const resultado = [];
  for (const p of produtos) {
    if (!termo || normalizar(p.nome).includes(termo) || normalizar(p.codigo ?? "").includes(termo)) {
      resultado.push(publico(p));
    }
  }
  return resultado;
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
