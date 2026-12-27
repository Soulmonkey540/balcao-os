import { setTimeout as esperar } from "node:timers/promises";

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
  if (candidato?.finishReason !== "STOP" || !Array.isArray(partes) ||
      partes.length !== 1 || typeof partes[0]?.text !== "string" || partes[0].thought) throw erro;
  return JSON.parse(partes[0].text);
}

function atraso(valor: string | null): number {
  if (!valor) return 0;
  return /^\d+$/.test(valor) ? Number(valor) * 1000 : Date.parse(valor) - Date.now() || 0;
}

export async function consultar(modelo: string, chave: string, body: string, signal: AbortSignal,
    informar: (ms: number) => void, opcoes: Opcoes = {}): Promise<unknown> {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modelo) + ":generateContent";
  const enviar = opcoes.enviar ?? fetch;
  const aguardar = opcoes.aguardar ?? ((ms, signal) => esperar(ms, undefined, { signal }));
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
      else await resposta.body?.cancel();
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
      throw new Error("Gemini indisponível.");
    }
    informar(ms);
    await aguardar(ms, signal);
  }
}
