import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { iniciar } from "../dist/main.js";
import { exibirAlertas } from "../public/js/alertas.js";

const confirmar = "pedido_confirmado", trocar = "alteracao_pos_pedido", cancelar = "cancelamento_pos_pedido";
function resposta(acao) {
  const nome = acao === confirmar ? "Cola" : "Guaraná";
  const aviso = acao === trocar ? "Trocar cola por guaraná" : acao === cancelar ? "Cancelamento integral" : "";
  const valor = { acao, confianca: "alta", resumo_curto: aviso || nome,
    pedido: { nome_cliente: "", endereco: "", pagamento: "Pix", horario: "", observacoes: "",
      itens: acao === cancelar ? [] : [{ nome, quantidade: 1, observacao: "" }] },
    alteracao: { houve_troca: acao === trocar, aviso_operador: aviso, diferencas: aviso ? [aviso] : [] } };
  return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(valor) }] } }] });
}

async function ambiente(t, modo_impressao = "aprovacao", remoteJid = "101@s.whatsapp.net") {
  const pasta = mkdtempSync(join(tmpdir(), "Balcão integração "));
  let app, origin, canal, acao, numero = 0;
  async function api(rota, dados, status = 200, method = dados ? "POST" : "GET") {
    const res = await fetch(origin + "/api/" + rota, {
      method, headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(dados)
    });
    const valor = await res.json();
    assert.equal(res.status, status, rota + " " + JSON.stringify(valor));
    return valor;
  }
  async function fechar() {
    app.eventos.encerrar();
    await new Promise(resolve => app.servidor.close(resolve));
  }
  async function abrir() {
    app = await iniciar(pasta, 0, async (_, avisos) => {
      canal = avisos;
      return async () => {};
    }, { enviar: async () => resposta(acao) });
    origin = "http://127.0.0.1:" + app.servidor.address().port;
    await api("whatsapp/conectar", {}, 202);
  }
  await abrir();
  t.after(async () => {
    t.mock.timers.reset();
    await fechar();
    rmSync(pasta, { recursive: true, force: true });
  });
  await api("configuracao", { gemini_chave: "ficticia", gemini_modelo: "gemini-2.5-flash", modo_impressao }, 200, "PATCH");
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  async function receber(tipo, texto, id = String(++numero)) {
    acao = tipo;
    canal.mensagens({ type: "notify", messages: [{
      key: { id, remoteJid, fromMe: false }, pushName: "Maria",
      messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: texto }
    }] });
    t.mock.timers.tick(15000);
    await setImmediate();
  }
  return { pasta, api, receber, origin, canal, get db() { return app.db; }, eventos: app.eventos,
    async reiniciar() { await fechar(); await abrir(); } };
}

for (const modo of ["aprovacao", "automatico"]) test("dist, HTTP, SSE, troca e cancelamento em " + modo, async t => {
  const a = await ambiente(t, modo);
  const { api, receber, origin } = a;
  const fluxo = (await fetch(origin + "/api/eventos")).text();
  for (const pagina of ["/", "/apps/catalogo"]) {
    const res = await fetch(origin + pagina);
    assert.equal(res.status, 200);
    if (pagina === "/") assert.match(await res.text(), /ATENÇÃO: TROCA \/ ALTERAÇÃO DE PEDIDO/);
  }
  await receber("ignorar", "Olá");
  await receber("em_andamento", "Uma cola");
  assert.deepEqual(await api("tickets"), []);
  await receber(confirmar, "Confirmado", "fim");
  const lista = await api("pedidos");
  assert.equal(lista[0].nome_cliente, "");
  assert.equal(lista[0].pagamento, "Pix");
  if (modo === "aprovacao") {
    assert.equal(lista[0].impressao, "aguarda_aprovacao");
    await api("tickets/1/aprovar", {}, 202);
    await api("tickets/1/aprovar", {}, 409);
  }
  await receber(confirmar, "Confirmado", "fim");
  await receber(confirmar, "Confirmado");
  assert.equal((await api("tickets")).length, 1);
  assert.equal((await api("tickets/1")).estado, "simulado");
  await receber(trocar, "Trocar cola por guaraná");
  const pedido = await api("pedidos/1");
  assert.equal(pedido.atual.itens[0].nome, "Guaraná");
  assert.equal(pedido.original.itens[0].nome, "Cola");
  assert.match(JSON.stringify((await api("tickets/2")).previa), /Trocar cola por guaraná/);
  await receber(cancelar, "Cancela tudo");
  assert.equal((await api("pedidos/1")).atual.itens[0].nome, "Guaraná");
  assert.deepEqual((await api("tickets")).map(t => [t.tipo,t.estado]),
    [["alteracao","simulado"],["alteracao","simulado"],["pedido","simulado"]]);
  a.eventos.encerrar();
  const eventos = await fluxo;
  assert.equal(eventos.match(/event: alerta.aberto/g)?.length, 2);
  assert.doesNotMatch(eventos, /Cola|Guaraná|ficticia|whatsapp.net/i);
  await a.reiniciar();
  const dados = await api("alertas");
  assert.equal(dados.length, 2);
  const elemento = () => ({
    append(...filhos) { this.filhos = filhos; },
    addEventListener(tipo, ouvir) { this[tipo] = ouvir; }
  });
  globalThis.document = { createElement: elemento };
  t.after(() => { delete globalThis.document; });
  const faixa = { hidden: true, querySelector: () => ({ replaceChildren(...linhas) { faixa.linhas = linhas; } }) };
  const visto = id => api("alertas/" + id + "/visto", {}, 200, "PUT");
  exibirAlertas(faixa, dados, visto);
  assert.equal(faixa.hidden, false);
  assert.match(faixa.linhas[0].filhos[0].textContent, /Pedido nº 1.*Trocar cola por guaraná/);
  await faixa.linhas[0].filhos[1].click();
  await visto(1);
  assert.deepEqual((await api("alertas")).map(a => a.id), [2]);
  const repetir = () => api("tickets/2/reimprimir", { chave_operacao: "copia" }, 202);
  assert.deepEqual(await repetir(), await repetir());
  assert.equal((await api("tickets/4")).copia_de, 2);
  await api("vendas", venda, 409);
  t.mock.timers.tick(10800001);
  await receber(trocar, "Tira a cebola");
  assert.equal((await api("tickets")).length, 4);
  assert.equal((await api("alertas")).length, 1);
});

