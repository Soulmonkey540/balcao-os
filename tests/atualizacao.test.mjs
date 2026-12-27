import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { iniciar } from "../dist/main.js";
import { compararSemver } from "../dist/atualizacao.js";

function zipSimulado() {
  return Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 0x41)]);
}

function release(tag, urlZip = "https://github.com/balcao-os/balcao-os/releases/download/" + tag + "/balcao-win-x64.zip") {
  return {
    tag_name: tag,
    published_at: "2026-12-27T00:00:00Z",
    html_url: "https://github.com/balcao-os/balcao-os/releases/tag/" + tag,
    assets: [{ name: "balcao-win-x64.zip", browser_download_url: urlZip, size: 68 }]
  };
}

test("compararSemver ordena versões estáveis e pré-lançamentos", () => {
  assert.equal(compararSemver("0.2.0", "0.1.0"), 1);
  assert.equal(compararSemver("v1.0.0", "1.0.0"), 0);
  assert.equal(compararSemver("1.0.0-beta.1", "1.0.0"), -1);
  assert.equal(compararSemver("1.0.0-beta.2", "1.0.0-beta.10"), -1);
  assert.equal(compararSemver("0.1.0", "0.1.1"), -1);
});

test("GET /api/atualizacao informa versão disponível ou atualizada", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-check-"));
  let tag = "v0.9.0";
  const { servidor, eventos } = await iniciar(pasta, 0, async () => async () => {}, {}, {
    atualizacao: {
      versaoAtual: "0.1.0",
      enviar: async () => Response.json(release(tag))
    }
  });
  t.after(async () => {
    eventos.encerrar();
    if (servidor.listening) await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const disp = await (await fetch(origin + "/api/atualizacao")).json();
  assert.equal(disp.disponivel, true);
  assert.equal(disp.versao_atual, "0.1.0");
  assert.equal(disp.versao_disponivel, "0.9.0");
  assert.equal(disp.asset_nome, "balcao-win-x64.zip");

  tag = "v0.1.0";
  const atual = await (await fetch(origin + "/api/atualizacao")).json();
  assert.equal(atual.disponivel, false);
  assert.equal(atual.versao_disponivel, "0.1.0");
});

test("POST /api/atualizacao/aplicar rejeita payload não-ZIP sem encerrar o servidor", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-bad-"));
  let chamado = false;
  const { servidor, eventos } = await iniciar(pasta, 0, async () => async () => {}, {}, {
    atualizacao: {
      versaoAtual: "0.1.0",
      enviar: async url => String(url).endsWith("/latest")
        ? Response.json(release("v0.2.0"))
        : new Response("nao-e-zip", { status: 200 }),
      disparar: () => { chamado = true; }
    }
  });
  t.after(async () => {
    eventos.encerrar();
    if (servidor.listening) await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const res = await fetch(origin + "/api/atualizacao/aplicar", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(res.status, 503);
  assert.equal(chamado, false);
  assert.equal(servidor.listening, true);
  assert.match(readFileSync(join(pasta, "logs", "balcao.log"), "utf8"), /falha_atualizacao/);
});

test("POST /api/atualizacao/aplicar valida ZIP, cria backup, dispara script e encerra limpo", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-ok-"));
  const raizSimulada = join(pasta, "app");
  let disparo;
  const { servidor, db } = await iniciar(pasta, 0, async () => async () => {}, {}, {
    atualizacao: {
      versaoAtual: "0.1.0",
      raizApp: raizSimulada,
      enviar: async url => String(url).endsWith("/latest")
        ? Response.json(release("v0.2.0"))
        : new Response(zipSimulado(), { status: 200 }),
      disparar: (zip, raiz, pid) => {
        disparo = { zip, raiz, pid };
      }
    }
  });
  t.after(() => {
    if (disparo?.zip) rmSync(dirname(disparo.zip), { recursive: true, force: true });
    if (servidor.listening) servidor.close();
    rmSync(pasta, { recursive: true, force: true });
  });
  const fechado = new Promise(resolve => servidor.once("close", resolve));
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const res = await fetch(origin + "/api/atualizacao/aplicar", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(res.status, 202);
  const corpo = await res.json();
  assert.equal(corpo.iniciada, true);
  assert.equal(corpo.versao_destino, "0.2.0");
  assert.equal(existsSync(corpo.backup), true);
  await fechado;
  assert.equal(servidor.listening, false);
  assert.equal(db.open, false);
  assert.ok(disparo);
  assert.equal(disparo.raiz, pasta);
  assert.equal(disparo.pid, process.pid);
  assert.equal(existsSync(disparo.zip), true);
  assert.equal(readdirSync(join(pasta, "backups")).length >= 1, true);
  assert.match(readFileSync(join(pasta, "logs", "balcao.log"), "utf8"), /atualizacao_iniciada/);
});
