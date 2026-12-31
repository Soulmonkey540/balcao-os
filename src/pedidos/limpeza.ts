import type Database from "better-sqlite3";
import type { Eventos } from "../http/eventos.js";
import type { Log } from "../logs.js";
import { ErroPedido } from "./comandos.js";

export type CriterioLimpeza = (
  | { modo: "dias"; dias: number }
  | { modo: "concluidos"; dias?: number }
) & { incluir_aguarda_aprovacao?: boolean };

function parametros(dados: unknown, agora: number) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
      Object.keys(dados).some(k => !["modo", "dias", "incluir_aguarda_aprovacao"].includes(k))) {
    throw new ErroPedido(400);
  }
  const { modo, dias = 0, incluir_aguarda_aprovacao = false } = dados as Record<string, unknown>;
  if ((modo !== "dias" && modo !== "concluidos") || typeof incluir_aguarda_aprovacao !== "boolean" ||
      typeof dias !== "number" || !Number.isSafeInteger(dias) || dias < (modo === "dias" ? 1 : 0) || dias > 3650) {
    throw new ErroPedido(400);
  }
  return {
    corte: dias ? agora - dias * 86_400_000 : null,
    incluir: Number(modo === "dias" && incluir_aguarda_aprovacao),
    concluidos: Number(modo === "concluidos")
  };
}

const selecao = `WITH candidatos AS (
  SELECT p.id, p.estado, EXISTS (SELECT 1 FROM tickets t WHERE t.pedido_id=p.id
    AND t.estado='aguarda_aprovacao') AS pendente
  FROM pedidos p WHERE (@corte IS NULL OR p.criado_em < @corte)
    AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.pedido_id=p.id AND t.estado IN ('fila','enviando','incerto'))
), elegiveis AS (
  SELECT p.id FROM candidatos p WHERE (@incluir OR NOT p.pendente)
    AND NOT EXISTS (SELECT 1 FROM alteracoes a WHERE a.pedido_id=p.id AND a.vista_em IS NULL)
    AND (NOT @concluidos OR (
      NOT EXISTS (SELECT 1 FROM tickets t WHERE t.pedido_id=p.id AND t.estado='falhou')
      AND (p.estado='cancelado' OR EXISTS (SELECT 1 FROM tickets t WHERE t.pedido_id=p.id
        AND t.estado IN ('enviado','simulado')))
    ))
)`;

const vinculados = `(pedido_id IN (SELECT id FROM elegiveis)
  OR alteracao_id IN (SELECT id FROM alteracoes WHERE pedido_id IN (SELECT id FROM elegiveis)))`;

interface Previa {
  total_pedidos: number;
  tickets_afetados: number;
  alteracoes_afetadas: number;
  vendas_desvinculadas: number;
  aguarda_aprovacao_ignorados: number;
}

export function preverLimpezaPedidos(db: Database.Database, dados: unknown, agora = Date.now()): Previa {
  const filtro = parametros(dados, agora);
  return db.prepare<typeof filtro, Previa>(`${selecao} SELECT
    (SELECT count(*) FROM elegiveis) AS total_pedidos,
    (SELECT count(*) FROM tickets WHERE ${vinculados}) AS tickets_afetados,
    (SELECT count(*) FROM alteracoes WHERE pedido_id IN (SELECT id FROM elegiveis)) AS alteracoes_afetadas,
    (SELECT count(*) FROM vendas WHERE pedido_id IN (SELECT id FROM elegiveis)) AS vendas_desvinculadas,
    (SELECT count(*) FROM candidatos WHERE pendente AND NOT @incluir) AS aguarda_aprovacao_ignorados`
  ).get(filtro)!;
}