const venda = { chave_operacao: "venda", pedido_id: 1, pagamento: "Pix",
  itens: [{ produto_id: null, nome: "Bebida", quantidade: 1, unitario_centavos: 650, baixar_estoque: false }] };

test("correção antes da aprovação, venda única, preço e baixa opcional", async t => {
  const { api, receber } = await ambiente(t, "aprovacao", "5538999999999@s.whatsapp.net");
  await receber(confirmar, "Confirmado");
  await receber(trocar, "Trocar cola por guaraná");
  assert.equal((await api("tickets/1")).estado, "invalidado");
  await api("tickets/1/aprovar", {}, 409);
  await api("tickets/1/reimprimir", { chave_operacao: "antiga" }, 409);
  assert.equal((await api("tickets/2")).estado, "aguarda_aprovacao");
  assert.ok((await api("tickets/2")).previa.linhas.some(l => l.texto === "Cliente: (38) 99999-9999"));
  await api("tickets/2/aprovar", {}, 202);
  await api("vendas", { ...venda, versao_pedido: 0 }, 409);
  await api("vendas", { ...venda, pedido_id: null, chave_operacao: "avulsa" }, 201);
  await api("produtos", { nome: "Guaraná", preco_centavos: 650, estoque: 3, estoque_minimo: 1 }, 201);
  const consultar = async () => (await api("produtos?q=guarana"))[0];
  const produto = await consultar();
  const item = { produto_id: produto.id, quantidade: 1, unitario_centavos: produto.preco_centavos, baixar_estoque: true };
  const dados = { ...venda, itens: [item, { ...item, baixar_estoque: false }] };
  assert.deepEqual(await api("vendas", dados, 201), await api("vendas", dados));
  const historico = (await api("vendas/historico")).vendas;
  assert.equal(historico[0].cliente_principal, "(38) 99999-9999");
  assert.equal(historico[1].cliente_principal, "");
  await api("vendas", { ...dados, chave_operacao: "outra" }, 409);
  assert.equal((await consultar()).estoque, 2);
  await receber(cancelar, "Cancela tudo");
  assert.equal((await api("pedidos/1")).venda_id, 2);
  assert.equal((await consultar()).estoque, 2);
});

for (const saiu of [true,false]) test("queda durante envio, conferência de saída " + saiu, async t => {
  const a = await ambiente(t);
  await a.receber(confirmar, "Confirmado");
  a.db.exec("UPDATE tickets SET estado='enviando'");
  await a.receber(trocar, "Trocar cola por guaraná");
  assert.equal((await a.api("alertas")).length, 1);
  await a.reiniciar();
  assert.equal((await a.api("tickets/1")).estado, "incerto");
  assert.equal((await a.api("tickets")).length, 1);
  await a.api("tickets/1/reimprimir", { chave_operacao: "proibida" }, 409);
  await a.api("tickets/1/conferir", { saiu });
  await a.api("tickets/1/conferir", { saiu }, 409);
  assert.equal((await a.api("tickets/2")).estado, saiu ? "simulado" : "aguarda_aprovacao");
});

