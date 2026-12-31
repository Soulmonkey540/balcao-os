import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { abrirBanco } from "../dist/db/conexao.js";
import { criarBackup } from "../dist/db/backup.js";
import { migrar } from "../dist/db/migrar.js";
import { resolverPastaDados } from "../dist/config.js";
import { criarLog, LIMITE_LOG_BYTES, resumoLogs } from "../dist/logs.js";

function pastaTemporaria(t) {
  const pasta = mkdtempSync(join(tmpdir(), "Balcão teste-"));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  return pasta;
}

test("migração em memória preserva configuração única e integridade", async t => {
  const db = await abrirBanco(":memory:");
  t.after(() => db.close());
  await migrar(db, true);
  assert.equal(db.pragma("user_version", { simple: true }), 7);
  assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  assert.throws(() => db.exec("INSERT INTO configuracao (id) VALUES (2)"), /CHECK/);
  assert.equal(db.prepare("SELECT debounce_s FROM configuracao").pluck().get(), 15);
});

test("falha desfaz migração e deixa backup recuperável do banco anterior", async t => {
  const pasta = pastaTemporaria(t);
  const caminho = join(pasta, "balcao.db");
  const anterior = new Database(caminho);
  anterior.exec("CREATE TABLE sessoes (id INTEGER); INSERT INTO sessoes VALUES (7)");
  anterior.close();
  await assert.rejects(abrirBanco(pasta), /already exists/);
  const copias = readdirSync(pasta).filter(nome => nome.endsWith(".bak"));
  assert.equal(copias.length, 1);
  for (const nome of ["balcao.db", ...copias]) {
    const db = new Database(join(pasta, nome), { readonly: true });
    try {
      assert.equal(db.pragma("user_version", { simple: true }), 0);
      assert.equal(db.prepare("SELECT id FROM sessoes").pluck().get(), 7);
      assert.throws(() => db.prepare("SELECT * FROM configuracao"), /no such table/);
    } finally {
      db.close();
    }
  }
});

test("recusa versão futura sem reaplicar a migração", async t => {
  const pasta = pastaTemporaria(t);
  const db = await abrirBanco(pasta);
  db.pragma("user_version = 8");
  db.close();
  await assert.rejects(abrirBanco(pasta), /incompatível/);
});

test("migração 002 para 003 marca onboarding conforme dados existentes", async t => {
  const aplicarSql = (db, nome) => db.exec(readFileSync(join("migrations", nome), "utf8"));
  for (const caso of [
    { sql: "", esperado: 0 },
    { sql: "UPDATE configuracao SET nome_loja = 'Padaria'", esperado: 1 },
    { sql: "UPDATE configuracao SET gemini_chave = 'chave-ficticia'", esperado: 1 }
  ]) {
    const db = new Database(":memory:");
    t.after(() => db.close());
    aplicarSql(db, "001_inicial.sql");
    aplicarSql(db, "002_corte.sql");
    if (caso.sql) db.exec(caso.sql);
    assert.equal(db.pragma("user_version", { simple: true }), 2);
    await migrar(db, false);
    assert.equal(db.pragma("user_version", { simple: true }), 7);
    assert.equal(db.prepare("SELECT onboarding_concluido FROM configuracao").pluck().get(), caso.esperado);
  }
});

test("rotação de backups mantém exatamente as 4 cópias mais recentes íntegras", async t => {
  const pasta = pastaTemporaria(t);
  const db = await abrirBanco(pasta);
  try {
    const base = Date.UTC(2026, 11, 27, 12, 0, 0);
    const criados = [];
    for (let i = 1; i <= 6; i++) {
      db.prepare("UPDATE configuracao SET nome_loja = ? WHERE id = 1").run("Loja " + i);
      criados.push(await criarBackup(db, pasta, { agora: () => base + i * 1000 }));
    }
    const arquivos = readdirSync(join(pasta, "backups")).sort();
    assert.equal(arquivos.length, 4);
    const esperados = criados.slice(-4).map(c => c.split(/[\\/]/).pop()).sort();
    assert.deepEqual(arquivos, esperados);
    for (const [indice, nome] of arquivos.entries()) {
      const copia = new Database(join(pasta, "backups", nome), { readonly: true });
      try {
        assert.equal(copia.pragma("integrity_check", { simple: true }), "ok");
        assert.equal(copia.prepare("SELECT nome_loja FROM configuracao").pluck().get(), "Loja " + (indice + 3));
      } finally {
        copia.close();
      }
    }
  } finally {
    db.close();
  }
});

