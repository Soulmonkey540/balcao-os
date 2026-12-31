import type Database from "better-sqlite3";
import { chaveProduto, registrarHistoricoAvulso } from "../catalogo/produtos.js";
import type { Log } from "../logs.js";
import { camposCliente, comCliente, type DadosCliente } from "../whatsapp/telefone.js";
import { comprovante } from "../impressao/tickets.js";
import { textoSeguro } from "../impressao/escpos.js";
import { randomUUID } from "node:crypto";

export class ErroVenda extends Error {
  constructor(readonly status: 400 | 404 | 409 = 400, mensagem = "Confira os dados da venda.") {
    super(mensagem);
  }
}

function campos(valor: unknown, nomes: string[]): asserts valor is Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor) ||
      Object.keys(valor).some(campo => !nomes.includes(campo))) throw new ErroVenda();
}

function texto(valor: unknown, vazio = false): string {
  if (typeof valor !== "string" || (!vazio && !valor.trim()) || /[\u0000-\u001f\u007f]/.test(valor)) {
    throw new ErroVenda();
  }
  if (!textoSeguro(valor)) {
    throw new ErroVenda(400, "Remova o CPF ou os dados de cartão.");
  }
  return valor.trim();
}

function inteiro(valor: unknown, minimo = 0): number {
  if (typeof valor !== "number" || !Number.isSafeInteger(valor) || valor < minimo) throw new ErroVenda();
  return valor;
}

function validarItem(valor: unknown) {
  campos(valor, ["produto_id", "nome", "quantidade", "unitario_centavos", "baixar_estoque"]);
  const { produto_id, baixar_estoque } = valor;
  if (typeof baixar_estoque !== "boolean" || (produto_id === null ? baixar_estoque : "nome" in valor)) {
    throw new ErroVenda();
  }
  return {
    produto_id: produto_id === null ? null : inteiro(produto_id, 1),
    nome: produto_id === null ? texto(valor.nome) : null,
    quantidade: inteiro(valor.quantidade, 1),
    unitario_centavos: inteiro(valor.unitario_centavos),
    baixar_estoque: Number(baixar_estoque)
  };
}

type Item = ReturnType<typeof validarItem>;
interface Venda {
  id: number;
  pagamento: string;
  observacao: string;
  total_centavos: number;
}

function conferirRepeticao(db: Database.Database, anterior: Venda, pagamento: string, observacao: string, itens: Item[]) {
  const linhas = db.prepare<[number], Item>(`SELECT produto_id, nome, quantidade, unitario_centavos, baixar_estoque
    FROM itens_venda WHERE venda_id = ? ORDER BY id`).all(anterior.id);
  if (anterior.pagamento !== pagamento || anterior.observacao !== observacao || linhas.length !== itens.length ||
      itens.some((item, i) => {
        const linha = linhas[i];
        return !linha || linha.produto_id !== item.produto_id || linha.quantidade !== item.quantidade ||
          linha.unitario_centavos !== item.unitario_centavos || linha.baixar_estoque !== item.baixar_estoque ||
          (item.produto_id === null && linha.nome !== item.nome);
      })) throw new ErroVenda(409, "Chave já usada em outra venda.");
}

function gravarItens(db: Database.Database, venda: number, itens: Item[], agora: number) {
  const consultar = db.prepare<[number], { nome: string; preco_centavos: number; ativo: number }>(
    "SELECT nome, preco_centavos, ativo FROM produtos WHERE id = ?");
  const inserir = db.prepare(`INSERT INTO itens_venda
    (venda_id, produto_id, nome, quantidade, unitario_centavos, baixar_estoque) VALUES (?, ?, ?, ?, ?, ?)`);
  const baixar = db.prepare<[number, number, number], { estoque: number }>(
    "UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ? RETURNING estoque");
  const movimento = db.prepare(`INSERT INTO movimentos
    (chave_operacao, produto_id, item_venda_id, delta, criado_em) VALUES (?, ?, ?, ?, ?)`);
  const saldos = new Map<number, number>();
  for (const item of itens) {
    const { produto_id: id, quantidade, unitario_centavos, baixar_estoque } = item;
    let nome = item.nome;
    if (id !== null) {
      const produto = consultar.get(id);
      if (!produto) throw new ErroVenda(404, "Produto não encontrado.");
      if (!produto.ativo) throw new ErroVenda(409, "Produto desativado. Remova o item da venda.");
      if (produto.preco_centavos !== unitario_centavos) {
        throw new ErroVenda(409, "O preço mudou. Remova o produto e adicione-o novamente.");
      }
      nome = texto(produto.nome);
    }
    const linha = inserir.run(venda, id, nome, quantidade, unitario_centavos, baixar_estoque);
    if (id !== null && baixar_estoque) {
      const saldo = baixar.get(quantidade, id, quantidade);
      if (!saldo) throw new ErroVenda(409, "Estoque insuficiente. Confira as quantidades e as baixas.");
      movimento.run("venda/" + randomUUID(), id, linha.lastInsertRowid, -quantidade, agora);
      saldos.set(id, saldo.estoque);
    }
  }
  return saldos;
}

