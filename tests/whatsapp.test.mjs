import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { abrirSocket } from "../dist/whatsapp/baileys.js";
import { mkdirSync, readdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { ambiente as operacao, confirmar } from "./ambiente.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { abrirBanco } from "../dist/db/conexao.js";
import { Sessoes } from "../dist/whatsapp/sessoes.js";
import { Conexao } from "../dist/whatsapp/conexao.js";
import { Eventos } from "../dist/http/eventos.js";
import { iniciar } from "../dist/main.js";

const inicio = 1700000000000;
const a = "101@s.whatsapp.net";
const b = "202@lid";
const mensagem = (id, remoteJid = a, fromMe = false, message = { conversation: String(id) }) => ({
  key: { id: String(id), remoteJid, fromMe }, message, messageTimestamp: Math.floor(Date.now() / 1000)
});
const lote = (...messages) => ({ type: "notify", messages });

async function ambiente(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: inicio });
  const db = await abrirBanco(":memory:");
  const lotes = [];
  const criar = () => new Sessoes(db, valor => lotes.push(valor), () => assert.fail("Falha local"));
  const sessoes = criar();
  t.after(() => { sessoes.encerrar(); db.close(); });
  return { db, sessoes, lotes, criar, tick: ms => t.mock.timers.tick(ms) };
}

test("silêncio independente, duas direções, duplicata normalizada e limite de 12 em 13", async t => {
  const { sessoes, lotes, tick, db } = await ambiente(t);
  sessoes.receber(lote(mensagem(1), mensagem(1, b), mensagem(1, b, true)));
  tick(5000);
  sessoes.receber(lote(...Array.from({ length: 12 }, (_, i) => mensagem(i + 2, a, i % 2 === 0))));
  tick(9000);
  sessoes.receber(lote(mensagem(1, "202:7@lid"), mensagem(1, "101:2@s.whatsapp.net")));
  tick(999);
  assert.equal(lotes.length, 0);
  tick(1);
  assert.deepEqual(lotes[0].mensagens.map(m => m.remetente), ["CLIENTE", "ATENDENTE"]);
  tick(4999);
  assert.equal(lotes.length, 1);
  tick(1);
  assert.equal(lotes.length, 2);
  assert.deepEqual(lotes[1].mensagens.map(m => m.conteudo), Array.from({ length: 12 }, (_, i) => String(i + 2)));
  assert.equal(db.prepare("SELECT count(*) FROM mensagens").pluck().get(), 15);
  assert.equal(db.prepare("SELECT count(*) FROM tickets").pluck().get(), 0);
  sessoes.pausar(true);
  sessoes.pausar(false);
  tick(1000);
  assert.equal(lotes.length, 2);
});

test("DM por LID e telefone compartilha lote e deduplicação com envelopes aninhados", async t => {
  const { sessoes, lotes, tick, db } = await ambiente(t);
  const logs = t.mock.method(console, "log", () => {});
  const envolver = (nome, message) => ({ [nome]: { message } });
  const primeira = mensagem(1, b, false, { conversation: "Suco" });
  primeira.key.senderPn = "101:3@s.whatsapp.net";
  const segunda = mensagem(2, b, false, envolver("ephemeralMessage", envolver("viewOnceMessage",
    envolver("viewOnceMessageV2", envolver("editedMessage", { extendedTextMessage: { text: "Sem gelo" } })))));
  segunda.key.remoteJidAlt = a;
  sessoes.receber(lote(primeira, mensagem(1), mensagem(5, b, true), mensagem(6, "3@g.us"),
    mensagem(7, "status@broadcast"), mensagem(8, "4@newsletter")));
  tick(5000);
  sessoes.receber(lote(segunda, mensagem(3, b, false, envolver("documentWithCaptionMessage",
    { documentMessage: { caption: "Entrega" } })), mensagem(4, a, false, { extendedTextMessage: { text: "Pode fechar" } })));
  tick(14999);
  assert.equal(lotes.length, 0);
  tick(1);
  assert.equal(lotes.length, 1);
  assert.equal(db.prepare("SELECT conversa FROM sessoes").pluck().get(), a);
  assert.deepEqual(lotes[0].mensagens.map(m => m.conteudo), ["Suco", "5", "Sem gelo", "Entrega", "Pode fechar"]);
  const saida = logs.mock.calls.map(c => c.arguments.join(" ")).join("\n");
  for (const motivo of ["grupo", "status", "newsletter", "duplicada"]) assert.ok(saida.includes(motivo));
  assert.doesNotMatch(saida, /Suco|Sem gelo|@lid|whatsapp.net/);
});