test("resolverPastaDados respeita BALCAO_DATA_DIR, layout app/data e fallback", t => {
  const anterior = process.env.BALCAO_DATA_DIR;
  t.after(() => {
    if (anterior === undefined) delete process.env.BALCAO_DATA_DIR;
    else process.env.BALCAO_DATA_DIR = anterior;
  });
  const base = pastaTemporaria(t);
  const explicita = join(base, "custom-data");
  process.env.BALCAO_DATA_DIR = explicita;
  assert.equal(resolverPastaDados(base), resolve(explicita));

  delete process.env.BALCAO_DATA_DIR;
  const raizApp = join(base, "app");
  mkdirSync(raizApp, { recursive: true });
  assert.equal(resolverPastaDados(raizApp), join(raizApp, "data"));

  mkdirSync(join(base, "data"), { recursive: true });
  assert.equal(resolverPastaDados(raizApp), join(base, "data"));

  rmSync(join(base, "data"), { recursive: true, force: true });
  mkdirSync(join(base, "runtime"), { recursive: true });
  assert.equal(resolverPastaDados(raizApp), join(base, "data"));

  const outro = join(base, "dev");
  mkdirSync(outro, { recursive: true });
  assert.equal(resolverPastaDados(outro), join(outro, "data"));
});

test("rotação limita logs ao arquivo atual e três anteriores", t => {
  const pasta = pastaTemporaria(t);
  const log = criarLog(pasta);
  const arquivo = join(pasta, "logs", "balcao.log");
  for (let i = 0; i < 5; i++) {
    writeFileSync(arquivo, Buffer.alloc(1024 * 1024, i));
    log("iniciado");
  }
  assert.equal(readdirSync(join(pasta, "logs")).length, 4);
  assert.equal(readFileSync(arquivo + ".3")[0], 2);
  assert.match(readFileSync(arquivo, "utf8"), /Z iniciado/);
  assert.deepEqual(resumoLogs(pasta), {
    arquivo: "balcao.log", tamanho_bytes: readFileSync(arquivo).length,
    limite_bytes: LIMITE_LOG_BYTES, arquivos_rotacionados: 3
  });
});

test("migração de v4 para v7 preserva a loja e inicia com limpeza desativada e rigor equilibrado", async t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  for (const nome of ["001_inicial", "002_corte", "003_onboarding", "004_cliente_telefone"]) {
    db.exec(readFileSync(join("migrations", nome + ".sql"), "utf8"));
  }
  db.exec("UPDATE configuracao SET nome_loja = 'Padaria'");
  assert.equal(db.pragma("user_version", { simple: true }), 4);
  await migrar(db, false);
  assert.equal(db.pragma("user_version", { simple: true }), 7);
  assert.deepEqual(db.prepare("SELECT remover_acentos, linhas_extras FROM configuracao").get(),
    { remover_acentos: 0, linhas_extras: 0 });
  assert.deepEqual(db.prepare("SELECT nome_loja, limpeza_pedidos_dias, ia_nivel_rigor FROM configuracao").get(),
    { nome_loja: "Padaria", limpeza_pedidos_dias: 0, ia_nivel_rigor: "equilibrado" });
});

test("migração v6 recupera message_id da chave externa sem invalidar formatos antigos", async t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  for (const nome of readdirSync("migrations").filter(n => /^00[1-6]_.*\.sql$/.test(n)).sort()) {
    db.exec(readFileSync(join("migrations", nome), "utf8"));
  }
  assert.equal(db.pragma("user_version", { simple: true }), 6);
  db.exec("INSERT INTO sessoes(conversa,iniciada_em,ultima_atividade_em) VALUES ('123@lid',1,1)");
  const inserir = db.prepare("INSERT INTO mensagens(sessao_id,chave_externa,remetente,tipo,conteudo,enviada_em,recebida_em) " +
    "VALUES (1,?,'CLIENTE','texto','Item',1,1)");
  const chave = JSON.stringify(["123@lid", "CLIENTE", "ficticio"]);
  inserir.run(chave);
  inserir.run("legado");
  await migrar(db, false);
  assert.deepEqual(db.prepare("SELECT chave_externa,message_id FROM mensagens ORDER BY id").all(), [
    { chave_externa: chave, message_id: "ficticio" }, { chave_externa: "legado", message_id: "" }
  ]);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});
