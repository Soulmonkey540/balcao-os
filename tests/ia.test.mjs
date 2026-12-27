import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { iniciar } from "../dist/main.js";
import { abrirBanco } from "../dist/db/conexao.js";
import { Interpretacao } from "../dist/ia/interpretacao.js";
import { consultar } from "../dist/ia/gemini.js";
import { contrato } from "../dist/ia/contrato.js";
import { validar } from "../dist/ia/validar.js";
import { Eventos } from "../dist/http/eventos.js";
import { Sessoes } from "../dist/whatsapp/sessoes.js";

const modelo = "gemini-2.5-flash-lite";
const chave = "segredo-ficticio";
const pedido = nome => ({
  nome_cliente: "", endereco: "", pagamento: "Pix", observacoes: "", horario: "",
  itens: nome ? [{ nome, quantidade: 1, observacao: "" }] : []
});
const ultimo = { estado: "confirmado", atual: pedido("Cola"), diferencas: [] };
const retorno = (acao = "ignorar", nome = "") => ({
  acao, confianca: "alta", resumo_curto: "Resumo fictício.", pedido: pedido(nome),
  alteracao: { houve_troca: false, aviso_operador: "", diferencas: [] }
});
const troca = { ...retorno("alteracao_pos_pedido", "Guaraná"), alteracao: {
  houve_troca: true, aviso_operador: "Troca de bebida", diferencas: ["Trocar cola por guaraná"]
} };
const cancelar = { ...retorno("cancelamento_pos_pedido"), alteracao: {
  houve_troca: false, aviso_operador: "Cancelar pedido", diferencas: ["Cancelamento integral"]
} };
const lote = conteudo => ({ sessao: 1, ultimoId: 1, cursor: 0,
  mensagens: [{ id: 1, remetente: "CLIENTE", tipo: "texto", nova: true, conteudo }] });
const resposta = valor => Response.json({ candidates: [
  { finishReason: "STOP", content: { parts: [{ text: JSON.stringify(valor) }] } }
] });

test("o JSON Schema enviado corresponde ao plano e as cinco ações passam pelo cliente e pela validação", async () => {
  const plano = readFileSync("docs/PLANO_MVP.md", "utf8").replaceAll("\r\n", "\n").split("### JSON Schema da saída")[1];
  assert.deepEqual(contrato, JSON.parse(plano.split("json\n")[1].split("\n" + String.fromCharCode(96))[0]));
  for (const [valor, frase] of [[retorno(), "Olá"], [retorno("em_andamento"), "Quanto custa?"],
    [retorno("pedido_confirmado", "Cola"), "Pode fechar"], [troca, "Troca a cola por guaraná"],
    [cancelar, "Cancela tudo"]]) {
    const dados = await consultar(modelo, chave, "{}", new AbortController().signal, assert.fail,
      { enviar: async () => resposta(valor) });
    assert.deepEqual(validar(dados, lote(frase), valor.alteracao.aviso_operador ? ultimo : undefined), valor);
  }
});