test("filtros de origem, corte, mídia, dados sensíveis e ordem por envio", async t => {
  const { sessoes, lotes, tick, db } = await ambiente(t);
  sessoes.receber({ type: "append", messages: [mensagem(1)] });
  sessoes.receber(lote(null, {}, { ...mensagem(2), messageTimestamp: inicio / 1000 - 1 },
    ...["2@g.us", "status@broadcast", "3@broadcast", "4@newsletter", "x@lid"].map(j => mensagem(3, j)),
    mensagem(4, a, false, { imageMessage: { caption: "imagem" } }),
    mensagem(5, a, false, { audioMessage: { mimetype: "audio/invalido" } }),
    mensagem(6, a, false, { call: {} }), mensagem(7, a, null)));
  assert.equal(db.prepare("SELECT count(*) FROM sessoes").pluck().get(), 0);
  tick(2000);
  const endereco = "2 x-tudo Rua 15 nº 1234, entregar às 20:30 CEP 01310-100";
  sessoes.receber(lote(mensagem(8, a, false, { conversation: "000.000.000-00" }),
    mensagem(9, a, false, { conversation: "0000 0000 0000 0000" }),
    mensagem(10, a, false, { conversation: "CVV 123" }),
    mensagem(11, a, false, { audioMessage: { mimetype: "audio/ogg; codecs=opus", bytes: "privado" } }),
    mensagem(13, a, false, { conversation: endereco }),
    { ...mensagem(12, a, true, { extendedTextMessage: { text: "Olá" } }),
      messageTimestamp: { low: inicio / 1000, high: 0 } }));
  tick(15000);
  assert.deepEqual(lotes[0].mensagens.map(m => m.conteudo), ["Olá", ...Array(3).fill("[dados sensíveis removidos]"), "[áudio]", endereco.normalize("NFKC")]);
  assert.equal(lotes[0].ultimoId, 6);
});

test("pausa persistida, lacuna descartada, retomada, cursor e expiração no limite", async t => {
  const { sessoes, lotes, tick, db, criar } = await ambiente(t);
  db.exec("UPDATE configuracao SET debounce_s=12, timeout_h=2, contexto_limite=10");
  sessoes.receber(lote(mensagem(1)));
  sessoes.pausar(true);
  sessoes.encerrar();
  const outra = criar();
  t.after(() => outra.encerrar());
  assert.equal(outra.pausada, true);
  tick(15000);
  const durante = mensagem(2);
  outra.receber(lote(durante));
  assert.equal(lotes.length, 0);
  outra.pausar(false);
  tick(1000);
  outra.receber(lote(durante, mensagem(3)));
  tick(12000);
  assert.deepEqual(lotes.at(-1).mensagens.map(m => m.conteudo), ["1", "3"]);
  db.exec("UPDATE sessoes SET ultimo_id_processado=2");
  outra.receber(lote(mensagem(4)));
  tick(12000);
  assert.deepEqual(lotes.at(-1).mensagens.map(m => m.nova), [false, false, true]);
  const abertas = db.prepare("SELECT count(*) FROM sessoes WHERE encerrada_em IS NULL").pluck();
  tick(7200000 - 12001);
  assert.equal(abertas.get(), 1);
  tick(1);
  assert.equal(abertas.get(), 0);
  outra.receber(lote(mensagem(4)));
  assert.equal(abertas.get(), 0);
  outra.receber(lote(mensagem(5)));
  tick(12000);
  assert.equal(lotes.at(-1).mensagens.length, 1);
  assert.notEqual(lotes[0].sessao, lotes.at(-1).sessao);
});

