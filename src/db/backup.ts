import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";
import type { Log } from "../logs.js";

export const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_COPIAS = 4;
export const VERIFICACAO_MS = 6 * 60 * 60 * 1000;

export interface OpcoesBackup {
  agora?: () => number;
  maxCopias?: number;
}

export interface OpcoesBackupSemanal extends OpcoesBackup {
  intervaloMs?: number;
}

export interface OpcoesBackupAgendado extends OpcoesBackupSemanal {
  verificacaoMs?: number;
}

export interface BackupAgendado {
  pronto: Promise<string | null>;
  parar(): void;
}

const padraoBackup = /^balcao-.*\.bak$/;
const nomeSequencial = /^(balcao-\d{8}-\d{6})(?:-(\d+))?\.bak$/;

function pastaBackups(dados: string): string {
  return join(dados, "backups");
}

function carimboUtc(ms: number): string {
  const data = new Date(ms);
  const p = (n: number, tam = 2) => String(n).padStart(tam, "0");
  return (
    p(data.getUTCFullYear(), 4) +
    p(data.getUTCMonth() + 1) +
    p(data.getUTCDate()) +
    "-" +
    p(data.getUTCHours()) +
    p(data.getUTCMinutes()) +
    p(data.getUTCSeconds())
  );
}

function compararNomesDesc(a: string, b: string): number {
  const pa = nomeSequencial.exec(a);
  const pb = nomeSequencial.exec(b);
  if (pa && pb) {
    if (pa[1] !== pb[1]) return pb[1]! > pa[1]! ? 1 : -1;
    return Number(pb[2] ?? 0) - Number(pa[2] ?? 0);
  }
  return b > a ? 1 : b < a ? -1 : 0;
}

function listarBackups(dados: string): { nome: string; caminho: string; mtimeMs: number }[] {
  const pasta = pastaBackups(dados);
  if (!existsSync(pasta)) return [];
  const itens: { nome: string; caminho: string; mtimeMs: number }[] = [];
  for (const nome of readdirSync(pasta)) {
    if (!padraoBackup.test(nome)) continue;
    const caminho = join(pasta, nome);
    const info = statSync(caminho);
    if (info.isFile()) itens.push({ nome, caminho, mtimeMs: info.mtimeMs });
  }
  return itens.sort((a, b) => b.mtimeMs - a.mtimeMs || compararNomesDesc(a.nome, b.nome));
}

export async function criarBackup(
  db: Database.Database,
  dados: string,
  opcoes: OpcoesBackup = {}
): Promise<string> {
  const pasta = pastaBackups(dados);
  mkdirSync(pasta, { recursive: true });
  const base = "balcao-" + carimboUtc((opcoes.agora ?? Date.now)());
  let destino = join(pasta, base + ".bak");
  for (let i = 1; existsSync(destino); i++) {
    destino = join(pasta, base + "-" + String(i).padStart(2, "0") + ".bak");
  }
  const tmp = destino + ".tmp";
  rmSync(tmp, { force: true });
  try {
    await db.backup(tmp);
    renameSync(tmp, destino);
  } catch (erro) {
    rmSync(tmp, { force: true });
    throw erro;
  }
  const limite = Math.max(1, opcoes.maxCopias ?? MAX_COPIAS);
  for (const antigo of listarBackups(dados).slice(limite)) {
    rmSync(antigo.caminho, { force: true });
  }
  return destino;
}

export function ultimoBackupMs(dados: string): number | null {
  const maisRecente = listarBackups(dados)[0];
  return maisRecente ? maisRecente.mtimeMs : null;
}

export async function verificarBackupSemanal(
  db: Database.Database,
  dados: string,
  log?: Log,
  opcoes: OpcoesBackupSemanal = {}
): Promise<string | null> {
  if (db.memory || !db.open) return null;
  const agora = (opcoes.agora ?? Date.now)();
  const ultimo = ultimoBackupMs(dados);
  const intervalo = opcoes.intervaloMs ?? SEMANA_MS;
  if (ultimo !== null && agora - ultimo < intervalo) return null;
  try {
    const criado = await criarBackup(db, dados, opcoes);
    log?.("backup_criado");
    return criado;
  } catch {
    log?.("falha_backup");
    return null;
  }
}

export function agendarBackupSemanal(
  db: Database.Database,
  dados: string,
  log?: Log,
  opcoes: OpcoesBackupAgendado = {}
): BackupAgendado {
  let emExecucao = false;
  let parado = false;
  const executar = (): Promise<string | null> => {
    if (parado || emExecucao || db.memory || !db.open) return Promise.resolve(null);
    emExecucao = true;
    return verificarBackupSemanal(db, dados, log, opcoes).finally(() => {
      emExecucao = false;
    });
  };
  const pronto = executar();
  const timer = setInterval(() => {
    void executar();
  }, opcoes.verificacaoMs ?? VERIFICACAO_MS);
  timer.unref();
  return {
    pronto,
    parar(): void {
      parado = true;
      clearInterval(timer);
    }
  };
}
