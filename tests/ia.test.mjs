import { detalhe } from "../dist/pedidos/pedidos.js";
import { montarInstrucao } from "../dist/ia/prompt.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { iniciar } from "../dist/main.js";
import { abrirBanco } from "../dist/db/conexao.js";
import { Interpretacao } from "../dist/ia/interpretacao.js";
import { consultar, ErroGemini, testarConexao } from "../dist/ia/gemini.js";
import { contrato } from "../dist/ia/contrato.js";
import { validar } from "../dist/ia/validar.js";
import { Eventos } from "../dist/http/eventos.js";
import { Sessoes } from "../dist/whatsapp/sessoes.js";
import { sanitizar } from "../dist/whatsapp/entrada.js";
import { ambiente as operacao, confirmar } from "./ambiente.mjs";

const modelo = "gemini-3.5-flash-lite";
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
const baseModelos = "https://generativelanguage.googleapis.com/v1beta/models/";

test("teste de chave e interpretação usam o mesmo modelo na URL, com ou sem models/", async () => {
  for (const nome of [modelo, "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-latest", "gemini-flash-lite-latest"]) {
    for (const entrada of [nome, "  models/" + nome + "  "]) {
      const chamadas = [];
      const enviar = async (url, { method, headers, body }) => {
        chamadas.push({ url, method, headers, body });
        return resposta(retorno());
      };
      const { signal } = new AbortController();
      assert.equal(await testarConexao(chave, entrada, signal, { enviar }), nome);
      await consultar(entrada, chave, "{}", signal, assert.fail, { enviar });
      assert.deepEqual(chamadas, [
        { url: baseModelos + nome + ":generateContent", method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
          body: JSON.stringify({ contents: [{ parts: [{ text: "ok" }] }], generationConfig: { maxOutputTokens: 1 } }) },
        { url: baseModelos + nome + ":generateContent", method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": chave }, body: "{}" }
      ]);
    }
  }
});

test("teste de chave exige resposta de geração e rejeita só metadados", async () => {
  for (const [dados, status] of [[{}, 502], [{ supportedGenerationMethods: ["generateContent"] }, 502]]) {
    await assert.rejects(testarConexao(chave, modelo, new AbortController().signal,
      { enviar: async () => Response.json(dados) }), { status });
  }
});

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
    r => r.acao = "imprimir", r => r.alteracao.houve_troca = 1,
    r => r.resumo_curto = " ", r => r.pedido.pagamento = "4111 1111 1111 1111",
    r => r.pedido.observacoes = "123.456.789-10", r => r.pedido.nome_cliente = "CVV 123",
    r => r.pedido.endereco = "\x1b@", r => r.pedido.itens[0].nome = " ",
    ...[0, -1, 1.2, "1", Number.MAX_SAFE_INTEGER + 1].map(q => r => r.pedido.itens[0].quantidade = q)
  ]) {
    const alterado = structuredClone(confirmar);
    alterar(alterado);
    assert.throws(() => validar(alterado, lote("Confirmado")));
  }
  assert.throws(() => validar({ ...troca, confianca: "baixa" }, lote("Troca a cola por guaraná"), ultimo));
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
  assert.equal(n, 2);
  const cotaLonga = async () => {
    n++;
    return new Response(null, { status: 429, headers: { "Retry-After": "61" } });
  };
  await assert.rejects(chamar(cotaLonga), { status: 429 });
  assert.equal(n, 3);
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
  const rigor = () => db.prepare("SELECT ia_nivel_rigor FROM configuracao").pluck().get();
  assert.equal(rigor(), "equilibrado");
  for (const ia_nivel_rigor of ["muito_liberal", "rigoroso", "equilibrado", "invalido"]) {
    const r = await api("/api/configuracao", "PATCH", { ia_nivel_rigor });
    assert.equal(r.status, ia_nivel_rigor === "invalido" ? 400 : 200);
    assert.equal(rigor(), ia_nivel_rigor === "invalido" ? "equilibrado" : ia_nivel_rigor);
  }
  const fluxo = (await api("/api/eventos")).text();
  const config = await api("/api/configuracao", "PATCH", {
    gemini_modelo: "models/" + modelo, gemini_chave: chave, incluir_catalogo: true, cardapio_regras: "Entrega local"
  });
  assert.equal(config.status, 200);
  assert.doesNotMatch(await config.text(), /segredo/);
  db.exec("INSERT INTO produtos(nome,preco_centavos,ativo) VALUES ('Suco',12345,1),('Oculto',100,0),('Chá',500,1); UPDATE produtos SET codigo='B01' WHERE nome='Chá'");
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
  const { url, method, headers, body } = chamadas[0];
  assert.equal(url, baseModelos + modelo + ":generateContent");
  assert.equal(method, "POST");
  assert.deepEqual(headers, { "Content-Type": "application/json", "x-goog-api-key": chave });
  assert.doesNotMatch(url + body, /segredo-ficticio|12345|Oculto|whatsapp.net|123\.456|mediaKey/);
  assert.deepEqual(JSON.parse(JSON.parse(body).contents[0].parts[1].text),
    { remetente: "ATENDENTE", nova: true, conteudo: "segredo-conversa" });
  assert.equal(JSON.parse(JSON.parse(body).contents[0].parts[0].text).catalogo, "Chá | R$ 5,00 | B01\nSuco | R$ 123,45");
  for (const campo of ["CLIENTE", "Entrega local", "Suco", "audio/ogg",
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
  assert.deepEqual(db.prepare("SELECT gemini_modelo, incluir_catalogo FROM configuracao").get(),
    { gemini_modelo: modelo, incluir_catalogo: 1 });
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

test("confirmações breves do atendente bastam após um item", () => {
  const valor = retorno("pedido_confirmado", "Pastel de queijo");
  for (const conteudo of ["blz", "anotado", "ok", "fechado", "já vai sair", "beleza", "ok?", "não confirmado"]) {
    const dados = lote("1 pastel de queijo");
    dados.mensagens.push({ id: 2, tipo: "texto", nova: true, remetente: "ATENDENTE", conteudo });
    const negativa = ["ok?", "não confirmado"].includes(conteudo);
    assert.equal(validar(valor, dados).acao, negativa ? "em_andamento" : "pedido_confirmado", conteudo);
  }
});

test("pedido direto aceita dispensar acessórios e troco, mas respeita recusas", () => {
  const valor = retorno("pedido_confirmado", "Pastel");
  for (const inicio of ["vou pedir", "vou levar", "me vê", "vê pra mim", "faz", "faça", "coloca", "põe", "bota", "pode ser"]) {
    assert.equal(validar(valor, lote(inicio + " um pastel, não precisa de troco")).acao, "pedido_confirmado", inicio);
  }
  for (const fim of ["não", "não vou pedir", "não confirma", "talvez", "depende", "desconsidera", "deixa pra lá"]) {
    assert.equal(validar(valor, lote("Quero um pastel. Não precisa de sacola. " + fim)).acao, "em_andamento", fim);
  }
});

for (const lotes of [1, 2]) {
  test("pastel fora do catálogo sem dados opcionais gera um ticket em " + lotes + " lote(s)", async t => {
    const valor = retorno("pedido_confirmado", "Pastel de queijo");
    valor.confianca = "media";
    valor.pedido.pagamento = "";
    const chamadas = [];
    const { sessoes, aguardar, db } = await ambiente(t, async (_, { body }) => {
      chamadas.push(JSON.parse(body));
      return resposta(chamadas.length < lotes ? retorno("em_andamento") : valor);
    });
    db.exec("UPDATE configuracao SET incluir_catalogo=1; INSERT INTO produtos(nome,preco_centavos,ativo) VALUES ('Suco',500,1)");
    sessoes.receber({ type: "notify", messages: [mensagem("a", { conversation: "Bom dia, eu quero um pastel de queijo" })] });
    if (lotes === 2) await aguardar();
    sessoes.receber({ type: "notify", messages: [mensagem("b", { conversation: "Blz, confirmado" }, true)] });
    await aguardar();
    assert.equal(chamadas.length, lotes);
    const { systemInstruction, contents } = chamadas.at(-1);
    assert.equal(JSON.parse(contents[0].parts[0].text).catalogo, "Suco | R$ 5,00");
    const instrucao = systemInstruction.parts[0].text;
    assert.match(instrucao, /confirmação curta do ATENDENTE/);
    assert.match(instrucao, /prefira pedido_confirmado/);
    assert.match(instrucao, /Nunca extraia CPF ou dados de cartão/);
    assert.deepEqual(db.prepare("SELECT atual_json FROM pedidos").pluck().all().map(JSON.parse), [valor.pedido]);
    const tickets = db.prepare("SELECT previa FROM tickets").pluck().all();
    assert.equal(tickets.length, 1);
    const previa = JSON.parse(tickets[0]);
    assert.deepEqual(Object.keys(previa).sort(), ["colunas", "linhas"]);
    assert.ok(previa.linhas.some(l => l.texto.includes("1 x Pastel de queijo")));
  });
}

test("DM lê chave, modelo e cardápio do SQLite ao terminar o debounce e salva o pedido", async t => {
  const logs = t.mock.method(console, "log", () => {});
  const chamadas = [];
  const { sessoes, aguardar, db } = await ambiente(t, async (url, opcoes) => {
    chamadas.push({ url, ...opcoes });
    return resposta(retorno("pedido_confirmado", "Suco"));
  });
  const dm = mensagem("dm", { ephemeralMessage: { message: { conversation: "Suco, pode fechar" } } });
  dm.key.remoteJid = "202@lid";
  sessoes.receber({ type: "notify", messages: [dm] });
  await aguardar(5000);
  db.prepare("UPDATE configuracao SET gemini_chave=?, gemini_modelo=?, cardapio_regras=?")
    .run("nova-chave-ficticia", "gemini-2.5-flash", "Suco de uva");
  await aguardar(10000);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].headers["x-goog-api-key"], "nova-chave-ficticia");
  assert.equal(chamadas[0].url, baseModelos + "gemini-2.5-flash:generateContent");
  assert.match(chamadas[0].body, /Suco de uva/);
  assert.equal(db.prepare("SELECT count(*) FROM pedidos").pluck().get(), 1);
  const saida = logs.mock.calls.map(c => c.arguments.join(" ")).join("\n");
  assert.match(saida, /pedido #1 salvo/);
  assert.doesNotMatch(saida, /nova-chave|Suco|@lid/);
});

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

test("último pedido vem da sessão, com catálogo desabilitado e com alerta persistente", async t => {
  let contexto;
  const { sessoes, resultados, aguardar, db } = await ambiente(t, async (_, { body }) => {
    contexto = JSON.parse(JSON.parse(body).contents[0].parts[0].text);
    return resposta(troca);
  });
  db.exec("UPDATE configuracao SET incluir_catalogo=0");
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
  let falhar = 0;
  let destino;
  const { servidor, eventos } = await iniciar(pasta, 0, async () => async () => {}, {
    enviar: async (_url, opcoes) => {
      chavesRecebidas.push(opcoes.headers["x-goog-api-key"]);
      destino = _url;
      if (falhar instanceof Error) throw falhar;
      if (falhar) return new Response("erro-com-" + opcoes.headers["x-goog-api-key"], { status: falhar });
      return Response.json({ candidates: [{ finishReason: "MAX_TOKENS" }] });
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
  const okInformada = await post("/api/gemini/teste", { gemini_chave: " " + chaveTemp + " ", gemini_modelo: modelo + " " });
  assert.equal(okInformada.status, 200);
  const textoInformada = await okInformada.text();
  assert.doesNotMatch(textoInformada, /chave-temp-nao-salvar/);
  const jsonInformada = JSON.parse(textoInformada);
  assert.equal(jsonInformada.ok, true);
  assert.equal(jsonInformada.modelo, modelo);
  assert.equal(typeof jsonInformada.latencia_ms, "number");

  assert.equal((await post("/api/gemini/teste", {})).status, 400);
  const vazio = await post("/api/gemini/teste", { gemini_chave: chaveTemp, gemini_modelo: "" });
  assert.equal((await vazio.json()).modelo, modelo);
  assert.equal(destino, baseModelos + modelo + ":generateContent");

  // Salva chave no banco e testa com {}
  const outro = "gemini-2.5-flash";
  assert.equal((await post("/api/configuracao", { gemini_chave: chave, gemini_modelo: outro }, "PATCH")).status, 200);
  const okSalva = await post("/api/gemini/teste", {});
  assert.equal(okSalva.status, 200);
  assert.equal(destino, baseModelos + outro + ":generateContent");
  assert.doesNotMatch(await okSalva.text(), new RegExp(chave));

  assert.deepEqual(chavesRecebidas, [chaveTemp, chaveTemp, chave]);
  for (const gemini_modelo of [modelo, " models/" + modelo + " ", "", "  "]) {
    const teste = await post("/api/gemini/teste", { gemini_chave: chaveTemp, gemini_modelo });
    assert.equal(teste.status, 200);
    assert.equal((await teste.json()).modelo, modelo);
    assert.equal(chavesRecebidas.at(-1), chaveTemp);
    assert.equal(destino, baseModelos + modelo + ":generateContent");
  }
  const alias = "gemini-flash-lite-latest";
  assert.equal((await post("/api/gemini/teste", { gemini_modelo: "models/" + alias })).status, 200);
  assert.equal(destino, baseModelos + alias + ":generateContent");
  assert.equal(chavesRecebidas.at(-1), chave);
  assert.equal((await post("/api/gemini/teste", { gemini_modelo: "models/models/" + modelo })).status, 400);
  assert.equal((await post("/api/gemini/teste", { gemini_chave: " " })).status, 400);

  for (const [status, motivo, falha = status] of [
    [400, /inválida/], [401, /inválida/], [403, /sem permissão/], [404, /não encontrado/],
    [429, /Cota/], [503, /indisponível/], [503, /rede/, new TypeError()],
    [504, /Tempo esgotado/, new DOMException("", "TimeoutError")]
  ]) {
    falhar = falha;
    const antes = chavesRecebidas.length;
    const erro = await post("/api/gemini/teste", {});
    assert.equal(erro.status, status);
    assert.equal(chavesRecebidas.length, antes + 1);
    const corpo = await erro.json();
    assert.match(corpo.mensagem, motivo);
    assert.doesNotMatch(JSON.stringify(corpo), new RegExp(chave));
  }
});

test("Gemini preserva o motivo e o HTTP sem expor a chave, inclusive após tentativas", async () => {
  for (const status of [404, 429, 500]) {
    let chamadas = 0;
    await assert.rejects(consultar(modelo, chave, "{}", new AbortController().signal, () => {}, {
      enviar: async () => {
        chamadas++;
        return Response.json({ error: { message: "Modelo indisponível para " + chave } }, { status });
      },
      aguardar: async () => {}
    }), erro => erro instanceof ErroGemini && erro.status === status &&
      erro.message.includes("Modelo indisponível") && !erro.message.includes(chave));
    assert.equal(chamadas, status === 404 ? 1 : 4);
  }
});

test("ignora pensamento e mídia e reúne o JSON cercado entre partes de texto", async () => {
  const parts = [{ thought: true, text: "interno" }, { text: '```json\n{"a' },
    { inlineData: {} }, { text: 'cao":"ignorar"}\n```' }];
  const valor = await consultar(modelo, chave, "{}", new AbortController().signal, assert.fail, {
    enviar: async () => Response.json({ candidates: [{ finishReason: "STOP", content: { parts } }] })
  });
  assert.deepEqual(valor, { acao: "ignorar" });
});

test("pedido natural permite troco e endereço multilinha sem liberar dúvidas, troca ou negação", () => {
  const valor = retorno("pedido_confirmado", "X Bacon");
  valor.pedido.endereco = "Rua A, 1\r\nCasa B";
  valor.pedido.observacoes = "Portão azul\n\tCampainha";
  for (const pagamento of ["Dinheiro (troco para 100)", "Dinheiro - troco p/ 50"]) {
    valor.pedido.pagamento = pagamento;
    for (const frase of ["Quero um x-bacon", "Manda um X Bacon pra entregar", "Vou querer um X Bacon",
      "Quero um X Bacon, se possível sem sal", "1 X Bacon pra retirar", "Tudo bem? Quero um X Bacon. Se possível, sem sal."]) {
      assert.equal(validar(valor, lote(frase)).acao, "pedido_confirmado");
    }
  }
  for (const frase of ["Pode fechar?", "Quanto custa?", "Quero saber o preço", "Não quero mais",
    "Se tiver desconto quero um", "Manda o cardápio", "Me manda os preços", "Tem pra entregar?"]) {
    assert.equal(validar(valor, lote(frase)).acao, "em_andamento");
  }
  assert.equal(validar({ ...valor, confianca: "baixa" }, lote("Confirmo")).acao, "em_andamento");
  for (const frase of ["Quero cancelar", "Quero trocar o lanche"]) {
    assert.throws(() => validar(valor, lote(frase)));
  }
});

test("dispensar troco não revoga uma alteração de pagamento", () => {
  const antes = { ...ultimo, atual: { ...ultimo.atual, pagamento: "Dinheiro" } };
  const decisao = { ...troca, pedido: pedido("Cola"), alteracao: {
    houve_troca: true, aviso_operador: "Pagamento alterado", diferencas: ["Pagamento de dinheiro para Pix"]
  } };
  for (const texto of ["Muda pagamento pra Pix, não precisa troco", "Altera pagamento para Pix, não precisa troco"]) {
    assert.equal(validar(decisao, lote(texto), antes), decisao);
  }
  assert.throws(() => validar(decisao, lote("Não precisa troco"), antes));
});

test("retratação em outra mensagem nova impede troca e cancelamento", () => {
  for (const [decisao, pedido, negativa] of [[troca, "Troca a cola por guaraná", "Não troca"],
    [cancelar, "Cancela tudo", "Não cancela o pedido"]]) {
    const dados = lote(pedido);
    dados.mensagens.push({ ...dados.mensagens[0], id: 2, conteudo: negativa });
    assert.throws(() => validar(decisao, dados, ultimo), /Confira a interpretação/);
    dados.mensagens[1].nova = false;
    assert.equal(validar(decisao, dados, ultimo), decisao);
  }
});

test("hífens Unicode não deixam passar CPF ou cartão na entrada ou na decisão", () => {
  for (const texto of ["123.456.789‑10", "1111–2222–3333–4444"]) {
    assert.equal(sanitizar(texto), "[dados sensíveis removidos]");
    assert.throws(() => validar({ ...retorno(), resumo_curto: texto }, lote("Olá")));
  }
});

test("terminal informa o erro da consulta sem chave ou conversa", async t => {
  const logs = t.mock.method(console, "log", () => {});
  const { sessoes, aguardar } = await ambiente(t, async () => Response.json({
    error: { message: "Modelo indisponível " + chave + " texto-reservado" }
  }, { status: 404 }));
  sessoes.receber({ type: "notify", messages: [mensagem("pedido", { conversation: "Pedido com texto-reservado aqui" })] });
  await aguardar();
  const saida = logs.mock.calls.map(c => c.arguments.join(" ")).join("\n");
  assert.match(saida, /HTTP 404.*Modelo indisponível/);
  assert.doesNotMatch(saida, /segredo-ficticio|texto-reservado/);
});

test("confirmação incerta não trava a sessão e só a compra clara gera ticket", async t => {
  const valor = retorno("pedido_confirmado", "X Bacon");
  valor.pedido.pagamento = "Dinheiro (troco para 100)";
  valor.pedido.endereco = "Rua A, 1\nCasa B";
  const { sessoes, aguardar, db, ia, resultados } = await ambiente(t, async () => resposta(valor));
  const enviar = async (id, conversation) => {
    sessoes.receber({ type: "notify", messages: [mensagem(id, { conversation })] });
    await aguardar();
    assert.equal(ia.status().estado, "pronto");
  };
  await enviar("a", "Quanto custa um X Bacon?");
  valor.confianca = "baixa";
  await enviar("b", "Quero um X Bacon");
  assert.deepEqual(resultados.map(r => r.interpretacao.acao), ["em_andamento", "em_andamento"]);
  assert.equal(db.prepare("SELECT count(*) FROM tickets").pluck().get(), 0);
  valor.confianca = "alta";
  await enviar("c", "Manda um X Bacon pra entregar, dinheiro com troco para 100");
  assert.equal(db.prepare("SELECT count(*) FROM pedidos").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM tickets").pluck().get(), 1);
});

import { criarServidor } from "../dist/http/servidor.js";
import { formatarCatalogoAtivo, LIMITE_ITENS_CATALOGO_PROMPT, LIMITE_CHARS_CATALOGO_PROMPT } from "../dist/ia/prompt.js";
import { MOLDE_REGRAS_PADRAO } from "../dist/config.js";

test("catálogo ativo respeita os dois limites sem cortar linhas", async t => {
  const db = await abrirBanco(":memory:");
  t.after(() => db.close());
  const inserir = db.prepare("INSERT INTO produtos(nome,preco_centavos) VALUES (?,100)");
  for (let i = 0; i < 320; i++) inserir.run("Item " + i);
  const curto = formatarCatalogoAtivo(db);
  assert.equal(curto.totalAtivos, 320);
  assert.equal(curto.incluidos, LIMITE_ITENS_CATALOGO_PROMPT);
  assert.equal(curto.truncado, true);
  db.prepare("UPDATE produtos SET nome=nome || ?").run("a".repeat(150));
  const longo = formatarCatalogoAtivo(db);
  assert.ok(longo.texto.length <= LIMITE_CHARS_CATALOGO_PROMPT);
  assert.ok(longo.incluidos < curto.incluidos && longo.truncado);
  assert.match(longo.texto, /R\$ 1,00$/);
});

test("molde e sugestão de regras usam estoque ativo sem salvar nem expor erros externos", async t => {
  const db = await abrirBanco(":memory:");
  const eventos = new Eventos();
  let enviado, falha = 0, texto = MOLDE_REGRAS_PADRAO;
  const ia = new Interpretacao(db, eventos, assert.fail, { enviar: async (url, opcoes) => {
    enviado = JSON.parse(opcoes.body);
    if (falha) return new Response(url + chave, { status: falha });
    return resposta({ texto });
  } });
  const servidor = criarServidor(db, assert.fail, eventos, undefined, undefined, ia).listen(0, "127.0.0.1");
  await new Promise(resolve => servidor.once("listening", resolve));
  t.after(() => { servidor.close(); db.close(); });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const config = async () => (await fetch(origin + "/api/configuracao")).json();
  const post = (dados, rota = "configuracoes") => fetch(origin + "/api/" + rota + "/sugerir-regras", {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(dados)
  });
  db.exec("UPDATE configuracao SET cardapio_regras='  '");
  assert.equal((await config()).molde_regras_padrao, texto);
  assert.equal((await config()).cardapio_regras, texto);
  assert.equal(db.prepare("SELECT cardapio_regras FROM configuracao").pluck().get(), "  ");
  assert.equal((await post({})).status, 400);
  db.prepare("UPDATE configuracao SET gemini_chave=?, cardapio_regras='Manual'").run(chave);
  db.exec("INSERT INTO produtos(nome,preco_centavos,ativo) VALUES ('Chá',500,1),('Oculto',100,0)");
  const antes = db.prepare("SELECT * FROM configuracao").get();
  assert.equal((await config()).cardapio_regras, "Manual");
  assert.deepEqual(await (await post({ nome_loja: "Loja fictícia" })).json(),
    { texto, origem: "gemini", produtos_lidos: 1, modelo });
  assert.deepEqual(JSON.parse(enviado.contents[0].parts[0].text),
    { nome_loja: "Loja fictícia", estoque_ativo: "Chá | R$ 5,00", molde: texto });
  assert.equal(enviado.generationConfig.responseJsonSchema.additionalProperties, false);
  for (const dados of [{ extra: "" }, { nome_loja: 2 }, { gemini_modelo: "modelo" }]) {
    assert.equal((await post(dados)).status, 400);
  }
  texto = "CPF";
  assert.equal((await post({})).status, 502);
  for (falha of [400, 401, 403, 404, 429, 503, 504]) {
    const res = await post({}, "configuracao");
    assert.equal(res.status, falha);
    assert.doesNotMatch(await res.text(), /segredo|https|googleapis/);
  }
  assert.deepEqual(db.prepare("SELECT * FROM configuracao").get(), antes);
});

for (const [nivel, trecho] of [
  ["muito_liberal", "sem resposta do ATENDENTE"],
  ["equilibrado", "confirmação curta do ATENDENTE"],
  ["rigoroso", "confirmação explícita de fechamento"]
]) {
  for (const [cliente, atendente, confirma] of [
    ["2 pastéis de carne", "", nivel === "muito_liberal"],
    ["1 pastel", "blz", nivel !== "rigoroso"],
    ["1 pastel", "Pedido confirmado", true]
  ]) {
    test(nivel + " avalia " + cliente + " / " + atendente, async t => {
      const valor = retorno("pedido_confirmado", "Pastel");
      const dados = lote(cliente);
      if (atendente) dados.mensagens.push({ id: 2, tipo: "texto", nova: true, remetente: "ATENDENTE", conteudo: atendente });
      assert.equal(validar(valor, dados, undefined, nivel).acao, confirma ? "pedido_confirmado" : "em_andamento");
      let instrucao;
      const { sessoes, aguardar, db } = await ambiente(t, async (_, { body }) => {
        instrucao = JSON.parse(body).systemInstruction.parts[0].text;
        return resposta(valor);
      });
      db.prepare("UPDATE configuracao SET ia_nivel_rigor = ?").run(nivel);
      const messages = [mensagem("a", { conversation: cliente })];
      if (atendente) messages.push(mensagem("b", { conversation: atendente }, true));
      sessoes.receber({ type: "notify", messages });
      await aguardar();
      assert.equal(instrucao, montarInstrucao(nivel));
      assert.ok(instrucao.includes(trecho));
      assert.match(instrucao, /Nunca extraia CPF ou dados de cartão/);
      assert.equal(db.prepare("SELECT count(*) FROM tickets").pluck().get(), Number(confirma));
    });
  }
}

test("rigor respeita recusas, consultas e autoria da confirmação", () => {
  const valor = retorno("pedido_confirmado", "Pastel");
  const acao = (dados, nivel) => validar(valor, dados, undefined, nivel).acao;
  for (const texto of ["não", "talvez", "desconsidera", "deixa pra lá", "quanto custa", "cardápio", "preços", "1 pastel?", " "]) {
    assert.equal(acao(lote(texto), "muito_liberal"), "em_andamento");
  }
  assert.equal(acao(lote("1 pastel, não precisa de troco"), "muito_liberal"), "pedido_confirmado");
  const dados = lote("confirmado");
  assert.equal(acao(dados, "rigoroso"), "em_andamento");
  const m = dados.mensagens[0];
  m.tipo = "audio";
  assert.equal(acao(dados, "rigoroso"), "em_andamento");
  assert.equal(acao(dados, "muito_liberal"), "pedido_confirmado");
  m.remetente = "ATENDENTE";
  assert.equal(acao(dados, "rigoroso"), "pedido_confirmado");
  m.tipo = "texto";
  for (m.conteudo of ["ok", "anotado", "confirmado?", "não confirmado"]) {
    assert.equal(acao(dados, "rigoroso"), "em_andamento");
  }
});

test("Gemini só aceita JSON íntegro e estrito, inclusive dentro de bloco Markdown", async t => {
  const valor = retorno("pedido_confirmado", "Cola");
  const json = JSON.stringify(valor);
  const markdown = corpo => "```json\n" + corpo + "\n```";
  let text;
  const enviar = t.mock.fn(async () => Response.json({ candidates: [
    { finishReason: "STOP", content: { parts: [{ text }] } }
  ] }));
  const { db, sessoes, ia, aguardar } = await ambiente(t, enviar);
  const truncado = json.slice(0, -1);
  const corrompido = json.replace('"alta"', "alta");
  const preco = structuredClone(valor);
  preco.pedido.itens[0].unitario_centavos = 1;
  const ruins = [truncado, corrompido, markdown(truncado), markdown(corrompido),
    markdown(json).slice(0, -1), JSON.stringify({ ...valor, total_centavos: 1 }), markdown(JSON.stringify(preco))];
  for (const [i, resposta] of ruins.entries()) {
    text = resposta;
    sessoes.receber({ type: "notify", messages: [mensagem(String(i), { conversation: "Confirmado" })] });
    await aguardar();
    assert.equal(ia.status().estado, "revisao");
    assert.equal(db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 0);
    assert.equal(db.prepare("SELECT count(*) FROM tickets").pluck().get(), 0);
    assert.equal(db.prepare("SELECT count(*) FROM pedidos").pluck().get(), 0);
  }
  text = markdown(json);
  sessoes.receber({ type: "notify", messages: [mensagem("valido", { conversation: "Confirmado" })] });
  await aguardar();
  assert.equal(enviar.mock.callCount(), ruins.length + 1);
  assert.equal(db.prepare("SELECT count(*) FROM pedidos").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM tickets").pluck().get(), 1);
});

for (const nome of ["TimeoutError", "AbortError"]) test(nome + " no Gemini mantém HTTP e Caixa disponíveis", async t => {
  const pausas = [];
  const enviar = t.mock.fn(async () => { throw new DOMException("Sem rede", nome); });
  const { api, receber, db } = await operacao(t, undefined, undefined, { enviar, aguardar: async ms => pausas.push(ms) });
  await receber(confirmar, "Confirmado");
  assert.equal(enviar.mock.callCount(), 4);
  assert.deepEqual(pausas, [1000, 2000, 4000]);
  assert.equal((await api("status")).gemini.estado, "revisao");
  assert.equal(db.prepare("SELECT ultimo_id_processado FROM sessoes").pluck().get(), 0);
  assert.deepEqual(await api("pedidos"), []);
  assert.deepEqual(await api("tickets"), []);
  await api("gemini/teste", {}, 504);
  const venda = await api("vendas", { chave_operacao: "offline", pagamento: "Dinheiro",
    itens: [{ produto_id: null, nome: "Café", quantidade: 2, unitario_centavos: 100, baixar_estoque: false }] }, 201);
  assert.equal(venda.total_centavos, 200);
  assert.equal((await api("vendas/resumo")).total_centavos, 200);
});

for (const produto_id of [null, 0, ""]) test("muito_liberal cria avulso com ID " + JSON.stringify(produto_id), async t => {
  const nome = "pastel de pizza";
  const valor = retorno("pedido_confirmado");
  valor.pedido = { entrega: null, pagamento: null, itens: [
    { nome, quantidade: "1", produto_id, preco_unitario: null, avulso: true }
  ] };
  const text = "Segue {rascunho}\n```json\n" + JSON.stringify(valor) + "\n```\nFim.";
  const { db, sessoes, aguardar } = await ambiente(t, async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }]
  }));
  db.prepare("UPDATE configuracao SET ia_nivel_rigor = 'muito_liberal'").run();
  sessoes.receber({ type: "notify", messages: [mensagem("avulso", { conversation: nome })] });
  await aguardar();
  const resultado = detalhe(db, 1);
  assert.equal(resultado.atual.pagamento, "");
  assert.deepEqual(resultado.atual.itens, [{ nome, quantidade: 1, observacao: "", avulso: true,
    produto_id: null, unitario_centavos: null, subtotal_centavos: null }]);
  assert.equal(resultado.tickets.length, 1);
});

test("diagnóstico de quantidade rejeitada não revela o valor", async t => {
  const valor = retorno("pedido_confirmado", "Pastel");
  valor.pedido.itens[0].quantidade = "123.456.789-10";
  const log = t.mock.method(console, "error", () => {});
  const { db, sessoes, aguardar } = await ambiente(t, async () => resposta(valor));
  sessoes.receber({ type: "notify", messages: [mensagem("erro", { conversation: "Quero pastel" })] });
  await aguardar();
  assert.match(log.mock.calls[0].arguments[0], /pedido\.itens\[0\]\.quantidade exige inteiro/);
  assert.ok(!JSON.stringify(log.mock.calls[0].arguments).includes("123.456"));
  assert.equal(db.prepare("SELECT count(*) FROM pedidos").pluck().get(), 0);
});
