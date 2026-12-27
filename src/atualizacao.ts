import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import { criarBackup } from "./db/backup.js";

const REPO_PADRAO = "Soulmonkey540/balcao-os";
const LIMITE_PACOTE_BYTES = 250 * 1024 * 1024;
const HOSTS_GITHUB = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com"
]);
const PADRAO_SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PADRAO_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

let emAndamento = false;

export class ErroAtualizacao extends Error {
  constructor(readonly status: 400 | 409 | 503, mensagem: string) {
    super(mensagem);
  }
}

export interface OpcoesAtualizacao {
  enviar?: typeof fetch;
  repositorio?: string;
  versaoAtual?: string;
  raizApp?: string;
  disparar?: (caminhoZip: string, raizDestino: string, pid: number) => void | Promise<void>;
  encerrar?: () => void;
}

export interface InfoAtualizacao {
  versao_atual: string;
  versao_disponivel: string;
  disponivel: boolean;
  asset_nome: string | null;
  asset_url: string | null;
  tamanho_bytes: number | null;
  publicada_em: string | null;
  url_release: string | null;
}

export interface ResultadoAtualizacao {
  iniciada: true;
  versao_destino: string;
  backup: string;
}

export interface Atualizador {
  verificar(): Promise<InfoAtualizacao>;
  aplicar(): Promise<ResultadoAtualizacao>;
  encerrar(): void;
}

export function lerVersaoAtual(): string {
  const caminho = fileURLToPath(new URL("../package.json", import.meta.url));
  const conteudo: unknown = JSON.parse(readFileSync(caminho, "utf8"));
  if (!conteudo || typeof conteudo !== "object" || !("version" in conteudo) ||
      typeof conteudo.version !== "string" || !PADRAO_SEMVER.test(conteudo.version.trim())) {
    throw new ErroAtualizacao(503, "Versão instalada inválida.");
  }
  return conteudo.version.trim().replace(/^v/i, "");
}

function extrairSemver(valor: string) {
  const match = PADRAO_SEMVER.exec(valor.trim());
  if (!match) throw new ErroAtualizacao(503, "Versão de atualização inválida.");
  return {
    partes: [Number(match[1]), Number(match[2]), Number(match[3])] as const,
    pre: match[4] ? match[4].split(".") : []
  };
}

export function compararSemver(a: string, b: string): number {
  const sa = extrairSemver(a);
  const sb = extrairSemver(b);
  for (let i = 0; i < 3; i++) {
    if (sa.partes[i]! !== sb.partes[i]!) return sa.partes[i]! > sb.partes[i]! ? 1 : -1;
  }
  if (!sa.pre.length && !sb.pre.length) return 0;
  if (!sa.pre.length) return 1;
  if (!sb.pre.length) return -1;
  const max = Math.max(sa.pre.length, sb.pre.length);
  for (let i = 0; i < max; i++) {
    const ia = sa.pre[i];
    const ib = sb.pre[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    const na = /^\d+$/.test(ia);
    const nb = /^\d+$/.test(ib);
    if (na && nb) return Number(ia) > Number(ib) ? 1 : -1;
    if (na) return -1;
    if (nb) return 1;
    return ia > ib ? 1 : -1;
  }
  return 0;
}

function validarUrlDownload(urlTexto: string, permitirExterno: boolean): string {
  let url: URL;
  try {
    url = new URL(urlTexto);
  } catch {
    throw new ErroAtualizacao(503, "Origem do pacote de atualização inválida.");
  }
  if (!permitirExterno && (url.protocol !== "https:" || !HOSTS_GITHUB.has(url.hostname.toLowerCase()))) {
    throw new ErroAtualizacao(503, "Origem do pacote de atualização não confiável.");
  }
  return url.toString();
}

export async function verificarAtualizacao(opcoes: OpcoesAtualizacao = {}): Promise<InfoAtualizacao> {
  const repo = opcoes.repositorio?.trim() || process.env.BALCAO_GITHUB_REPO?.trim() || REPO_PADRAO;
  if (!PADRAO_REPO.test(repo)) {
    throw new ErroAtualizacao(400, "Repositório de atualização inválido.");
  }
  const versaoAtual = opcoes.versaoAtual ?? lerVersaoAtual();
  const enviar = opcoes.enviar ?? fetch;
  const url = "https://api.github.com/repos/" + repo + "/releases/latest";
  let resposta: Response;
  try {
    resposta = await enviar(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "BalcaoOS/" + versaoAtual
      },
      redirect: "follow",
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw new ErroAtualizacao(503, "Não foi possível consultar atualizações.");
  }
  if (!resposta.ok) {
    await resposta.body?.cancel();
    throw new ErroAtualizacao(503, "Não foi possível consultar atualizações.");
  }
  let dados: unknown;
  try {
    dados = await resposta.json();
  } catch {
    throw new ErroAtualizacao(503, "Resposta de atualização inválida.");
  }
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
    throw new ErroAtualizacao(503, "Resposta de atualização inválida.");
  }
  const release = dados as Record<string, unknown>;
  if (typeof release.tag_name !== "string" || !release.tag_name.trim()) {
    throw new ErroAtualizacao(503, "Versão de atualização inválida.");
  }
  const versaoDisponivel = release.tag_name.trim().replace(/^v/i, "");
  const disponivel = compararSemver(versaoDisponivel, versaoAtual) > 0;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  let selecionado: { nome: string; url: string; tamanho: number | null } | null = null;
  for (const item of assets) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const asset = item as Record<string, unknown>;
    if (typeof asset.name === "string" && /win-x64.*\.zip$/i.test(asset.name) &&
        typeof asset.browser_download_url === "string") {
      selecionado = {
        nome: asset.name,
        url: validarUrlDownload(asset.browser_download_url, opcoes.enviar !== undefined),
        tamanho: typeof asset.size === "number" && Number.isSafeInteger(asset.size) && asset.size >= 0
          ? asset.size : null
      };
      break;
    }
  }
  return {
    versao_atual: versaoAtual,
    versao_disponivel: versaoDisponivel,
    disponivel,
    asset_nome: selecionado?.nome ?? null,
    asset_url: selecionado?.url ?? null,
    tamanho_bytes: selecionado?.tamanho ?? null,
    publicada_em: typeof release.published_at === "string" ? release.published_at : null,
    url_release: typeof release.html_url === "string" ? release.html_url : null
  };
}

