import { camposCliente, comCliente, type DadosCliente } from "../whatsapp/telefone.js";
import type Database from "better-sqlite3";
import { renderizar, type Conteudo, type Formato } from "./escpos.js";
import type { Trabalho } from "./transportes.js";

type Venda = Extract<Conteudo, { tipo: "venda" }>;
type Config = Formato & Pick<Trabalho, "transporte" | "destino">;

export function inserir(db: Database.Database, dados: Conteudo, chave: string, agora: number,
                        alteracao: number | null = null, estado = "fila") {
  const config = db.prepare<[], Config>(`SELECT nome_loja, cabecalho, rodape, largura_mm, codificacao,
    corte, transporte, destino FROM configuracao WHERE id = 1`).get()!;
  const { previa, escpos } = renderizar(config, dados);
  return Number(db.prepare(`INSERT INTO tickets (chave_origem, tipo, venda_id, pedido_id, alteracao_id, estado, previa, escpos,
    transporte, destino, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(chave, dados.tipo, dados.tipo === "venda" ? dados.id : null,
      dados.tipo === "pedido" ? dados.id : dados.tipo === "alteracao" ? dados.pedido_id : null,
      alteracao, estado, JSON.stringify(previa), escpos,
      config.transporte, config.destino, agora, agora).lastInsertRowid);
}

export function comprovante(db: Database.Database, venda: Omit<Venda, "tipo" | "itens">, agora: number) {
  const itens = db.prepare<[number], Venda["itens"][number]>(
    "SELECT nome, quantidade, unitario_centavos FROM itens_venda WHERE venda_id = ? ORDER BY id").all(venda.id);
  return inserir(db, { ...venda, tipo: "venda", itens }, "venda/" + venda.id, agora);
}

export function teste(db: Database.Database, chave: string) {
  return db.transaction(() => {
    const origem = "teste/" + chave;
    const existente = db.prepare<[string], { id: number }>("SELECT id FROM tickets WHERE chave_origem = ?").get(origem);
    return existente?.id ?? inserir(db, { tipo: "teste" }, origem, Date.now());
  }).immediate();
}

const campos = `t.id,t.copia_de,t.tipo,t.venda_id,t.pedido_id,t.alteracao_id,t.transporte,t.estado,t.erro,t.criado_em,
  ${camposCliente}`;
const origem = " FROM tickets t LEFT JOIN pedidos p ON p.id=t.pedido_id LEFT JOIN sessoes s ON s.id=p.sessao_id";

export function recentes(db: Database.Database) {
  return db.prepare<[], DadosCliente>("SELECT " + campos + origem + " ORDER BY t.id DESC LIMIT 30").all().map(comCliente);
}

export function consultar(db: Database.Database, id: number) {
  const linha = db.prepare<[number], DadosCliente & { previa: string }>(
    "SELECT " + campos + ", t.previa" + origem + " WHERE t.id = ?").get(id);
  return linha && { ...comCliente(linha), previa: JSON.parse(linha.previa) };
}
