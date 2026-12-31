import { importarItens } from "../public/js/importar-itens.js";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { abrirBanco } from "../dist/db/conexao.js";
import { criarServidor } from "../dist/http/servidor.js";
import { Eventos } from "../dist/http/eventos.js";
import { salvar } from "../dist/catalogo/produtos.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ambiente as operacao } from "./ambiente.mjs";

const avulso = { produto_id: null, nome: "Avulso", quantidade: 2, unitario_centavos: 300, baixar_estoque: false };
const item = { produto_id: 1, quantidade: 1, unitario_centavos: 650, baixar_estoque: true };
const venda = {
  chave_operacao: "exemplo-venda-001", pedido_id: null, pagamento: "Pix",
  observacao: "", imprimir: false, itens: [item, avulso]
};

async function ambiente(t) {
  const db = await abrirBanco(":memory:");
  const eventos = new Eventos();
  const servidor = criarServidor(db, () => {}, eventos).listen(0, "127.0.0.1");
  await once(servidor, "listening");
  t.after(async () => {
    eventos.encerrar();
    await new Promise(resolve => servidor.close(resolve));
    db.close();
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  async function api(status, dados, caminho = "") {
    const res = await fetch(origin + "/api/vendas" + caminho, dados ? {
      method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(dados)
    } : {});
    const valor = await res.json();
    assert.equal(res.status, status, JSON.stringify(valor));
    return valor;
  }
  const cadastrar = () => salvar(db, { nome: "Café", preco_centavos: 650, estoque: 1 });
  return { db, api, origin, cadastrar };
}

test("venda mista de R$ 12,50, repetição após desativação e eventos únicos após gravação", async t => {
  const { db, api, origin, cadastrar } = await ambiente(t);
  cadastrar();
  const fluxo = await fetch(origin + "/api/eventos", { signal: AbortSignal.timeout(5000) });
  const leitor = fluxo.body.pipeThrough(new TextDecoderStream()).getReader();
  const criada = await api(201, venda);
  assert.deepEqual(criada, { id: 1, total_centavos: 1250 });
  salvar(db, { ativo: false, nome: "Outro" }, 1);
  assert.deepEqual(await api(200, venda), criada);
  for (const mudanca of [{ pagamento: "Dinheiro" }, { observacao: "Outra" }, { itens: [avulso] },
    { itens: [{ ...item, baixar_estoque: false }, avulso] }]) {
    await api(409, { ...venda, ...mudanca });
  }
  await api(409, { ...venda, chave_operacao: "nova" });
  assert.equal(db.prepare("SELECT count(*) FROM vendas").pluck().get(), 1);
  assert.equal(db.prepare("SELECT estoque FROM produtos").pluck().get(), 0);
  assert.deepEqual(db.prepare("SELECT nome, unitario_centavos FROM itens_venda ORDER BY id").all(),
    [{ nome: "Café", unitario_centavos: 650 }, { nome: "Avulso", unitario_centavos: 300 }]);
  assert.deepEqual(db.prepare("SELECT delta, item_venda_id FROM movimentos WHERE item_venda_id IS NOT NULL").all(),
    [{ delta: -1, item_venda_id: 1 }]);
  await api(201, { ...venda, chave_operacao: "fim", itens: [avulso] });
  let texto = "";
  while (!texto.includes('"venda_id":2')) {
    const parte = await leitor.read();
    assert.equal(parte.done, false);
    texto += parte.value;
  }
  await leitor.cancel();
  assert.equal(texto.match(/event: venda\.criada/g)?.length, 2);
  assert.equal(texto.match(/event: estoque\.atualizado/g)?.length, 1);
  assert.match(texto, /"produto_id":1,"estoque":0/);
  assert.doesNotMatch(texto, /Café|Pix|exemplo/);
});

test("saldo acumulado insuficiente desfaz tudo, preço divergente e baixa opcional", async t => {
  const { db, api, cadastrar } = await ambiente(t);
  cadastrar();
  await api(409, { ...venda, itens: [item, avulso, item] });
  await api(409, { ...venda, itens: [{ ...item, unitario_centavos: 1 }] });
  await api(404, { ...venda, itens: [{ ...item, produto_id: 2 }] });
  for (const tabela of ["vendas", "itens_venda", "tickets"]) {
    assert.equal(db.prepare("SELECT count(*) FROM " + tabela).pluck().get(), 0);
  }
  await api(201, { ...venda, chave_operacao: "abcdefab-1234-4321-8000-000000000000",
    itens: [{ ...item, quantidade: 3, baixar_estoque: false }] });
  assert.equal(db.prepare("SELECT estoque FROM produtos").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM movimentos").pluck().get(), 1);
});

test("recusa campos inválidos, dados sensíveis, vínculo e opção de impressão inválida", async t => {
  const { api, db } = await ambiente(t);
  for (const campos of [{ itens: [] }, { pagamento: " " }, { pedido_id: 0 }, { imprimir: 1 },
    { chave_operacao: "" }, { total_centavos: 1 }, { observacao: "123.456.789-00" },
    { pagamento: "4111 1111 1111 1111" }, { observacao: "CVV 123" }]) {
    await api(400, { ...venda, ...campos });
  }
  for (const campo of [{ nome: "" }, { quantidade: 0 }, { quantidade: 1.5 }, { baixar_estoque: true },
    { unitario_centavos: -1 }, { unitario_centavos: Number.MAX_SAFE_INTEGER }, { baixar_estoque: 0 }]) {
    await api(400, { ...venda, itens: [{ ...avulso, ...campo }] });
  }
  assert.equal(db.prepare("SELECT count(*) FROM vendas").pluck().get(), 0);
});

test("avulsos sem catálogo, meia-noite local e totais por pagamento", async t => {
  const { api } = await ambiente(t);
  const meiaNoite = new Date(2026, 2, 1).getTime();
  t.mock.timers.enable({ apis: ["Date"], now: meiaNoite - 1 });
  await api(201, { ...venda, itens: [avulso] });
  t.mock.timers.tick(1);
  for (const [i, pagamento] of ["Pix", "Dinheiro", "Pix"].entries()) {
    await api(201, { ...venda, pagamento, chave_operacao: "dia-" + i, itens: [avulso] });
  }
  const resumo = dia => api(200, undefined, "/resumo" + (dia ? "?dia=" + dia : ""));
  assert.equal((await resumo("2026-02-28")).total_centavos, 600);
  assert.deepEqual(await resumo(), { dia: "2026-03-01", quantidade: 3, total_centavos: 1800,
    por_pagamento: [{ pagamento: "Dinheiro", total_centavos: 600 }, { pagamento: "Pix", total_centavos: 1200 }] });
  assert.equal((await resumo("2026-03-02")).quantidade, 0);
  for (const dia of ["2026-02-29", "2026-3-1", ""]) await api(400, undefined, "/resumo?dia=" + dia);
  const historico = await api(200, undefined, "/historico?dia=2026-03-01");
  assert.equal(historico.dia, "2026-03-01");
  assert.equal(historico.vendas.length, 3);
  assert.deepEqual(Object.keys(historico.vendas[0]).sort(),
    ["cliente_principal", "cliente_secundario", "criada_em", "id", "itens", "observacao", "pagamento",
      "pedido_id", "telefone_cliente", "ticket_id", "total_centavos"]);
  assert.deepEqual(historico.vendas[0].itens, [
    { produto_id: null, nome: "Avulso", quantidade: 2, unitario_centavos: 300, baixar_estoque: false }
  ]);
  assert.equal((await api(200, undefined, "/historico")).dia, "2026-03-01");
  assert.equal((await api(200, undefined, "/historico?dia=2026-02-28")).vendas.length, 1);
  for (const dia of ["2026-02-29", "2026-3-1", ""]) await api(400, undefined, "/historico?dia=" + dia);
});

test("comprovante na mesma transação, uma venda e uma baixa por chave", async t => {
  const { db, api, cadastrar } = await ambiente(t);
  cadastrar();
  const dados = { ...venda, imprimir: true };
  db.exec("CREATE TRIGGER bloquear BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT, 'teste'); END");
  await api(500, dados);
  assert.equal(db.prepare("SELECT count(*) FROM vendas").pluck().get(), 0);
  assert.equal(db.prepare("SELECT estoque FROM produtos").pluck().get(), 1);
  db.exec("DROP TRIGGER bloquear");
  const resposta = await api(201, dados);
  assert.deepEqual(resposta, { id: 1, total_centavos: 1250, ticket_id: 1 });
  assert.deepEqual(await api(200, dados), resposta);
  await api(409, venda);
  const tickets = db.prepare("SELECT * FROM tickets").all();
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].estado, "simulado");
  assert.equal(tickets[0].chave_origem, "venda/1");
  assert.match(tickets[0].previa, /Café.*6,50.*Avulso.*3,00.*6,00.*12,50.*Pix/);
  assert.equal(db.prepare("SELECT estoque FROM produtos").pluck().get(), 0);
  assert.equal(db.prepare("SELECT count(*) FROM movimentos WHERE item_venda_id IS NOT NULL").pluck().get(), 1);
});

test("Expedição associa X Bacon ao produto ativo no Caixa e mantém baixa opcional", async t => {
  const { db, origin, api } = await ambiente(t);
  salvar(db, { nome: "X Bacon", preco_centavos: 1450, estoque: 3 });
  const produtos = await (await fetch(origin + "/api/produtos?ativos=1")).json();
  const importar = (nome, lista = produtos) => importarItens([{ nome, quantidade: 2, observacao: "sem molho" }], lista)[0];
  for (const nome of ["x-bacon", "X-Bacon", "X  Bacon", "xbacon", "X / BÁCON!"]) {
    assert.deepEqual(importar(nome), {
      nome: nome + " · sem molho", quantidade: 2, produto_id: 1, unitario_centavos: 1450,
      baixar_estoque: false, importado: true
    });
  }
  assert.equal(importar("x-bacon duplo").produto_id, null);
  assert.equal(importar("x-bacon", [{ ...produtos[0], ativo: false }]).produto_id, null);
  assert.equal(importar("x-bacon", [...produtos, { ...produtos[0], id: 2 }]).produto_id, null);
  const { nome, importado, ...linha } = importar("x-bacon");
  assert.equal((await api(201, { ...venda, itens: [linha] })).total_centavos, 2900);
  assert.equal(db.prepare("SELECT estoque FROM produtos").pluck().get(), 3);
});

test("Caixa cadastra o avulso pago uma vez e não cadastra cortesia", async t => {
  const { api, db, origin, eventos, pasta } = await operacao(t);
  const fluxo = (await fetch(origin + "/api/eventos")).text();
  const vender = (chave_operacao, nome, unitario_centavos, status = 201) => api("vendas", {
    ...venda, chave_operacao, itens: [{ ...avulso, nome, unitario_centavos }]
  }, status);
  await vender("zero", "Cortesia", 0);
  assert.deepEqual(await api("produtos?ativos=0"), []);
  const primeira = await vender("pao", "Pão de Alho · bem assado", 350);
  assert.deepEqual(await vender("pao", "Pão de Alho · bem assado", 350, 200), primeira);
  await vender("repeticao", "pao de alho", 420);
  await vender("outra", "PÃO DE ALHO · sem sal", 450);
  assert.deepEqual(db.prepare("SELECT id,nome,preco_centavos,estoque,ativo FROM produtos").all(),
    [{ id: 1, nome: "Pão de Alho", preco_centavos: 350, estoque: 0, ativo: 1 }]);
  assert.deepEqual(db.prepare("SELECT * FROM movimentos").all(), []);
  const historico = await api("avulsos");
  assert.equal(historico.length, 1);
  assert.equal(historico[0].nome_normalizado, "paodealho");
  assert.equal(historico[0].produto_id, 1);
  assert.equal(historico[0].ultimo_preco_centavos, 450);
  assert.equal(historico[0].ocorrencias, 3);
  eventos.encerrar();
  const sse = await fluxo;
  assert.equal(sse.match(/event: produto\.atualizado/g)?.length, 1);
  assert.match(sse, /event: produto\.atualizado\ndata: {"produto_id":1}/);
  const log = readFileSync(join(pasta, "logs", "balcao.log"), "utf8");
  assert.equal(log.match(/produto_avulso_cadastrado/g)?.length, 1);
});