function cadastrarAvulsos(db: Database.Database, itens: Item[], agora: number): number[] {
  const avulsos = itens.filter((item): item is Item & { nome: string } =>
    item.produto_id === null && item.unitario_centavos > 0 && !!item.nome);
  if (!avulsos.length) return [];
  const existentes = new Map<string, number>();
  for (const p of db.prepare<[], { id: number; nome: string }>("SELECT id, nome FROM produtos").iterate()) {
    existentes.set(chaveProduto(p.nome), p.id);
  }
  const inserir = db.prepare<[string, number], number>(`INSERT INTO produtos
    (nome, codigo, preco_centavos, estoque, estoque_minimo, ativo) VALUES (?, NULL, ?, 0, 0, 1) RETURNING id`).pluck();
  const produtosCriados: number[] = [];
  for (const item of avulsos) {
    const nomeBase = item.nome.split(" · ")[0]?.trim() || item.nome.trim();
    const norm = chaveProduto(nomeBase);
    if (!norm) continue;
    if (!existentes.has(norm)) {
      const novoId = inserir.get(nomeBase, item.unitario_centavos)!;
      existentes.set(norm, novoId);
      produtosCriados.push(novoId);
    }
    registrarHistoricoAvulso(db, nomeBase, item.unitario_centavos, existentes.get(norm) ?? null, agora);
  }
  return produtosCriados;
}