test("reinício recupera janela pendente, respeita o cursor e encerra sessões vencidas", async t => {
  const { sessoes, lotes, criar, tick, db } = await ambiente(t);
  db.exec("UPDATE configuracao SET contexto_limite=10");
  sessoes.receber(lote(...Array.from({ length: 12 }, (_, i) => mensagem(i))));
  tick(5000);
  sessoes.encerrar();
  const segunda = criar();
  tick(9999);
  assert.equal(lotes.length, 0);
  tick(1);
  assert.equal(lotes[0].mensagens.length, 10);
  assert.equal(lotes[0].mensagens[0].conteudo, "2");
  segunda.encerrar();
  db.exec("UPDATE sessoes SET ultimo_id_processado=12");
  const terceira = criar();
  tick(15000);
  assert.equal(lotes.length, 1);
  terceira.receber(lote(mensagem(13)));
  terceira.encerrar();
  tick(3 * 3600000);
  const quarta = criar();
  tick(15000);
  assert.equal(lotes.length, 1);
  assert.equal(db.prepare("SELECT count(*) FROM sessoes WHERE encerrada_em IS NULL").pluck().get(), 0);
  quarta.encerrar();
});

test("515 após QR salva credenciais e reinstala uma vez cada listener no novo socket", async t => {
  const { sessoes, tick, lotes } = await ambiente(t);
  const sockets = [];
  let gravacoes = 0;
  const baileys = {
    DisconnectReason: { restartRequired: 515, loggedOut: 401, badSession: 500 },
    useMultiFileAuthState: async () => ({ state: {}, saveCreds: async () => { gravacoes++; } }),
    default: () => {
      const ev = new EventEmitter();
      sockets.push(ev);
      return { ev, end: async () => ev.removeAllListeners() };
    }
  };
  const conexao = new Conexao("", (pasta, avisos) => abrirSocket(pasta, avisos, baileys), sessoes, new Eventos());
  t.after(() => conexao.encerrar());
  conexao.conectar();
  await setImmediate();
  sockets[0].emit("connection.update", { qr: "ficticio" });
  sockets[0].emit("creds.update", {});
  sockets[0].emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 515 } } } });
  await setImmediate();
  assert.equal(gravacoes, 1);
  tick(1000);
  await setImmediate();
  assert.equal(sockets.length, 2);
  for (const nome of ["creds.update", "connection.update", "messages.upsert"]) {
    assert.equal(sockets[1].listenerCount(nome), 1);
  }
  sockets[1].emit("connection.update", { connection: "open" });
  sockets[1].emit("messages.upsert", lote(mensagem(1, b)));
  tick(15000);
  assert.equal(lotes.length, 1);
  assert.equal(conexao.status().estado, "conectado");
});

test("reconexão crescente limitada, QR temporário, eventos antigos e logout", async t => {
  const { sessoes, tick, db } = await ambiente(t);
  const chamadas = [];
  const conexao = new Conexao("", async (_, avisos) => {
    chamadas.push(avisos);
    return async () => {};
  }, sessoes, new Eventos());
  t.after(() => conexao.encerrar());
  conexao.conectar();
  conexao.conectar();
  chamadas[0].qr("teste");
  assert.ok(conexao.status().qr);
  tick(30000);
  assert.equal(await conexao.imagem(), undefined);
  for (const segundos of [1, 2, 4, 8, 16, 32, 60, 60]) {
    const antes = chamadas.length;
    chamadas.at(-1).fechada(false);
    await setImmediate();
    tick(segundos * 1000 - 1);
    assert.equal(chamadas.length, antes);
    tick(1);
    assert.equal(chamadas.length, antes + 1);
  }
  chamadas[0].mensagens(lote(mensagem(1)));
  assert.equal(db.prepare("SELECT count(*) FROM mensagens").pluck().get(), 0);
  chamadas.at(-1).aberta();
  chamadas.at(-1).mensagens(lote(mensagem(2, b)));
  assert.equal(db.prepare("SELECT count(*) FROM mensagens").pluck().get(), 1);
  chamadas.at(-1).fechada(true);
  await setImmediate();
  tick(60000);
  assert.equal(conexao.status().estado, "desconectado");
  assert.equal(chamadas.length, 9);
});