test("recusa estrutura, dados indevidos, contradições, baixa confiança e mudanças sem evidência", () => {
  const confirmar = retorno("pedido_confirmado", "Cola");
  for (const alterar of [
    r => r.extra = true, r => r.pedido.itens[0].extra = true, r => delete r.pedido.horario,
    r => r.confianca = "baixa", r => r.acao = "imprimir", r => r.alteracao.houve_troca = 1,
    r => r.resumo_curto = " ", r => r.pedido.pagamento = "4111 1111 1111 1111",
    r => r.pedido.observacoes = "123.456.789-10", r => r.pedido.nome_cliente = "CVV 123",
    r => r.pedido.endereco = "\x1b@", r => r.pedido.itens[0].nome = " ",
    ...[0, -1, 1.2, "1", Number.MAX_SAFE_INTEGER + 1].map(q => r => r.pedido.itens[0].quantidade = q)
  ]) {
    const alterado = structuredClone(confirmar);
    alterar(alterado);
    assert.throws(() => validar(alterado, lote("Confirmado")));
  }
  assert.throws(() => validar(confirmar, lote("Pode fechar?")));
  assert.throws(() => validar(retorno("pedido_confirmado"), lote("Confirmado")));
  assert.throws(() => validar(troca, lote("Trocar")));
  assert.throws(() => validar(troca, lote("Não troca"), ultimo));
  assert.throws(() => validar(troca, lote("Pode trocar?"), ultimo));
  assert.throws(() => validar(troca, lote("Troca"), { ...ultimo, estado: "cancelado" }));
  assert.throws(() => validar({ ...troca, pedido: pedido("COLA") }, lote("Troca"), ultimo));
  for (const diferencas of [[], [" "], ["Mudou"], ["Retirar pão"], ["Retirar 1 pão"]]) {
    assert.throws(() => validar({ ...troca, alteracao: { ...troca.alteracao, diferencas } }, lote("Troca"), ultimo));
  }
  assert.throws(() => validar(cancelar, lote("Trocar"), ultimo));
  assert.throws(() => validar(cancelar, lote("Cancela só a cola"), ultimo));
  assert.equal(validar(confirmar, lote("Confirmado"), ultimo).acao, "ignorar");
  assert.throws(() => validar(retorno("pedido_confirmado", "Suco"), lote("Confirmado"), ultimo));
  assert.throws(() => validar(confirmar, lote("Confirmado, mas cancela tudo")));
  assert.throws(() => validar({ ...cancelar, pedido: pedido("Suco") }, lote("Cancela tudo"), ultimo));
});

test("429 respeita Retry-After e recupera, 400 e JSON inválido encerram sem repetição", async () => {
  const pausas = [];
  let n = 0;
  const chamar = enviar => consultar(modelo, chave, "{}", new AbortController().signal, () => {}, {
    enviar, aguardar: async ms => pausas.push(ms)
  });
  assert.deepEqual(await chamar(async () => ++n === 1 ?
    new Response(null, { status: 429, headers: { "Retry-After": "5" } }) : resposta(retorno())), retorno());
  await assert.rejects(chamar(async () => new Response(null, { status: 400 })));
  await assert.rejects(chamar(async () => new Response("{")));
  await assert.rejects(chamar(async () => Response.json({ candidates: [] })));
  assert.deepEqual(pausas, [5000]);
});

function mensagem(id, message, fromMe = false) {
  return { key: { id, remoteJid: "101@s.whatsapp.net", fromMe }, message,
    messageTimestamp: Math.floor(Date.now() / 1000) };
}