export function registrarVenda(db: Database.Database, dados: unknown, log?: Log) {
  campos(dados, ["chave_operacao", "pedido_id", "versao_pedido", "pagamento", "observacao", "imprimir", "itens"]);
  const pedido = dados.pedido_id == null ? null : inteiro(dados.pedido_id, 1);
  const versao = dados.versao_pedido === undefined ? undefined : inteiro(dados.versao_pedido);
  if ((dados.imprimir !== undefined && typeof dados.imprimir !== "boolean") ||
      !Array.isArray(dados.itens) || !dados.itens.length) throw new ErroVenda();
  const imprimir = dados.imprimir === true;
  // Um UUID pode conter sequências numéricas longas por acaso.
  const valor = dados.chave_operacao;
  const chave = typeof valor === "string" && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(valor)
    ? valor : texto(valor);
  if (chave.length > 128 || chave !== dados.chave_operacao) throw new ErroVenda();
  const pagamento = texto(dados.pagamento);
  const observacao = texto(dados.observacao === undefined ? "" : dados.observacao, true);
  const itens = dados.itens.map(validarItem);
  const total_centavos = inteiro(itens.reduce((soma, item) => soma + item.quantidade * item.unitario_centavos, 0));

  const resultado = db.transaction(() => {
    const anterior = db.prepare<[string], Venda & { pedido_id: number | null; ticket_id: number | null }>(
      `SELECT id, pedido_id, pagamento, observacao, total_centavos,
        (SELECT id FROM tickets WHERE venda_id = vendas.id AND copia_de IS NULL) AS ticket_id
       FROM vendas WHERE chave_operacao = ?`).get(chave);
    if (anterior) {
      if (anterior.pedido_id !== pedido) throw new ErroVenda(409, "Chave já usada em outra venda.");
      conferirRepeticao(db, anterior, pagamento, observacao, itens);
      if (imprimir !== (anterior.ticket_id !== null)) throw new ErroVenda(409, "A opção de impressão mudou.");
      const ticket = anterior.ticket_id ? { ticket_id: anterior.ticket_id } : {};
      return {
        venda: { id: anterior.id, total_centavos: anterior.total_centavos, ...ticket },
        nova: false, saldos: new Map<number, number>(), produtosCriados: [] as number[]
      };
    }
    if (pedido !== null) {
      const atual = db.prepare<[number], { estado: string; versao: number; venda: number | null }>(
        `SELECT estado, coalesce((SELECT max(id) FROM alteracoes WHERE pedido_id=p.id),0) versao,
        (SELECT id FROM vendas WHERE pedido_id=p.id) venda FROM pedidos p WHERE id=?`).get(pedido);
      if (!atual) throw new ErroVenda(404, "Pedido não encontrado.");
      if (atual.venda || atual.estado === "cancelado" || (versao !== undefined && versao !== atual.versao)) {
        throw new ErroVenda(409, "Pedido alterado, cancelado ou já vendido. Confira o pedido.");
      }
    }
    const agora = Date.now();
    const id = Number(db.prepare(`INSERT INTO vendas
      (chave_operacao, pedido_id, pagamento, observacao, total_centavos, criada_em) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(chave, pedido, pagamento, observacao, total_centavos, agora).lastInsertRowid);
    const saldos = gravarItens(db, id, itens, agora);
    const produtosCriados = cadastrarAvulsos(db, itens, agora);
    const ticket = imprimir ? { ticket_id: comprovante(db, { id, pagamento, observacao, total_centavos }, agora) } : {};
    return { venda: { id, total_centavos, ...ticket }, nova: true, saldos, produtosCriados };
  }).immediate();
  if (resultado.produtosCriados.length) log?.("produto_avulso_cadastrado");
  return resultado;
}

function dataLocal(data: Date): string {
  return [String(data.getFullYear()).padStart(4, "0"), String(data.getMonth() + 1).padStart(2, "0"),
    String(data.getDate()).padStart(2, "0")].join("-");
}

function intervaloDia(dia: unknown): { dia: string; inicio: number; fim: number } {
  if (typeof dia !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new ErroVenda();
  const inicio = new Date(dia + "T00:00:00");
  if (dataLocal(inicio) !== dia) throw new ErroVenda(400, "Data inválida.");
  const fim = new Date(inicio);
  fim.setDate(fim.getDate() + 1);
  fim.setHours(0, 0, 0, 0);
  return { dia, inicio: inicio.getTime(), fim: fim.getTime() };
}

export function resumoDiario(db: Database.Database, dia: unknown = dataLocal(new Date())) {
  const intervalo = intervaloDia(dia);
  const grupos = db.prepare<[number, number], { pagamento: string; quantidade: number; total_centavos: number }>(
    `SELECT pagamento, count(*) AS quantidade, sum(total_centavos) AS total_centavos
     FROM vendas WHERE criada_em >= ? AND criada_em < ? GROUP BY pagamento ORDER BY pagamento`
  ).all(intervalo.inicio, intervalo.fim);
  return {
    dia: intervalo.dia,
    quantidade: grupos.reduce((soma, grupo) => soma + grupo.quantidade, 0),
    total_centavos: inteiro(grupos.reduce((soma, grupo) => soma + grupo.total_centavos, 0)),
    por_pagamento: grupos.map(({ pagamento, total_centavos }) => ({ pagamento, total_centavos }))
  };
}

type ItemVenda = Omit<Item, "nome" | "baixar_estoque"> & { nome: string; baixar_estoque: boolean };

export function listarVendasDia(db: Database.Database, dia: unknown = dataLocal(new Date())) {
  const intervalo = intervaloDia(dia);
  const linhas = db.prepare<[number, number], {
    id: number;
    criada_em: number;
    pedido_id: number | null;
    pagamento: string;
    observacao: string;
    total_centavos: number;
    ticket_id: number | null;
  } & DadosCliente>(`SELECT ${camposCliente}, vendas.id, criada_em, pedido_id, pagamento, observacao, total_centavos,
        (SELECT id FROM tickets WHERE venda_id = vendas.id AND copia_de IS NULL) AS ticket_id
      FROM vendas LEFT JOIN pedidos p ON p.id=vendas.pedido_id LEFT JOIN sessoes s ON s.id=p.sessao_id
      WHERE criada_em >= ? AND criada_em < ? ORDER BY criada_em DESC, vendas.id DESC`)
    .all(intervalo.inicio, intervalo.fim);
  const itens = db.prepare<[number, number], Item & { nome: string; venda_id: number }>(
    `SELECT venda_id, produto_id, nome, quantidade, unitario_centavos, baixar_estoque
      FROM itens_venda WHERE venda_id IN (SELECT id FROM vendas WHERE criada_em >= ? AND criada_em < ?)
      ORDER BY venda_id, id`);
  const porVenda = new Map<number, ItemVenda[]>();
  for (const { venda_id, ...item } of itens.iterate(intervalo.inicio, intervalo.fim)) {
    const grupo = porVenda.get(venda_id) ?? [];
    grupo.push({ ...item, baixar_estoque: Boolean(item.baixar_estoque) });
    porVenda.set(venda_id, grupo);
  }
  return {
    dia: intervalo.dia,
    vendas: linhas.map(venda => ({
      ...comCliente(venda),
      itens: porVenda.get(venda.id) ?? []
    }))
  };
}