test("HTTP local, QR sem cache, SSE sem segredos, pausa, painel e impressão simulada", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-whatsapp-"));
  let canal;
  let chamadas = 0;
  const { servidor, eventos, db } = await iniciar(pasta, 0, async (_, avisos) => {
    chamadas++;
    canal = avisos;
    return async () => {};
  });
  t.after(async () => {
    eventos.encerrar();
    await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const api = (rota, method, dados, origem = origin) => fetch(origin + "/api/" + rota, {
    method, headers: { origin: origem, "Content-Type": "application/json" },
    body: JSON.stringify(dados), signal: AbortSignal.timeout(5000)
  });
  for (const [rota, arquivo, tipo] of [
    ["/icone.svg", "public/icone.svg", /^image\/svg\+xml(?:;|$)/],
    ["/icone.png", "public/icone.png", /^image\/png(?:;|$)/],
    ["/favicon.ico", "scripts/balcao.ico", /^image\/(?:x-icon|vnd\.microsoft\.icon)(?:;|$)/]
  ]) {
    const resposta = await fetch(origin + rota);
    assert.equal(resposta.status, 200, rota);
    assert.match(resposta.headers.get("content-type"), tipo);
    assert.deepEqual(Buffer.from(await resposta.arrayBuffer()), readFileSync(arquivo));
  }
  const pagina = await (await fetch(origin)).text();
  for (const botao of ["Conectar QR Code", "Pausar Leitura", "Imprimir Cupom de Teste"]) assert.ok(pagina.includes(botao));
  const fluxo = await api("eventos");
  const texto = fluxo.text();
  assert.equal((await api("whatsapp/qr")).status, 404);
  assert.equal((await api("whatsapp/conectar", "POST", {}, "http://outra.invalid")).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await api("whatsapp/conectar", "POST", {})).status, 202);
  assert.equal(chamadas, 1);
  canal.qr("segredo-qr");
  const qr = await api("whatsapp/qr");
  assert.equal(qr.headers.get("cache-control"), "no-store");
  assert.equal(qr.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await qr.arrayBuffer()).toString("hex", 0, 4), "89504e47");
  canal.aberta({ numero: "(38) 99999-9999", conta: "Balcão" });
  assert.equal((await api("whatsapp/qr")).status, 404);
  canal.mensagens(lote(mensagem("segredo-mensagem")));
  assert.equal((await api("whatsapp/pausa", "PUT", { pausada: 1 })).status, 400);
  assert.deepEqual(await (await api("whatsapp/pausa", "PUT", { pausada: true })).json(), { pausada: true });
  canal.mensagens(lote(mensagem(2)));
  assert.equal(db.prepare("SELECT count(*) FROM mensagens").pluck().get(), 1);
  const status = await (await api("status")).json();
  assert.equal(status.whatsapp.numero, "(38) 99999-9999");
  assert.equal(status.whatsapp.conta, "Balcão");
  assert.equal(status.pausada, true);
  assert.equal(status.whatsapp.estado, "conectado");
  assert.equal(status.gemini.estado, "inativo");
  assert.deepEqual(await (await api("whatsapp/pausa", "PUT", { pausada: false })).json(), { pausada: false });
  assert.equal((await api("impressora/teste", "POST", { chave_operacao: "teste" })).status, 202);
  assert.equal((await (await api("status")).json()).impressora.estado, "simulado");
  canal.fechada(false);
  await setImmediate();
  assert.equal((await (await api("status")).json()).whatsapp.estado, "reconectando");
  await api("whatsapp/conectar", "POST", {});
  assert.equal(chamadas, 2);
  canal.qr("segredo-novo");
  assert.equal((await api("whatsapp/desconectar", "POST", { extra: 1 })).status, 400);
  const resposta = await api("whatsapp/desconectar", "POST", {});
  assert.equal(resposta.status, 200);
  assert.deepEqual(await resposta.json(), { estado: "desconectado", qr: false, numero: null, conta: null,
    mensagem: "Desconectado. Conecte novamente pelo QR Code." });
  writeFileSync(join(pasta, "auth_baileys/ficticia"), "teste");
  assert.equal((await api("whatsapp/desconectar", "POST", {})).status, 200);
  assert.ok(readdirSync(pasta).some(p => p.startsWith("auth_encerrada_")));
  assert.deepEqual(readdirSync(join(pasta, "auth_baileys")), []);
  eventos.encerrar();
  const sse = await texto;
  assert.match(sse, /event: whatsapp.qr/);
  assert.match(sse, /event: status/);
  assert.match(sse, /"disponivel":false/);
  assert.match(sse, /"estado":"desconectado"/);
  assert.doesNotMatch(sse + JSON.stringify(status) + readFileSync(join(pasta, "logs", "balcao.log"), "utf8"), /segredo-/);
});


