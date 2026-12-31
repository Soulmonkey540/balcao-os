import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { abrirBanco } from "../dist/db/conexao.js";
import { criarServidor } from "../dist/http/servidor.js";
import { Eventos } from "../dist/http/eventos.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatarCatalogoAtivo } from "../dist/ia/prompt.js";
import { ambiente as operacao } from "./ambiente.mjs";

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
  const origem = "http://127.0.0.1:" + servidor.address().port;
  async function api(caminho = "", status = 200, dados, origin = origem) {
    const resposta = await fetch(origem + "/api/produtos" + caminho, dados === undefined ? {} : {
      method: caminho && !caminho.endsWith("/movimentos") ? "PATCH" : "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify(dados)
    });
    const valor = await resposta.json();
    assert.equal(resposta.status, status, JSON.stringify(valor));
    if (status >= 400) assert.deepEqual(Object.keys(valor), ["erro", "mensagem"]);
    return valor;
  }
  return { api, db, origem };
}

const produto = { nome: "Café", codigo: "A01", preco_centavos: 650, estoque: 3, estoque_minimo: 2 };
const movimento = (delta, chave_operacao) => ({ delta, chave_operacao });

test("catálogo vazio, busca, saldo 3 + 2 − 1, repetição e histórico após desativar", async t => {
  const { api, db, origem } = await ambiente(t);
  assert.deepEqual(await api(), []);
  const painel = await (await fetch(origem)).text();
  assert.match(painel, /href="\/apps\/catalogo"/);
  assert.doesNotMatch(painel, /catalogo\.js/);
  assert.equal((await fetch(origem + "/apps/catalogo/catalogo.js")).status, 200);
  const p = await api("", 201, produto);
  assert.deepEqual(p, { ...produto, id: 1, ativo: true });
  assert.deepEqual(await api("?q=CAFE&ativos=1"), [p]);
  assert.deepEqual(await api("?q=a0"), [p]);
  assert.deepEqual(await api("?q=%25"), []);
  const rota = "/1/movimentos";
  assert.deepEqual(await api(rota, 201, movimento(2, "entrada")), { estoque: 5 });
  const retirada = movimento(-1, "retirada");
  assert.deepEqual(await api(rota, 201, retirada), { estoque: 4 });
  assert.deepEqual(await api(rota, 200, retirada), { estoque: 4 });
  await api("/1", 200, { ativo: false });
  assert.deepEqual(await api("?ativos=1"), []);
  assert.deepEqual(await api("?ativos=0"), [{ ...p, ativo: false, estoque: 4 }]);
  await api(rota, 409, movimento(1, "inativo"));
  assert.deepEqual(db.prepare("SELECT delta FROM movimentos ORDER BY id").pluck().all(), [3, 2, -1]);
});

test("edição registra só a diferença e falha no histórico desfaz a gravação", async t => {
  const { api, db } = await ambiente(t);
  await api("", 201, produto);
  const alterado = await api("/1", 200, { nome: " Chá ", codigo: " ", estoque: 1, preco_centavos: 0 });
  assert.deepEqual(alterado, { id: 1, nome: "Chá", codigo: null, estoque: 1,
    preco_centavos: 0, estoque_minimo: 2, ativo: true });
  await api("/1", 200, { estoque: 1 });
  db.exec("CREATE TRIGGER falha BEFORE INSERT ON movimentos BEGIN SELECT RAISE(ABORT, 'teste'); END");
  await api("/1", 500, { estoque: 7, nome: "Outro" });
  await api("", 500, produto);
  assert.deepEqual(await api(), [alterado]);
  assert.deepEqual(db.prepare("SELECT delta FROM movimentos ORDER BY id").pluck().all(), [3, -2]);
});

test("validação, origem, conflito de código e chave, saldo insuficiente e limites", async t => {
  const { api, db } = await ambiente(t);
  await api("", 400, produto, "http://outra.invalid");
  for (const dados of [{ nome: " " }, { estoque: -1 }, { estoque_minimo: 0.1 },
    { preco_centavos: "10" }, { preco_centavos: 2 ** 53 }, { extra: true }, { codigo: 1 }]) {
    await api("", 400, { ...produto, ...dados });
  }
  await api("", 201, produto);
  await api("", 409, produto);
  await api("", 201, { nome: "Leite", preco_centavos: 1 });
  await api("/2", 409, { codigo: "A01" });
  await api("/1", 400, { ativo: 0 });
  await api("/99", 404, { nome: "Teste" });
  await api("?ativos=2", 400);
  const rota = "/1/movimentos";
  for (const dados of [movimento(0, "a"), movimento(1.5, "a"), movimento(1, " "),
    movimento(Number.MAX_SAFE_INTEGER, "a"), { delta: 1 }]) await api(rota, 400, dados);
  await api(rota, 409, movimento(-4, "a"));
  await api(rota, 201, movimento(-3, "a"));
  await api(rota, 409, movimento(1, "a"));
  await api("/2/movimentos", 409, movimento(-3, "a"));
  assert.equal(db.prepare("SELECT count(*) FROM movimentos").pluck().get(), 2);
  assert.equal((await api())[0].estoque, 0);
});

