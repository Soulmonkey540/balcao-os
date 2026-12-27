import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { abrirBanco } from "../dist/db/conexao.js";
import { criarServidor } from "../dist/http/servidor.js";
import { Eventos } from "../dist/http/eventos.js";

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