test("telefone, dispositivos, LID alternativo e nomes protegidos", async () => {
  const { extrairTelefoneJid, identificarCliente } = await import("../dist/whatsapp/telefone.js");
  const { entradas } = await import("../dist/whatsapp/entrada.js");
  const pn = "5538999999999:2@s.whatsapp.net";
  assert.equal(extrairTelefoneJid(pn), "(38) 99999-9999");
  assert.equal(extrairTelefoneJid("553832221234@c.us"), "(38) 3222-1234");
  assert.equal(extrairTelefoneJid("14155550123@s.whatsapp.net"), "14155550123");
  for (const valor of [null, b, "123456789@lid", "123456789@g.us", "123456789@broadcast", "123@c.us"]) {
    assert.equal(extrairTelefoneJid(valor), "");
  }
  for (const campo of ["remoteJidAlt", "senderPn", "participantAlt"]) {
    const m = mensagem(1, b);
    m.key[campo] = pn;
    m.pushName = " Maria ";
    const [entrada] = entradas(lote(m), 0);
    assert.equal(entrada.telefone, "(38) 99999-9999");
    assert.equal(entrada.nomeContato, "Maria");
  }
  assert.equal(identificarCliente({ telefone: b, nomeCliente: b, nomeContato: "Maria" }).cliente_principal, "Maria");
  for (const pushName of ["202", b, pn, "CVV 123", "[dados sensíveis removidos]"]) {
    const [entrada] = entradas(lote({ ...mensagem(1, b), pushName }), 0);
    assert.equal(entrada.nomeContato, "");
  }
});