test("dois clientes SSE recebem somente mudanças confirmadas e dados mínimos", { timeout: 8000 }, async t => {
  const { api, origem } = await ambiente(t);
  async function conectar() {
    const resposta = await fetch(origem + "/api/eventos", { signal: AbortSignal.timeout(6000) });
    assert.match(resposta.headers.get("content-type"), /^text\/event-stream/);
    const leitor = resposta.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    return async () => {
      while (!buffer.includes("\n\n")) {
        const { done, value } = await leitor.read();
        assert.equal(done, false);
        buffer += value;
      }
      const fim = buffer.indexOf("\n\n");
      const evento = buffer.slice(0, fim);
      buffer = buffer.slice(fim + 2);
      return evento;
    };
  }
  const clientes = await Promise.all([conectar(), conectar()]);
  await api("", 201, produto);
  await api("/1/movimentos", 409, movimento(-5, "erro"));
  await api("/1/movimentos", 201, movimento(-1, "unica"));
  await api("/1/movimentos", 200, movimento(-1, "unica"));
  await api("/1", 200, { ativo: false });
  for (const proximo of clientes) {
    assert.equal(await proximo(), ": conectado");
    assert.equal(await proximo(), 'event: produto.atualizado\ndata: {"produto_id":1}');
    assert.equal(await proximo(), 'event: estoque.atualizado\ndata: {"produto_id":1,"estoque":3}');
    assert.equal(await proximo(), 'event: estoque.atualizado\ndata: {"produto_id":1,"estoque":2}');
    assert.equal(await proximo(), 'event: produto.atualizado\ndata: {"produto_id":1}');
  }
});

import ExcelJS from "exceljs";

const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
async function planilha(linhas) {
  const livro = new ExcelJS.Workbook();
  livro.addWorksheet("Dados").addRows(linhas);
  return livro.xlsx.writeBuffer();
}

function importar(origem, body, headers = { origin: origem, "Content-Type": mime }) {
  return fetch(origem + "/api/produtos/importar.xlsx", { method: "POST", headers, body });
}

test("modelo XLSX reimportável, SSE de lote e exportação de ativos e inativos", async t => {
  const { origem, api } = await ambiente(t);
  async function baixar(acao, nome) {
    const res = await fetch(origem + "/api/produtos/" + acao + ".xlsx");
    assert.equal(res.headers.get("content-type"), mime);
    assert.equal(res.headers.get("content-disposition"), 'attachment; filename="' + nome + '"');
    const bytes = await res.arrayBuffer();
    const livro = new ExcelJS.Workbook();
    await livro.xlsx.load(bytes);
    const aba = livro.getWorksheet("Estoque");
    assert.equal(aba.views[0].ySplit, 1);
    assert.equal(aba.getCell("C2").numFmt, '"R$ "#,##0.00');
    assert.deepEqual(aba.getRow(1).values.slice(1), ["Código", "Nome", "Preço", "Estoque", "Estoque Mínimo", "Ativo"]);
    assert.equal(aba.getCell("A1").fill.fgColor.argb, "FF1F6A52");
    return { bytes, aba };
  }
  const { bytes } = await baixar("modelo", "modelo-estoque-balcao-os.xlsx");
  const fluxo = await fetch(origem + "/api/eventos", { signal: AbortSignal.timeout(6000) });
  const leitor = fluxo.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.deepEqual(await (await importar(origem, bytes)).json(),
    { criados: 2, atualizados: 0, ignorados: 0, total_lidos: 2, erros: [] });
  let eventos = "";
  while (!eventos.includes("atualizados")) eventos += (await leitor.read()).value;
  assert.ok(eventos.includes('event: produto.atualizado\ndata: {"lote":true,"criados":2,"atualizados":0}'));
  await api("/1", 200, { ativo: false });
  const { aba } = await baixar("exportar", "estoque-balcao-os.xlsx");
  assert.deepEqual(aba.getRow(2).values.slice(1), ["A01", "Café Expresso", 6.5, 20, 5, "Não"]);
  assert.deepEqual(aba.getRow(3).values.slice(1), ["A02", "Pão de Queijo", 5, 30, 10, "Sim"]);
});

