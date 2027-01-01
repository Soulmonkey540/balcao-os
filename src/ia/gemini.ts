import { setTimeout as esperar } from "node:timers/promises";
import { modeloPadraoGemini, normalizarModeloGemini } from "../config.js";

export class ErroGemini extends Error {
  constructor(readonly status: number, mensagem: string) {
    super(mensagem);
  }
}

export interface Opcoes {
  enviar?: typeof fetch;
  aguardar?: (ms: number, signal: AbortSignal) => Promise<void>;
  maxTentativas?: number;
}

function extrair(valor: unknown): unknown {
  const erro = new Error("Resposta inválida.");
  if (!valor || typeof valor !== "object" || !("candidates" in valor) ||
      !Array.isArray(valor.candidates) || valor.candidates.length !== 1) throw erro;
  const candidato = valor.candidates[0];
  const partes = candidato?.content?.parts;
  if (candidato?.finishReason !== "STOP" || !Array.isArray(partes)) throw erro;
  const texto = partes.filter(p => p?.thought !== true && typeof p?.text === "string")
    .map(p => p.text).join("").trim();
  try { return JSON.parse(texto); }
  catch { return primeiroObjeto(texto); }
}

function primeiroObjeto(texto: string): unknown {
  const erro = new Error("JSON inválido na resposta do Gemini.");
  let inicio = -1, profundidade = 0, aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (!profundidade) {
      if (c !== "{") continue;
      inicio = i;
    }
    if (aspas && c === "\\") { i++; continue; }
    if (c === '"') aspas = !aspas;
    if (aspas) continue;
    if (c === "{") profundidade++;
    if (c === "}" && --profundidade === 0) {
      let objeto: unknown;
      try { objeto = JSON.parse(texto.slice(inicio, i + 1)); }
      catch { continue; }
      if (texto.slice(0, inicio).includes("```") && !texto.slice(i + 1).trimStart().startsWith("```")) throw erro;
      return objeto;
    }
  }
  throw erro;
}

function destinoGemini(entrada: string) {
  const modelo = normalizarModeloGemini(entrada.trim() || modeloPadraoGemini);
  if (!modelo) throw new ErroGemini(400, "Informe um modelo Flash ou Flash-Lite válido.");
  return { modelo, url: "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modelo) };
}

async function enviarUmaVez(chave: string, entrada: string, signal: AbortSignal, opcoes: Opcoes, body: string) {
  const enviar = opcoes.enviar ?? fetch;
  const { modelo, url } = destinoGemini(entrada);
  try {
    const resposta = await enviar(url + ":generateContent", {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
      body
    });
    if (!resposta.ok) {
      const status = resposta.status;
      void resposta.body?.cancel().catch(() => {});
      switch (status) {
        case 400:
        case 401:
          throw new ErroGemini(status, "Chave inválida ou solicitação recusada pelo Gemini (HTTP " + status + "). Confira a chave e o modelo.");
        case 403:
          throw new ErroGemini(status, "Chave sem permissão para acessar o Gemini (HTTP 403). Confira as restrições da chave.");
        case 404:
          throw new ErroGemini(status, "Modelo " + modelo + " não encontrado ou indisponível no Gemini (HTTP 404). Selecione um modelo Flash disponível na sua conta do AI Studio.");
        case 429:
          throw new ErroGemini(status, "Cota ou limite de requisições do Gemini excedido (HTTP 429). Tente mais tarde.");
        case 408:
        case 504:
          throw new ErroGemini(504, "Tempo esgotado no Gemini (HTTP " + status + ").");
        default:
          throw new ErroGemini(503, "Gemini indisponível (HTTP " + status + "). Tente novamente mais tarde.");
      }
    }
    const dados: unknown = await resposta.json();
    return { modelo, dados };
  } catch (erro) {
    if (erro instanceof ErroGemini) throw erro;
    if (signal.aborted || (erro instanceof Error && ["TimeoutError", "AbortError"].includes(erro.name))) {
      throw new ErroGemini(504, "Tempo esgotado ao conectar ao Gemini. Tente novamente.");
    }
    if (erro instanceof SyntaxError) throw new ErroGemini(502, "Resposta inesperada do Gemini.");
    throw new ErroGemini(503, "Falha de rede ao conectar ao Gemini. Verifique a internet.");
  }
}

async function falhaHttp(resposta: Response, chave: string): Promise<ErroGemini> {
  const dados: unknown = await resposta.json().catch(() => null);
  const erro = dados && typeof dados === "object" && "error" in dados ? dados.error : null;
  const mensagem = erro && typeof erro === "object" && "message" in erro ? erro.message : null;
  const detalhe = typeof mensagem === "string" ? mensagem.replaceAll(chave, "[omitida]")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 320) : "";
  return new ErroGemini(resposta.status, detalhe || "Falha na geração de conteúdo.");
}

