import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

const arquivos = [
  "001_inicial.sql", "002_corte.sql", "003_onboarding.sql", "004_cliente_telefone.sql",
  "005_limpeza_pedidos.sql", "006_ia_rigor.sql", "007_operacao_v13.sql"
];

export async function migrar(db: Database.Database, existente: boolean): Promise<void> {
  const versao = Number(db.pragma("user_version", { simple: true }));
  if (versao < 0 || versao > arquivos.length) {
    throw new Error("Versão do banco incompatível.");
  }
  if (versao === arquivos.length) return;
  if (existente && !db.memory) {
    await db.backup(db.name + ".v" + versao + "-" + randomUUID() + ".bak");
  }

  for (const arquivo of arquivos.slice(versao)) {
    const sql = readFileSync(new URL("../../migrations/" + arquivo, import.meta.url), "utf8");
    try {
      db.exec(sql);
    } catch (erro) {
      if (db.inTransaction) db.exec("ROLLBACK");
      throw erro;
    }
  }
}
