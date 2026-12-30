import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { iniciar } from "../dist/main.js";

test("duas inicializações em disco com HTTP local e configuração preservada", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "Balcão HTTP-"));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  const chave = "segredo-ficticio";
  for (let rodada = 0; rodada < 2; rodada++) {
    const { servidor, db } = await iniciar(pasta, 0);
    try {
      const { address, port } = servidor.address();
      assert.equal(address, "127.0.0.1");
      const origem = "http://localhost:" + port;
      const url = origem + "/api/configuracao";
      const patch = (dados, origin = origem) => fetch(url, {
        method: "PATCH",
        headers: { origin, "Content-Type": "application/json" },
        body: JSON.stringify(dados)
      });
      for (const [pragma, valor] of Object.entries({
        journal_mode: "wal", user_version: 6, foreign_keys: 1, busy_timeout: 5000
      })) assert.equal(db.pragma(pragma, { simple: true }), valor);
      assert.equal(db.prepare("SELECT count(*) FROM configuracao").pluck().get(), 1);
      for (const caminho of ["/", "/apps/catalogo"]) {
        const pagina = await fetch(origem + caminho, { redirect: "manual" });
        assert.equal(pagina.status, 200);
        assert.match(await pagina.text(), /<h1>/);
      }
      assert.deepEqual(await (await fetch(origem + "/api/produtos")).json(), []);
      for (const caminho of ["/data/balcao.db", "/data/logs/balcao.log", "/api/vendas"]) {
        assert.equal((await fetch(origem + caminho)).status, 404);
      }
      if (rodada === 0) {
        const inicial = await (await fetch(url)).json();
        assert.equal(inicial.limpeza_pedidos_dias, 0);
        assert.equal(inicial.ia_nivel_rigor, "equilibrado");
        assert.equal(inicial.onboarding_concluido, false);
        assert.equal((await (await fetch(origem + "/api/status")).json()).primeiro_acesso, true);
        const resposta = await patch({ gemini_chave: chave, debounce_s: 12 });
        assert.equal(resposta.status, 200);
        assert.ok(!(await resposta.text()).includes(chave));
        assert.equal((await patch({ nome_loja: "Loja fictícia", onboarding_concluido: true })).status, 200);
        assert.equal((await patch({ debounce_s: 13 }, "http://outra.invalid")).status, 400);
        for (const dados of [
          { limpeza_pedidos_dias: -1 }, { limpeza_pedidos_dias: 3651 }, { limpeza_pedidos_dias: 1.5 },
          { ia_nivel_rigor: "outro" }, { ia_nivel_rigor: null },
          { debounce_s: 16 }, { timeout_h: 2.5 }, { contexto_limite: "12" },
          { gemini_modelo: "outro" }, { transporte: "tcp", destino: "8.8.8.8" },
          { transporte: "usb", destino: "remoto" }, { desconhecido: true }, { id: 1 }
        ]) assert.equal((await patch(dados)).status, 400);
      }
      const resposta = await fetch(url);
      assert.equal(resposta.status, 200);
      const config = await resposta.json();
      assert.equal(config.nome_loja, "Loja fictícia");
      assert.equal(config.debounce_s, 12);
      assert.equal(config.chave_configurada, true);
      assert.equal(config.onboarding_concluido, true);
      assert.equal((await (await fetch(origem + "/api/status")).json()).primeiro_acesso, false);
      assert.ok(!("gemini_chave" in config));
      assert.equal(db.prepare("SELECT gemini_chave FROM configuracao").pluck().get(), chave);
    } finally {
      await new Promise(resolve => servidor.close(resolve));
    }
  }
  assert.ok(!readdirSync(pasta).some(nome => nome.endsWith(".bak")));
  const log = readFileSync(join(pasta, "logs", "balcao.log"), "utf8");
  assert.ok(!log.includes(chave));
  assert.equal(log.match(/iniciado/g)?.length, 2);
});

test("onboarding com campos opcionais vazios e cupom de teste em simulador", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "Balcao-onboarding-"));
  const { servidor, eventos, db } = await iniciar(pasta, 0, async () => async () => {});
  t.after(async () => {
    eventos.encerrar();
    await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
  const origem = "http://localhost:" + servidor.address().port;
  const req = (rota, method = "GET", dados) => fetch(origem + "/api/" + rota, {
    method,
    headers: dados === undefined ? { origin: origem } : { origin: origem, "Content-Type": "application/json" },
    body: dados === undefined ? undefined : JSON.stringify(dados)
  });

  const statusInicial = await (await req("status")).json();
  assert.equal(statusInicial.primeiro_acesso, true);
  assert.equal(statusInicial.whatsapp.estado, "desconectado");
  assert.equal(statusInicial.impressora.transporte, "simulador");

  // Cupom de teste em modo simulador com destino vazio
  const testeRes = await req("impressora/teste", "POST", { chave_operacao: crypto.randomUUID() });
  assert.equal(testeRes.status, 202);
  const { ticket_id } = await testeRes.json();
  assert.equal(ticket_id, 1);
  const ticket = await (await req("tickets/" + ticket_id)).json();
  assert.equal(ticket.tipo, "teste");
  assert.equal(ticket.transporte, "simulador");
  assert.equal(ticket.estado, "simulado");
  assert.equal(ticket.previa.colunas, 32);

  // Concluir onboarding com nome da loja preenchido e campos opcionais vazios (chave, modelo, destino)
  const concluir = await req("configuracao", "PATCH", {
    nome_loja: "Lanchonete Central",
    gemini_chave: "",
    gemini_modelo: "",
    transporte: "simulador",
    destino: "",
    largura_mm: 58,
    onboarding_concluido: true
  });
  assert.equal(concluir.status, 200);
  const cfg = await concluir.json();
  assert.equal(cfg.nome_loja, "Lanchonete Central");
  assert.equal(cfg.chave_configurada, false);
  assert.equal(cfg.gemini_modelo, "");
  assert.equal(cfg.transporte, "simulador");
  assert.equal(cfg.destino, "");
  assert.equal(cfg.onboarding_concluido, true);

  // Chave em branco preserva chave já salva; espaços continuam rejeitados
  assert.equal((await req("configuracao", "PATCH", { gemini_chave: "chave-salva-teste" })).status, 200);
  assert.equal((await req("configuracao", "PATCH", { nome_loja: "Lanchonete Central 2", gemini_chave: "" })).status, 200);
  assert.equal(db.prepare("SELECT gemini_chave FROM configuracao").pluck().get(), "chave-salva-teste");
  assert.equal((await req("configuracao", "PATCH", { gemini_chave: "   " })).status, 400);

  const statusFinal = await (await req("status")).json();
  assert.equal(statusFinal.primeiro_acesso, false);
  assert.equal(statusFinal.impressora.estado, "simulado");
});