test("Baileys resolve LID com eventos e consulta assíncrona sem perder a sessão", async t => {
  const { sessoes, db } = await ambiente(t);
  const ev = new EventEmitter();
  const pn = "5538999999999@s.whatsapp.net";
  const baileys = {
    useMultiFileAuthState: async () => ({ state: {} }),
    default: () => ({ ev, user: { id: pn, name: "Loja" }, end() {},
      signalRepository: { lidMapping: { getPNForLID: async lid => lid === b ? pn : undefined } } })
  };
  const c = new Conexao("", (p, a) => abrirSocket(p, a, baileys), sessoes, new Eventos());
  t.after(() => c.encerrar());
  c.conectar();
  await setImmediate();
  ev.emit("connection.update", { connection: "open" });
  assert.equal(c.status().numero, "(38) 99999-9999");
  assert.equal(c.status().conta, "Loja");
  ev.emit("messages.upsert", lote(mensagem(1, b), mensagem(2, "203@lid")));
  await setImmediate();
  ev.emit("lid-mapping.update", { lid: "203@lid", pn: "553832221234@s.whatsapp.net" });
  ev.emit("messages.upsert", lote(mensagem(1, pn)));
  assert.deepEqual(db.prepare("SELECT cliente_telefone FROM sessoes ORDER BY id").pluck().all(),
    ["(38) 99999-9999", "(38) 3222-1234"]);
  assert.equal(db.prepare("SELECT count(*) FROM mensagens").pluck().get(), 2);
});

async function conectarSocket(t, ws) {
  const ctx = await ambiente(t);
  const pasta = mkdtempSync(join(tmpdir(), "balcao-auth-"));
  const auth = join(pasta, "auth_baileys");
  mkdirSync(auth);
  writeFileSync(join(auth, "creds.json"), "ficticio");
  const sockets = [], fechamentos = [], avisos = [];
  const eventos = new Eventos();
  t.mock.method(eventos, "status", (estado, mensagem) => avisos.push({ estado, mensagem }));
  const baileys = {
    useMultiFileAuthState: async () => ({ state: {} }),
    DisconnectReason: { loggedOut: 401, connectionReplaced: 440 },
    default: opcoes => {
      assert.equal(opcoes.markOnlineOnConnect, false);
      const socket = { ev: new EventEmitter(), ws, end: t.mock.fn(), logout: t.mock.fn(),
        sendMessage: t.mock.fn(), sendPresenceUpdate: t.mock.fn(), readMessages: t.mock.fn() };
      sockets.push(socket);
      return socket;
    }
  };
  const conexao = new Conexao(auth, async (p, a) => {
    const fechar = await abrirSocket(p, a, baileys);
    return (...args) => {
      const fim = fechar(...args);
      fechamentos.push(fim);
      return fim;
    };
  }, ctx.sessoes, eventos);
  t.after(async () => {
    conexao.encerrar();
    await setImmediate();
    await Promise.all(fechamentos);
    rmSync(pasta, { recursive: true, force: true });
  });
  conexao.conectar();
  await setImmediate();
  sockets[0].ev.emit("connection.update", { connection: "open" });
  return { ...ctx, conexao, sockets, avisos, fechamentos, pasta, auth };
}

for (const codigo of [401, 440, "manual"]) test("desconexão " + codigo + " respeita credenciais e interrompe reconexão", async t => {
  const { conexao, sockets, avisos, fechamentos, pasta, auth, tick } = await conectarSocket(t);
  if (codigo === "manual") await conexao.desconectar();
  else sockets[0].ev.emit("connection.update", { connection: "close",
    lastDisconnect: { error: { output: { statusCode: codigo } } } });
  await setImmediate();
  await Promise.all(fechamentos);
  tick(120000);
  await setImmediate();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].end.mock.callCount(), 1);
  assert.equal(sockets[0].logout.mock.callCount(), Number(codigo === "manual"));
  assert.equal(avisos.at(-1).estado, "desconectado");
  assert.match(avisos.at(-1).mensagem, /QR Code/);
  assert.equal(conexao.status().qr, false);
  const rotacoes = readdirSync(pasta).filter(nome => nome.startsWith("auth_encerrada_"));
  assert.equal(rotacoes.length, Number(codigo !== 440));
  assert.deepEqual(readdirSync(auth), codigo === 440 ? ["creds.json"] : []);
  const original = codigo === 440 ? auth : join(pasta, rotacoes[0]);
  assert.equal(readFileSync(join(original, "creds.json"), "utf8"), "ficticio");
});