test("eco de fechamento avança o cursor e uma nova compra idêntica é independente", async t => {
  const a = await ambiente(t);
  await a.receber(confirmar, "Confirmado");
  await a.receber(confirmar, "Confirmado");
  assert.equal(a.db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 2);
  assert.equal((await a.api("tickets")).length, 1);
  await a.receber(confirmar, "Outro pedido confirmado");
  await a.receber(cancelar, "Cancela tudo");
  assert.equal((await a.api("tickets/2")).estado, "invalidado");
  assert.equal((await a.api("tickets/1")).estado, "aguarda_aprovacao");
  assert.equal((await a.api("alertas"))[0].pedido_id, 2);
});

test("uma mudança invalida também a cópia ainda na fila", async t => {
  const a = await ambiente(t, "automatico");
  await a.receber(confirmar, "Confirmado");
  a.db.exec(`INSERT INTO tickets(chave_origem,tipo,pedido_id,copia_de,estado,previa,escpos,transporte,destino,criado_em,atualizado_em)
    SELECT 'copia/1',tipo,pedido_id,id,'fila',previa,escpos,transporte,destino,1,1 FROM tickets`);
  await a.receber(trocar, "Trocar cola por guaraná");
  assert.equal((await a.api("tickets/2")).estado, "invalidado");
  assert.equal((await a.api("tickets/3")).tipo, "alteracao");
});

test("falha de gravação reverte pedido e cursor juntos", async t => {
  const a = await ambiente(t);
  a.db.exec("CREATE TRIGGER falhar BEFORE INSERT ON tickets BEGIN SELECT raise(ABORT,'teste'); END");
  await a.receber(confirmar, "Confirmado");
  assert.deepEqual(await a.api("pedidos"), []);
  assert.equal(a.db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 0);
  assert.equal((await a.api("status")).gemini.estado, "revisao");
});

test("LID sem telefone usa nome, mapeamento completa pedido e ticket e legado usa conversa", async t => {
  const lid = "987654321@lid";
  const { api, receber, canal, db } = await ambiente(t, "aprovacao", lid);
  await receber(confirmar, "Confirmado");
  const antes = await api("pedidos/1");
  assert.equal(antes.cliente_principal, "Maria");
  assert.equal(antes.telefone_cliente, "");
  assert.doesNotMatch(JSON.stringify(antes), /987654321|@lid|whatsapp\.net/);
  canal.mapeamento(lid, "5538999999999@s.whatsapp.net");
  assert.equal(db.prepare("SELECT cliente_telefone FROM pedidos").pluck().get(), "(38) 99999-9999");
  for (const linha of [(await api("pedidos"))[0], await api("pedidos/1"), (await api("tickets"))[0], await api("tickets/1")]) {
    assert.equal(linha.cliente_principal, "(38) 99999-9999");
    assert.equal(linha.cliente_secundario, "Maria");
    assert.doesNotMatch(JSON.stringify(linha), /987654321|@lid|whatsapp\.net/);
  }
  db.exec("UPDATE pedidos SET cliente_telefone=''; UPDATE sessoes SET cliente_telefone='', conversa='553832221234@s.whatsapp.net'");
  assert.equal((await api("pedidos/1")).telefone_cliente, "(38) 3222-1234");
});

const limpeza = "pedidos/limpeza";
const previa = limpeza + "/previa";
const porDias = { modo: "dias", dias: 1 };
const concluidos = { modo: "concluidos" };