test("XLSX aceita variações e preserva campos, saldos e códigos entre linhas", async t => {
  const { origem, db } = await ambiente(t);
  const linhas = [
    ["Produto", "Valor", "Cod.", "Saldo", "Mínimo", "Situação", "Extra"],
    ["Café forte", "R$ 14,50", "A", 3, 1, "Não"],
    ["B", "R$ 1.250,50", "", "", "", "Sim"],
    ["C", "14,50", "", "", "", 1],
    ["D", "14.5", "", "", "", 0],
    [{ richText: [{ text: "E" }] }, 14, "", "", "", true],
    [{ hyperlink: "https://example.org", text: "F" }, { formula: "2+3", result: 5 }, "", "", "", false],
    [" cafe   FORTE ", 10, "", 5], [], ["G", 2, "A"], ["", 2], ["H", -1],
    ["I", 2, "", -1], ["J", 2, "", "", "", "talvez"], ["K", { error: "#N/A" }], ["L\nM", 2]
  ];
  const r = await (await importar(origem, await planilha(linhas))).json();
  assert.deepEqual([r.criados, r.atualizados, r.ignorados, r.total_lidos], [6, 1, 7, 14]);
  assert.deepEqual(r.erros.map(e => e.linha), [10, 11, 12, 13, 14, 15, 16]);
  const bytes = await planilha([["Nome", "Preço"], ["Café Forte", "14.50"]]);
  const atual = await importar(origem, bytes, { origin: origem, "Content-Type": "application/octet-stream" });
  assert.equal((await atual.json()).atualizados, 1);
  const itens = db.prepare("SELECT * FROM produtos ORDER BY id").all();
  assert.deepEqual(itens.map(p => p.preco_centavos), [1450, 125050, 1450, 1450, 1400, 500]);
  assert.deepEqual(itens.map(p => p.ativo), [0, 1, 1, 0, 1, 0]);
  assert.deepEqual([itens[0].codigo, itens[0].estoque, itens[0].estoque_minimo], ["A", 5, 1]);
  assert.deepEqual(db.prepare("SELECT delta FROM movimentos ORDER BY id").pluck().all(), [3, 2]);
});

test("XLSX rejeita arquivo inválido, origem ausente, cabeçalhos e excesso de linhas ou bytes", async t => {
  const { origem } = await ambiente(t);
  for (const bytes of [Buffer.alloc(0), Buffer.from("texto"), Buffer.from("504b0304", "hex"),
    await planilha([["Produto"]]), await planilha([["Produto", "Valor"], ...Array(5001).fill(["A", 1])])]) {
    assert.equal((await importar(origem, bytes)).status, 400);
  }
  const grande = Buffer.alloc(5 * 1024 * 1024 + 1);
  assert.equal((await importar(origem, grande, { "Content-Type": mime })).status, 400);
  const res = await importar(origem, grande);
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { erro: "arquivo_grande", mensagem: "O arquivo excede o limite de 5 MB." });
});

test("Esgotado hoje por PATCH e POST reflete imediatamente no cardápio do Gemini", async t => {
  const { db, api, pasta } = await operacao(t);
  await api("produtos", produto, 201);
  const rota = "produtos/1/disponibilidade";
  const conferir = ativo => {
    assert.deepEqual(db.prepare("SELECT ativo, estoque FROM produtos").get(), { ativo, estoque: 3 });
    assert.equal(formatarCatalogoAtivo(db).texto, ativo ? "Café | R$ 6,50 | A01" : "");
  };
  conferir(1);
  await api(rota, { ativo: 0 }, 400, "PATCH");
  await api("produtos/999/disponibilidade", {}, 404);
  assert.equal((await api(rota, { ativo: false }, 200, "PATCH")).ativo, false);
  conferir(0);
  assert.deepEqual(await api("produtos"), []);
  await api(rota, { ativo: false });
  assert.equal((await api(rota, {})).ativo, true);
  conferir(1);
  const log = readFileSync(join(pasta, "logs", "balcao.log"), "utf8");
  assert.equal(log.match(/produto_disponibilidade_alterada/g)?.length, 2);
});