for (const modo of ["fechado", "sem pong", "com pong", "sem ws"]) test("watchdog passivo com transporte " + modo, async t => {
  const ws = modo === "sem ws" ? undefined : new EventEmitter();
  if (ws) {
    ws.readyState = modo === "fechado" ? 3 : 1;
    ws.ping = t.mock.fn(() => { if (modo === "com pong") ws.emit("pong"); });
  }
  const { conexao, sockets, tick, auth } = await conectarSocket(t, ws);
  const primeiro = sockets[0];
  tick(45000);
  await setImmediate();
  if (modo === "sem pong") {
    tick(4999);
    assert.equal(conexao.status().estado, "conectado");
    tick(1);
    await setImmediate();
  }
  const queda = modo === "fechado" || modo === "sem pong";
  assert.equal(conexao.status().estado, queda ? "reconectando" : "conectado");
  assert.equal(primeiro.end.mock.callCount(), Number(queda));
  if (ws) {
    assert.equal(ws.ping.mock.callCount(), Number(modo !== "fechado"));
    assert.equal(ws.listenerCount("pong"), Number(!queda));
  }
  tick(1000);
  await setImmediate();
  assert.equal(sockets.length, queda ? 2 : 1);
  assert.equal(primeiro.ev.listenerCount("messages.upsert"), Number(!queda));
  assert.deepEqual(readdirSync(auth), ["creds.json"]);
  for (const metodo of ["logout", "sendMessage", "sendPresenceUpdate", "readMessages"]) {
    assert.equal(primeiro[metodo].mock.callCount(), 0);
  }
});

test("sincronização na abertura e reconexão aceita 600 s e recusa 601 s sem recuperar histórico anterior ao boot", async t => {
  const { sessoes, tick, lotes, db } = await ambiente(t);
  const atrasada = (id, segundos) => ({ ...mensagem(id), messageTimestamp: Date.now() / 1000 - segundos });
  sessoes.aoConectar();
  sessoes.receber(lote(atrasada("anterior", 1), mensagem("agora")));
  for (const fase of ["abertura", "reconexao"]) {
    tick(700000);
    sessoes.aoConectar();
    sessoes.receber(lote(atrasada(fase + "-velha", 601), atrasada(fase, 600), atrasada(fase + "-nova", 3)));
    tick(15000);
  }
  assert.deepEqual(lotes.at(-1).mensagens.map(m => m.conteudo),
    ["agora", "abertura", "abertura-nova", "reconexao", "reconexao-nova"]);
  assert.equal(db.prepare("SELECT count(*) FROM pedidos").pluck().get(), 0);
});

test("message_id persiste entre reinícios e deduplica LID e telefone sem confundir clientes", async t => {
  const { sessoes, db, criar } = await ambiente(t);
  const pn = "5538999999999@s.whatsapp.net", outro = "5538999999998@s.whatsapp.net";
  const enviar = (s, jid) => s.receber(lote(mensagem("mesmo", jid)));
  enviar(sessoes, b);
  enviar(sessoes, b);
  sessoes.registrarMapeamento(b, pn);
  sessoes.encerrar();
  const nova = criar();
  t.after(() => nova.encerrar());
  enviar(nova, pn);
  enviar(nova, b);
  enviar(nova, outro);
  const rows = db.prepare("SELECT conversa, message_id FROM mensagens JOIN sessoes ON sessoes.id=sessao_id ORDER BY mensagens.id").all();
  assert.deepEqual(rows, [{ conversa: b, message_id: "mesmo" }, { conversa: outro, message_id: "mesmo" }]);
});