test("painel e SQLite em disco, áudio transitório, catálogo opcional, SSE e falha persistente", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-ia-"));
  let canal;
  const chamadas = [], esperas = [];
  const { servidor, db, eventos, lotes } = await iniciar(pasta, 0, async (_, avisos) => {
    canal = avisos;
    return async () => {};
  }, {
    baixar: async () => Buffer.from("voz-ficticia"),
    enviar: async (url, opcoes) => {
      chamadas.push({ url, ...opcoes });
      return chamadas.length === 1 ? resposta(retorno("em_andamento")) :
        new Response("segredo-provedor", { status: 503 });
    },
    aguardar: async ms => esperas.push(ms)
  });
  t.after(async () => {
    eventos.encerrar();
    await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const api = (rota, method, dados) => fetch(origin + rota, {
    method, headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(dados)
  });
  const fluxo = (await api("/api/eventos")).text();
  const config = await api("/api/configuracao", "PATCH", {
    gemini_modelo: modelo, gemini_chave: chave, incluir_catalogo: true, cardapio_regras: "Entrega local"
  });
  assert.equal(config.status, 200);
  assert.doesNotMatch(await config.text(), /segredo/);
  db.exec("INSERT INTO produtos(nome,preco_centavos,ativo) VALUES ('Suco',12345,1),('Oculto',100,0)");
  await api("/api/whatsapp/conectar", "POST", {});
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const resultados = [];
  lotes.on("interpretacao", r => resultados.push(r));
  canal.mensagens({ type: "notify", messages: [
    mensagem("a", { conversation: "segredo-conversa" }, true),
    mensagem("b", { audioMessage: { mimetype: "audio/ogg; codecs=opus", mediaKey: Buffer.alloc(32) } }),
    mensagem("c", { conversation: "123.456.789-10" })
  ] });
  t.mock.timers.tick(15000);
  await setImmediate();
  assert.equal(resultados.length, 1);
  const { url, headers, body } = chamadas[0];
  assert.ok(url.endsWith(modelo + ":generateContent"));
  assert.equal(headers["x-goog-api-key"], chave);
  assert.doesNotMatch(url + body, /segredo-ficticio|12345|Oculto|whatsapp.net|123\.456|mediaKey/);
  for (const campo of ["CLIENTE", "ATENDENTE", "Entrega local", "Suco", "audio/ogg",
    Buffer.from("voz-ficticia").toString("base64")]) assert.ok(body.includes(campo));
  assert.deepEqual(JSON.parse(body).generationConfig.responseJsonSchema, contrato);
  assert.equal(db.prepare("SELECT conteudo FROM mensagens WHERE tipo='audio'").pluck().get(), "[áudio]");
  canal.mensagens({ type: "notify", messages: [mensagem("d", { conversation: "Outro item" })] });
  t.mock.timers.tick(15000);
  await setImmediate();
  t.mock.timers.reset();
  assert.equal(chamadas.length, 5);
  assert.deepEqual(esperas, [1000, 2000, 4000]);
  assert.equal(db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 3);
  for (const tabela of ["tickets", "pedidos", "alteracoes"]) {
    assert.equal(db.prepare("SELECT count(*) FROM " + tabela).pluck().get(), 0);
  }
  const status = await (await api("/api/status")).json();
  assert.equal(status.gemini.estado, "revisao");
  assert.match(await (await api("/")).text(), /name="gemini_chave"/);
  assert.doesNotMatch(await (await api("/apps/catalogo")).text(), /gemini_chave|configuracoes.js/);
  eventos.encerrar();
  const sse = await fluxo;
  assert.match(sse, /"componente":"gemini","estado":"espera"/);
  assert.doesNotMatch(sse + JSON.stringify(status) + readFileSync(join(pasta, "logs", "balcao.log"), "utf8"),
    /segredo-|voz-ficticia|123\.456/);
});

async function ambiente(t, enviar) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1700000000000 });
  const db = await abrirBanco(":memory:");
  db.prepare("UPDATE configuracao SET gemini_chave = ?, gemini_modelo = ?").run(chave, modelo);
  const resultados = [];
  const ia = new Interpretacao(db, new Eventos(), r => resultados.push(r), { enviar });
  const criar = () => new Sessoes(db, l => ia.analisar(l, sessoes.midias(l.sessao)), assert.fail,
    id => ia.invalidar(id));
  let sessoes = criar();
  t.after(() => { sessoes.encerrar(); db.close(); });
  return {
    db, ia, resultados, sessoes,
    reiniciar() { sessoes.encerrar(); sessoes = criar(); },
    async aguardar(ms = 15000) { t.mock.timers.tick(ms); await setImmediate(); }
  };
}

test("mensagem nova e pausa abortam chamadas antigas, retomada só aceita a janela atual", async t => {
  const pendentes = [];
  const { sessoes, resultados, aguardar, db } = await ambiente(t, (_, { signal }) =>
    new Promise(resolve => pendentes.push({ signal, resolve })));
  const receber = id => sessoes.receber({ type: "notify", messages: [mensagem(id, { conversation: id })] });
  receber("a");
  await aguardar();
  receber("b");
  assert.equal(pendentes[0].signal.aborted, true);
  pendentes[0].resolve(resposta(retorno()));
  await aguardar();
  sessoes.pausar(true);
  assert.equal(pendentes[1].signal.aborted, true);
  pendentes[1].resolve(resposta(retorno()));
  await aguardar();
  assert.equal(resultados.length, 0);
  sessoes.pausar(false);
  await aguardar(1);
  pendentes[2].resolve(resposta(retorno()));
  await setImmediate();
  assert.equal(resultados.length, 1);
  assert.equal(db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 2);
});

test("áudio ausente após reiniciar exige revisão sem chamar o Gemini nem avançar o cursor", async t => {
  let chamadas = 0;
  const { sessoes, reiniciar, aguardar, ia, db } = await ambiente(t, async () => {
    chamadas++;
    return resposta(retorno());
  });
  sessoes.receber({ type: "notify", messages: [
    mensagem("voz", { audioMessage: { mimetype: "audio/ogg", mediaKey: Buffer.alloc(32) } })
  ] });
  reiniciar();
  await aguardar();
  assert.equal(chamadas, 0);
  assert.equal(ia.status().estado, "revisao");
  assert.equal(db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 0);
});

