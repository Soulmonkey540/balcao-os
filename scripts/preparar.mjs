import { existsSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { abrirBanco } from "../dist/db/conexao.js";
import { lerConfiguracao, resolverPastaDados } from "../dist/config.js";

const dados = resolverPastaDados();
const backup = process.argv.includes("--backup");
try {
  if (backup && !existsSync(join(dados, "balcao.db"))) throw new Error();
  const db = await abrirBanco(dados);
  try {
    if (db.pragma("integrity_check", { simple: true }) !== "ok" || db.pragma("foreign_key_check").length) {
      throw new Error();
    }
    const config = lerConfiguracao(db);
    if (backup) await db.backup(join(dados, "balcao-" + randomUUID() + ".bak"));
    console.log(JSON.stringify({
      versao: db.pragma("user_version", { simple: true }),
      pedidos: db.prepare("SELECT count(*) FROM pedidos").pluck().get(),
      vendas: db.prepare("SELECT count(*) FROM vendas").pluck().get(),
      alertas: db.prepare("SELECT count(*) FROM alteracoes WHERE vista_em IS NULL").pluck().get(),
      usb: config.transporte === "usb" ? config.destino.slice(12) : null
    }));
  } finally { db.close(); }
} catch {
  console.error("Falha no banco local. Preserve data e confira permissões, integridade e versão do pacote.");
  process.exitCode = 1;
}