test("áudios e anexos têm limites e são liberados ao encerrar", async t => {
  const { sessoes } = await ambiente(t);
  t.mock.method(console, "log", () => {});
  sessoes.receber(lote(...Array.from({ length: 501 }, (_, i) =>
    mensagem(i, i + "@lid", false, { imageMessage: {} }))));
  assert.equal(sessoes.anexosVistos.size, 500);
  assert.equal(sessoes.anexosPendentes.size, 500);
  sessoes.receber(lote(...Array.from({ length: 13 }, (_, i) =>
    mensagem(i, a, false, { audioMessage: { mimetype: "audio/ogg", mediaKey: Buffer.alloc(32) } }))));
  assert.deepEqual([...sessoes.midias(1).keys()], Array.from({ length: 12 }, (_, i) => i + 2));
  sessoes.encerrar();
  for (const mapa of [sessoes.midias(1), sessoes.anexosVistos, sessoes.anexosPendentes, sessoes.tempos]) {
    assert.equal(mapa.size, 0);
  }
});

const anexos = { imagem: { imageMessage: {} }, pdf: { documentMessage: { mimetype: "application/pdf" } } };
for (const [antes, depois] of [["imagem", "pdf"], ["pdf", "imagem"]]) {
  test("Pix " + antes + " pendente e " + depois + " após confirmação, sem mensagem fantasma", async t => {
    const { api, db, receber, canal, origin, eventos } = await operacao(t);
    const anexo = (id, tipo, fromMe = false) => canal.mensagens(lote(mensagem(id, a, fromMe, anexos[tipo])));
    const conferir = async tipo => {
      assert.deepEqual(db.prepare("SELECT anexo_recebido, anexo_tipo FROM sessoes").get(),
        { anexo_recebido: 1, anexo_tipo: tipo });
      for (const p of [(await api("pedidos"))[0], await api("pedidos/1")]) {
        assert.equal(p.anexo_recebido, true);
        assert.equal(p.anexo_tipo, tipo);
      }
    };
    anexo("antes", antes);
    assert.equal(db.prepare("SELECT count(*) FROM sessoes").pluck().get(), 0);
    assert.equal(db.prepare("SELECT count(*) FROM mensagens").pluck().get(), 0);
    await receber(confirmar, "Confirmado");
    await conferir(antes);
    const fluxo = (await fetch(origin + "/api/eventos")).text();
    anexo("depois", depois);
    anexo("depois", depois);
    anexo("enviado", antes, true);
    await conferir(depois);
    assert.equal(db.prepare("SELECT count(*) FROM mensagens").pluck().get(), 1);
    canal.mensagens(lote(mensagem("legenda", a, false, { documentWithCaptionMessage: { message: {
      documentMessage: { fileName: "pix.PDF", caption: "Segue o comprovante" }
    } } })));
    await conferir("pdf");
    assert.deepEqual(db.prepare("SELECT conteudo FROM mensagens ORDER BY id").pluck().all(),
      ["Confirmado", "Segue o comprovante"]);
    assert.equal((await api("tickets")).length, 1);
    eventos.encerrar();
    const sse = await fluxo;
    assert.equal(sse.match(/event: pedido\.atualizado\ndata: {"pedido_id":1,"estado":"confirmado"}/g)?.length, 2);
    assert.doesNotMatch(sse, /comprovante|pix\.PDF/);
  });
}

test("o comprovante de um pedido não aparece em outros pedidos da mesma sessão", async t => {
  const { api, receber, canal } = await operacao(t);
  await receber(confirmar, "Confirmado");
  await receber(confirmar, "Outro pedido confirmado");
  canal.mensagens(lote(mensagem("pix", a, false, anexos.imagem)));
  await receber(confirmar, "Outro pedido confirmado");
  const lista = await api("pedidos");
  assert.deepEqual(lista.map(p => [p.id, p.anexo_recebido, p.anexo_tipo]), [
    [3, false, ""], [2, true, "imagem"], [1, false, ""]
  ]);
  for (const p of lista) {
    const detalhe = await api("pedidos/" + p.id);
    assert.equal(detalhe.anexo_recebido, p.anexo_recebido);
    assert.equal(detalhe.anexo_tipo, p.anexo_tipo);
  }
});