export function limparPedidosAntigos(db: Database.Database, dados: unknown, log?: Log, agora = Date.now()) {
  const filtro = parametros(dados, agora);
  const resultado = db.transaction(() => {
    const ids = db.prepare<typeof filtro, number>(`${selecao} SELECT id FROM elegiveis`).pluck().all(filtro);
    const lote = "WITH elegiveis AS (SELECT value AS id FROM json_each(?))";
    const desvincular = db.prepare(`${lote} UPDATE vendas SET pedido_id=NULL WHERE pedido_id IN (SELECT id FROM elegiveis)`);
    const folhas = db.prepare(`${lote} DELETE FROM tickets WHERE ${vinculados}
      AND id NOT IN (SELECT copia_de FROM tickets WHERE copia_de IS NOT NULL)`);
    const restantes = db.prepare(`${lote} SELECT 1 FROM tickets WHERE ${vinculados} LIMIT 1`);
    const alteracoes = db.prepare(`${lote} DELETE FROM alteracoes WHERE pedido_id IN (SELECT id FROM elegiveis)`);
    const pedidos = db.prepare(`${lote} DELETE FROM pedidos WHERE id IN (SELECT id FROM elegiveis)`);
    const totais = { removidos: 0, tickets_removidos: 0, alteracoes_removidas: 0, vendas_desvinculadas: 0 };
    for (let i = 0; i < ids.length; i += 500) {
      const grupo = JSON.stringify(ids.slice(i, i + 500));
      totais.vendas_desvinculadas += desvincular.run(grupo).changes;
      for (;;) {
        const { changes } = folhas.run(grupo);
        if (!changes) break;
        totais.tickets_removidos += changes;
      }
      if (restantes.get(grupo)) throw new ErroPedido(409);
      totais.alteracoes_removidas += alteracoes.run(grupo).changes;
      totais.removidos += pedidos.run(grupo).changes;
    }
    return totais;
  }).immediate();
  if (resultado.removidos) log?.("pedidos_antigos_removidos");
  return resultado;
}

export function removerPedido(db: Database.Database, id: number, log?: Log) {
  const resultado = db.transaction(() => {
    if (!db.prepare("SELECT id FROM pedidos WHERE id = ?").get(id)) throw new ErroPedido(404);
    const alertas_removidos = db.prepare<[number], number>(
      "SELECT id FROM alteracoes WHERE pedido_id = ? AND vista_em IS NULL").pluck().all(id);
    const venda_preservada = db.prepare("UPDATE vendas SET pedido_id = NULL WHERE pedido_id = ?").run(id).changes > 0;
    const filtro = "pedido_id = ? OR alteracao_id IN (SELECT id FROM alteracoes WHERE pedido_id = ?)";
    // Zerar copia_de nas próprias cópias violaria ux_ticket_original e ux_ticket_mudanca.
    // Desvincular só referências externas e excluir a cadeia inteira na mesma instrução.
    db.prepare(`WITH alvos AS (SELECT id FROM tickets WHERE ${filtro})
      UPDATE tickets SET copia_de = NULL
      WHERE copia_de IN (SELECT id FROM alvos) AND id NOT IN (SELECT id FROM alvos)`).run(id, id);
    const tickets_removidos = db.prepare(`DELETE FROM tickets WHERE ${filtro}`).run(id, id).changes;
    const alteracoes_removidas = db.prepare("DELETE FROM alteracoes WHERE pedido_id = ?").run(id).changes;
    db.prepare("DELETE FROM pedidos WHERE id = ?").run(id);
    return { removido: true, pedido_id: id, tickets_removidos, alteracoes_removidas, venda_preservada, alertas_removidos };
  }).immediate();
  log?.("pedido_removido");
  return resultado;
}

export function agendarLimpezaPedidos(db: Database.Database, log?: Log, eventos?: Pick<Eventos, "pedidosLimpos">,
                                     opcoes: { verificacaoMs?: number } = {}) {
  function executarAgora(): void {
    try {
      const dias = db.prepare<[], number>("SELECT limpeza_pedidos_dias FROM configuracao WHERE id=1").pluck().get();
      if (!dias || dias <= 0) return;
      const { removidos } = limparPedidosAntigos(db, { modo: "dias", dias, incluir_aguarda_aprovacao: false }, log);
      if (removidos) eventos?.pedidosLimpos(removidos);
    } catch {
      log?.("falha_limpeza_pedidos");
    }
  }
  executarAgora();
  const timer = setInterval(executarAgora, opcoes.verificacaoMs ?? 6 * 60 * 60 * 1000);
  timer.unref();
  return { executarAgora, parar: () => clearInterval(timer) };
}
