import { camposCliente, comCliente, type DadosCliente } from "../whatsapp/telefone.js";
import type Database from "better-sqlite3";
import { renderizar, type Conteudo, type Formato } from "./escpos.js";
import type { Trabalho } from "./transportes.js";

type Venda = Extract<Conteudo, { tipo: "venda" }>;
type Config = Formato & Pick<Trabalho, "transporte" | "destino">;

export function inserir(db: Database.Database, dados: Conteudo, chave: string, agora: number,
                        alteracao: number | null = null, estado = "fila") {
  const config = db.prepare<[], Config>(`SELECT nome_loja, cabecalho, rodape, largura_mm, codificacao,
    corte, remover_acentos, linhas_extras, transporte, destino FROM configuracao WHERE id = 1`).get()!;
  const { previa, escpos } = renderizar(config, dados);
  return Number(db.prepare(`INSERT INTO tickets (chave_origem, tipo, venda_id, pedido_id, alteracao_id, estado, previa, escpos,
    transporte, destino, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(chave, dados.tipo === "fechamento" ? "teste" : dados.tipo, dados.tipo === "venda" ? dados.id : null,
      dados.tipo === "pedido" ? dados.id : dados.tipo === "alteracao" ? dados.pedido_id : null,
      dados.tipo === "fechamento" ? null : alteracao, estado, JSON.stringify(previa), escpos,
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

export class ErroFechamento extends Error {
  constructor(readonly status: 400, mensagem: string) { super(mensagem); }
}

const dois = (n: number) => String(n).padStart(2, "0");
function dataLocal(data: Date): string {
  return [String(data.getFullYear()).padStart(4, "0"), dois(data.getMonth() + 1), dois(data.getDate())].join("-");
}

export function fechamentoCaixa(db: Database.Database, chave: string, dia?: unknown, agora = Date.now()) {
  const atual = new Date(agora);
  const data = dia === undefined ? dataLocal(atual) : dia;
  if (typeof data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new ErroFechamento(400, "Data inválida.");
  const meiaNoite = new Date(data + "T00:00:00");
  if (dataLocal(meiaNoite) !== data) throw new ErroFechamento(400, "Data inválida.");
  const inicio = meiaNoite.getTime();
  const fim = meiaNoite.setHours(24, 0, 0, 0);
  return db.transaction(() => {
    const origem = "fechamento/" + chave;
    const existente = db.prepare<[string], { id: number }>("SELECT id FROM tickets WHERE chave_origem = ?").get(origem);
    if (existente) return { ticket_id: existente.id, novo: false };
    type Grupo = { pagamento: string; quantidade: number; total_centavos: number };
    const grupos = db.prepare<[number, number], Grupo>(`SELECT pagamento, count(*) AS quantidade,
      sum(total_centavos) AS total_centavos FROM vendas WHERE criada_em >= ? AND criada_em < ?
      GROUP BY pagamento ORDER BY pagamento`).all(inicio, fim);
    const pedidos = db.prepare<[number, number], { quantidade: number }>(`SELECT count(*) AS quantidade FROM pedidos
      WHERE criado_em >= ? AND criado_em < ? AND estado <> 'cancelado'`).get(inicio, fim)!;
    const outros_detalhe: { pagamento: string; total_centavos: number }[] = [];
    const resumo = {
      dia: data, horario: dois(atual.getHours()) + ":" + dois(atual.getMinutes()),
      quantidade_pedidos: pedidos.quantidade, quantidade_vendas: 0, total_centavos: 0,
      pix_centavos: 0, dinheiro_centavos: 0, cartao_centavos: 0, outros_centavos: 0, outros_detalhe
    };
    for (const { pagamento, quantidade, total_centavos } of grupos) {
      resumo.quantidade_vendas += quantidade;
      resumo.total_centavos += total_centavos;
      const forma = pagamento.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
      if (forma === "pix") resumo.pix_centavos += total_centavos;
      else if (forma === "dinheiro") resumo.dinheiro_centavos += total_centavos;
      else if (/cartao|debito|credito/.test(forma)) resumo.cartao_centavos += total_centavos;
      else {
        resumo.outros_centavos += total_centavos;
        outros_detalhe.push({ pagamento, total_centavos });
      }
    }
    return { ticket_id: inserir(db, { tipo: "fechamento", ...resumo }, origem, agora), novo: true };
  }).immediate();
}

const campos = `t.id,t.copia_de,
  CASE WHEN t.tipo <> 'teste' THEN t.tipo
    WHEN t.chave_origem LIKE 'fechamento/%' THEN 'fechamento'
    WHEN t.copia_de IS NOT NULL AND EXISTS (
      WITH RECURSIVE origem(id) AS (
        SELECT t.copia_de UNION
        SELECT o.copia_de FROM tickets o JOIN origem ON o.id = origem.id WHERE o.copia_de IS NOT NULL
      )
      SELECT 1 FROM origem JOIN tickets o ON o.id = origem.id WHERE o.chave_origem LIKE 'fechamento/%'
    )
    THEN 'fechamento' ELSE t.tipo END AS tipo,
  t.venda_id,t.pedido_id,t.alteracao_id,t.transporte,t.estado,t.erro,t.criado_em,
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
