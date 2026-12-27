import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { migrar } from "./migrar.js";

export async function abrirBanco(dados: string): Promise<Database.Database> {
  const memoria = dados === ":memory:";
  if (!memoria) mkdirSync(join(dados, "auth_baileys"), { recursive: true });
  const arquivo = memoria ? dados : join(dados, "balcao.db");
  const existente = !memoria && existsSync(arquivo);
  const db = new Database(arquivo);
  try {
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
    const modo = db.pragma("journal_mode = WAL", { simple: true });
    if (!memoria && modo !== "wal") throw new Error("WAL indisponível.");
    await migrar(db, existente);
    return db;
  } catch (erro) {
    db.close();
    throw erro;
  }
}