test("limpeza por dias preserva venda, estoque e comprovante e remove cópias em cadeia", async t => {
  const { api, receber, db, pasta, origin, eventos } = await ambiente(t, "automatico");
  await receber(confirmar, "Confirmado");
  await receber(trocar, "Trocar cola por guaraná");
  for (const id of [2, 3]) await api("tickets/" + id + "/reimprimir", { chave_operacao: "r" + id }, 202);
  db.exec("INSERT INTO produtos(nome,preco_centavos,estoque) VALUES ('Bebida',650,3)");
  await api("vendas", { ...venda, imprimir: true, itens: [
    { produto_id: 1, quantidade: 1, unitario_centavos: 650, baixar_estoque: true }
  ] }, 201);
  const consultar = () => ["vendas", "itens_venda", "movimentos", "produtos", "tickets WHERE tipo='venda'"]
    .map(tabela => db.prepare("SELECT * FROM " + tabela).all());
  const antes = consultar();
  for (const registros of antes) assert.equal(registros.length, 1);
  antes[0][0].pedido_id = null;
  db.prepare("UPDATE pedidos SET criado_em=?").run(Date.now() - 86400000);
  assert.equal((await api(previa, porDias)).total_pedidos, 0);
  db.exec("UPDATE pedidos SET criado_em=criado_em-1");
  assert.equal((await api(previa, porDias)).total_pedidos, 0);
  assert.equal((await api(limpeza, { ...porDias, confirmar: true })).removidos, 0);
  await api("alertas/1/visto", {}, 200, "PUT");
  assert.deepEqual(await api(previa, porDias), { total_pedidos: 1, tickets_afetados: 4,
    alteracoes_afetadas: 1, vendas_desvinculadas: 1, aguarda_aprovacao_ignorados: 0 });
  await api(limpeza, porDias, 400);
  await api(limpeza, { ...porDias, confirmar: true, extra: 1 }, 400);
  db.exec("UPDATE tickets SET copia_de=4 WHERE id=3");
  await api(limpeza, { ...porDias, confirmar: true }, 409);
  assert.equal(db.prepare("SELECT pedido_id FROM vendas").pluck().get(), 1);
  db.exec("UPDATE tickets SET copia_de=2 WHERE id=3");
  const fluxo = (await fetch(origin + "/api/eventos")).text();
  assert.deepEqual(await api(limpeza, { ...porDias, confirmar: true }), {
    removidos: 1, tickets_removidos: 4, alteracoes_removidas: 1, vendas_desvinculadas: 1 });
  eventos.encerrar();
  assert.match(await fluxo, /event: pedidos\.limpos\ndata: {"removidos":1}/);
  for (const tabela of ["pedidos", "alteracoes", "tickets WHERE pedido_id IS NOT NULL"]) {
    assert.deepEqual(db.prepare("SELECT * FROM " + tabela).all(), []);
  }
  assert.deepEqual(consultar(), antes);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  assert.match(readFileSync(join(pasta, "logs", "balcao.log"), "utf8"), /pedidos_antigos_removidos/);
});

test("concluídos exige alerta visto, saída resolvida e corte opcional", async t => {
  const { api, receber, db } = await ambiente(t, "automatico");
  await receber(confirmar, "Confirmado");
  await receber(trocar, "Trocar cola por guaraná");
  assert.equal((await api(previa, concluidos)).total_pedidos, 0);
  await api("alertas/1/visto", {}, 200, "PUT");
  assert.equal((await api(previa, { ...concluidos, dias: 1 })).total_pedidos, 0);
  db.exec("UPDATE tickets SET estado='falhou' WHERE id=2");
  assert.equal((await api(previa, concluidos)).total_pedidos, 0);
  db.exec("UPDATE tickets SET estado='enviado' WHERE id=2");
  assert.equal((await api(previa, concluidos)).total_pedidos, 1);
  assert.equal((await api(limpeza, { ...concluidos, confirmar: true })).removidos, 1);
});

test("protege aprovação e nunca remove fila, envio ou saída incerta", async t => {
  const { api, receber, db } = await ambiente(t);
  await receber(confirmar, "Confirmado");
  db.exec("UPDATE pedidos SET criado_em=0");
  for (const dados of [{}, { modo: "dias" }, { ...porDias, dias: 0 }, { ...porDias, dias: 3651 },
    { ...concluidos, dias: 1.5 }, { ...concluidos, incluir_aguarda_aprovacao: 1 }]) await api(previa, dados, 400);
  const incluir = { ...porDias, incluir_aguarda_aprovacao: true, confirmar: true };
  assert.equal((await api(previa, porDias)).aguarda_aprovacao_ignorados, 1);
  assert.equal((await api(limpeza, { ...porDias, confirmar: true })).removidos, 0);
  assert.equal((await api(limpeza, { ...incluir, modo: "concluidos" })).removidos, 0);
  for (const estado of ["fila", "enviando", "incerto"]) {
    db.prepare("UPDATE tickets SET estado=?").run(estado);
    assert.equal((await api(limpeza, incluir)).removidos, 0);
  }
  db.exec("UPDATE tickets SET estado='aguarda_aprovacao'");
  assert.equal((await api(limpeza, incluir)).removidos, 1);
});

test("limpeza na inicialização depende dos dias configurados", async t => {
  const a = await ambiente(t, "automatico");
  await a.receber(confirmar, "Confirmado");
  a.db.exec("UPDATE pedidos SET criado_em=0");
  await a.reiniciar();
  assert.equal((await a.api("pedidos")).length, 1);
  await a.api("configuracao", { limpeza_pedidos_dias: 1 }, 200, "PATCH");
  await a.reiniciar();
  assert.deepEqual(await a.api("pedidos"), []);
});