function atraso(valor: string | null): number {
  if (!valor) return 0;
  return /^\d+$/.test(valor) ? Number(valor) * 1000 : Date.parse(valor) - Date.now() || 0;
}

export async function consultar(modelo: string, chave: string, body: string, signal: AbortSignal,
    informar: (ms: number) => void, opcoes: Opcoes = {}): Promise<unknown> {
  const url = destinoGemini(modelo).url + ":generateContent";
  const enviar = opcoes.enviar ?? fetch;
  const aguardar = opcoes.aguardar ?? ((ms, signal) => esperar(ms, undefined, { signal, ref: false }));
  const maxTentativas = opcoes.maxTentativas ?? 3;
  for (let tentativa = 0; ; tentativa++) {
    signal.throwIfAborted();
    let resposta: Response | undefined;
    let conteudo: unknown;
    try {
      resposta = await enviar(url, {
        method: "POST", redirect: "error", body,
        headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)])
      });
      if (resposta.ok) conteudo = await resposta.json();
      else conteudo = await falhaHttp(resposta, chave);
    } catch (erro) {
      signal.throwIfAborted();
      if (erro instanceof SyntaxError) throw new Error("Resposta inválida.");
      resposta = undefined;
    }
    signal.throwIfAborted();
    if (resposta?.ok) return extrair(conteudo);
    const ms = Math.max(1000 * 2 ** tentativa, atraso(resposta?.headers.get("retry-after") ?? null));
    if (tentativa >= maxTentativas || ms > 60000 ||
        (resposta && ![408, 429, 500, 502, 503, 504].includes(resposta.status))) {
      if (conteudo instanceof ErroGemini) throw conteudo;
      throw new ErroGemini(503, "Falha de rede ao consultar o Gemini.");
    }
    informar(ms);
    await aguardar(ms, signal);
  }
}

export async function testarConexao(chave: string, entrada: string, signal: AbortSignal, opcoes: Opcoes): Promise<string> {
  const { modelo, dados } = await enviarUmaVez(chave, entrada, signal, opcoes,
    JSON.stringify({ contents: [{ parts: [{ text: "ok" }] }], generationConfig: { maxOutputTokens: 1 } }));
  if (!dados || typeof dados !== "object" || !("candidates" in dados) || !Array.isArray(dados.candidates) ||
      !dados.candidates.some(c => c?.finishReason === "MAX_TOKENS" ||
        (c?.finishReason === "STOP" && Array.isArray(c.content?.parts) &&
          c.content.parts.some((p: { text?: unknown }) => typeof p?.text === "string")))) {
    throw new ErroGemini(502, "Resposta inesperada do Gemini.");
  }
  return modelo;
}

export async function gerarTexto(chave: string, entrada: string, opcoes: Opcoes, body: string) {
  const { modelo, dados } = await enviarUmaVez(chave, entrada, AbortSignal.timeout(30000), opcoes, body);
  try { return { modelo, resultado: extrair(dados) }; }
  catch { throw new ErroGemini(502, "Resposta inesperada do Gemini."); }
}