function assinaturaZipValida(cabecalho: Buffer, total: number): boolean {
  return total > 22 &&
    cabecalho.length >= 4 &&
    cabecalho[0] === 0x50 &&
    cabecalho[1] === 0x4b &&
    cabecalho[2] === 0x03 &&
    cabecalho[3] === 0x04;
}

async function baixarPacote(url: string, caminhoZip: string, enviar: typeof fetch): Promise<void> {
  let resposta: Response;
  try {
    resposta = await enviar(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(120000)
    });
  } catch {
    throw new ErroAtualizacao(503, "Falha ao baixar o pacote de atualização.");
  }
  if (!resposta.ok) {
    await resposta.body?.cancel();
    throw new ErroAtualizacao(503, "Pacote de atualização inválido.");
  }
  const contentLength = Number(resposta.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > LIMITE_PACOTE_BYTES) {
    await resposta.body?.cancel();
    throw new ErroAtualizacao(503, "Pacote de atualização inválido.");
  }
  const inicio: number[] = [];
  let total = 0;
  const fd = openSync(caminhoZip, "w");
  try {
    if (resposta.body) {
      const leitor = resposta.body.getReader();
      try {
        while (true) {
          const { done, value } = await leitor.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          total += value.byteLength;
          if (total > LIMITE_PACOTE_BYTES) {
            await leitor.cancel();
            throw new ErroAtualizacao(503, "Pacote de atualização inválido.");
          }
          if (inicio.length < 4) {
            for (const b of value.subarray(0, 4 - inicio.length)) inicio.push(b);
          }
          writeSync(fd, value);
        }
      } finally {
        leitor.releaseLock();
      }
    } else {
      const buffer = Buffer.from(await resposta.arrayBuffer());
      total = buffer.byteLength;
      if (total > LIMITE_PACOTE_BYTES) {
        throw new ErroAtualizacao(503, "Pacote de atualização inválido.");
      }
      for (const b of buffer.subarray(0, 4)) inicio.push(b);
      writeSync(fd, buffer);
    }
  } finally {
    closeSync(fd);
  }
  if (!assinaturaZipValida(Buffer.from(inicio), total)) {
    throw new ErroAtualizacao(503, "Pacote de atualização inválido.");
  }
}

function localizarScript(raizApp: string): { script: string; raizDestino: string } {
  const pai = dirname(raizApp);
  const emApp = basename(raizApp).toLowerCase() === "app";
  const raizDestino = emApp ? pai : raizApp;
  const candidatos = emApp
    ? [join(pai, "atualizar.bat"), join(raizApp, "scripts", "atualizar.bat")]
    : [join(raizApp, "scripts", "atualizar.bat")];
  for (const candidato of candidatos) {
    if (existsSync(candidato)) return { script: candidato, raizDestino };
  }
  throw new ErroAtualizacao(503, "Script de atualização não encontrado.");
}

export async function aplicarAtualizacao(
  db: Database.Database,
  dados: string,
  opcoes: OpcoesAtualizacao = {}
): Promise<ResultadoAtualizacao> {
  if (emAndamento) {
    throw new ErroAtualizacao(409, "Uma atualização já está em andamento.");
  }
  emAndamento = true;
  let pastaTmp: string | undefined;
  try {
    const info = await verificarAtualizacao(opcoes);
    if (!info.disponivel || !info.asset_url) {
      throw new ErroAtualizacao(409, "Nenhuma atualização disponível.");
    }
    pastaTmp = mkdtempSync(join(tmpdir(), "balcao-update-"));
    const caminhoZip = join(pastaTmp, "update.zip");
    const enviar = opcoes.enviar ?? fetch;
    await baixarPacote(info.asset_url, caminhoZip, enviar);
    const backup = await criarBackup(db, dados);
    const raizApp = resolve(opcoes.raizApp ?? fileURLToPath(new URL("../", import.meta.url)));
    if (opcoes.disparar) {
      const raizDestino = basename(raizApp).toLowerCase() === "app" ? dirname(raizApp) : raizApp;
      await opcoes.disparar(caminhoZip, raizDestino, process.pid);
    } else {
      const { script, raizDestino } = localizarScript(raizApp);
      const filho = spawn("cmd.exe", ["/c", script, caminhoZip, raizDestino, String(process.pid)], {
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      filho.unref();
    }
    return {
      iniciada: true,
      versao_destino: info.versao_disponivel,
      backup
    };
  } catch (erro) {
    if (pastaTmp) rmSync(pastaTmp, { recursive: true, force: true });
    throw erro;
  } finally {
    emAndamento = false;
  }
}

export function criarAtualizador(
  db: Database.Database,
  dados: string,
  opcoes: OpcoesAtualizacao = {}
): Atualizador {
  return {
    verificar: () => verificarAtualizacao(opcoes),
    aplicar: () => aplicarAtualizacao(db, dados, opcoes),
    encerrar: () => opcoes.encerrar?.()
  };
}