test("último pedido vem da sessão, sem catálogo por padrão e com alerta persistente", async t => {
  let contexto;
  const { sessoes, resultados, aguardar, db } = await ambiente(t, async (_, { body }) => {
    contexto = JSON.parse(JSON.parse(body).contents[0].parts[0].text);
    return resposta(troca);
  });
  sessoes.receber({ type: "notify", messages: [mensagem("original", { conversation: "Confirmado" })] });
  db.prepare(`INSERT INTO pedidos(sessao_id,lote_final_id,estado,confianca,resumo_curto,
    original_json,atual_json,criado_em,atualizado_em) VALUES(1,1,'confirmado','alta','Resumo',?,?,1,1)`
  ).run(JSON.stringify(ultimo.atual), JSON.stringify(ultimo.atual));
  db.exec("UPDATE sessoes SET ultimo_id_processado=1");
  db.exec(`INSERT INTO tickets(chave_origem,tipo,pedido_id,estado,previa,escpos,transporte,destino,criado_em,atualizado_em)
    VALUES ('original','pedido',1,'simulado','{}',X'00','simulador','',1,1)`);
  sessoes.receber({ type: "notify", messages: [mensagem("troca", { conversation: "Trocar cola por guaraná" })] });
  await aguardar();
  assert.deepEqual(contexto.ultimo_pedido, ultimo);
  assert.ok(!("catalogo" in contexto));
  assert.deepEqual(resultados[0].interpretacao, troca);
  assert.equal(db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 2);
  assert.equal(db.prepare("SELECT count(*) FROM alteracoes").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM tickets").pluck().get(), 2);
});

test("POST /api/gemini/teste valida chave informada, salva, erros e não vaza segredo", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-ia-teste-"));
  const chavesRecebidas = [];
  let falhar = false;
  const { servidor, eventos } = await iniciar(pasta, 0, async () => async () => {}, {
    enviar: async (_url, opcoes) => {
      chavesRecebidas.push(opcoes.headers["x-goog-api-key"]);
      if (falhar) return new Response("erro-com-" + opcoes.headers["x-goog-api-key"], { status: 503 });
      return resposta(retorno("ignorar"));
    }
  });
  t.after(async () => {
    eventos.encerrar();
    await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const post = (rota, dados, method = "POST") => fetch(origin + rota, {
    method, headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(dados)
  });

  // Sem chave salva nem informada -> 400
  const semChave = await post("/api/gemini/teste", {});
  assert.equal(semChave.status, 400);

  // Campo extra -> 400
  assert.equal((await post("/api/gemini/teste", { extra: true })).status, 400);

  // Chave informada sem gravar -> 200
  const chaveTemp = "chave-temp-nao-salvar";
  const okInformada = await post("/api/gemini/teste", { gemini_chave: chaveTemp, gemini_modelo: modelo });
  assert.equal(okInformada.status, 200);
  const textoInformada = await okInformada.text();
  assert.doesNotMatch(textoInformada, /chave-temp-nao-salvar/);
  const jsonInformada = JSON.parse(textoInformada);
  assert.equal(jsonInformada.ok, true);
  assert.equal(jsonInformada.modelo, modelo);
  assert.equal(typeof jsonInformada.latencia_ms, "number");

  // Salva chave no banco e testa com {}
  assert.equal((await post("/api/configuracao", { gemini_chave: chave, gemini_modelo: modelo }, "PATCH")).status, 200);
  const okSalva = await post("/api/gemini/teste", {});
  assert.equal(okSalva.status, 200);
  assert.doesNotMatch(await okSalva.text(), new RegExp(chave));

  // Falha do provedor -> 503 sem repetição e sem vazar a chave
  falhar = true;
  const chamadasAntes = chavesRecebidas.length;
  const erroProvedor = await post("/api/gemini/teste", {});
  assert.equal(erroProvedor.status, 503);
  assert.equal(chavesRecebidas.length - chamadasAntes, 1);
  assert.doesNotMatch(await erroProvedor.text(), new RegExp(chave));
  assert.deepEqual(chavesRecebidas, [chaveTemp, chave, chave]);
});
