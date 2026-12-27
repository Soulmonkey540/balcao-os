import { textoSeguro } from "../impressao/escpos.js";

export interface Audio {
  mime: string;
  mediaKey: Uint8Array;
  directPath?: string;
  url?: string;
}

export interface Entrada {
  audio?: Audio;
  conversa: string;
  chave: string;
  remetente: "CLIENTE" | "ATENDENTE";
  tipo: "texto" | "audio";
  conteudo: string;
  enviada: number;
}

function objeto(valor: unknown): Record<string, unknown> | undefined {
  if (valor && typeof valor === "object" && !Array.isArray(valor)) return valor as Record<string, unknown>;
}

function individual(valor: unknown): string | undefined {
  if (typeof valor !== "string") return;
  const partes = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid|c\.us)$/.exec(valor);
  if (partes) return partes[1] + (partes[2] === "lid" ? "@lid" : "@s.whatsapp.net");
}

function segundos(valor: unknown): number {
  // O protobuf também representa timestamps com Long.
  const long = objeto(valor);
  if (long && long.high === 0 && typeof long.low === "number" && Number.isInteger(long.low)) {
    return long.low >>> 0;
  }
  return typeof valor === "number" && Number.isSafeInteger(valor * 1000) && Number.isInteger(valor) ? valor : 0;
}

export function sanitizar(texto: string): string {
  const normal = texto.normalize("NFKC").replace(/[\r\n\t]/g, " ").replace(/[\p{Cf}\p{Cc}]/gu, "").trim();
  const sensivel = /\b(?:cpf|cvv2?|cvc2?|cartão|cartao|validade|senha|código de segurança)\b/i;
  if (!textoSeguro(normal) || /@(?:s\.whatsapp\.net|lid)\b|\S+@\S+\.\S+/i.test(normal) ||
      (sensivel.test(normal) && /\p{Nd}/u.test(normal))) {
    return "[dados sensíveis removidos]";
  }
  return normal;
}

export function* entradas(evento: unknown, corte: number): Generator<Entrada> {
  const lote = objeto(evento);
  if (lote?.type !== "notify" || !Array.isArray(lote.messages)) return;
  for (const item of lote.messages) {
    const mensagem = objeto(item);
    const chave = objeto(mensagem?.key);
    const principal = individual(chave?.remoteJid);
    const instante = segundos(mensagem?.messageTimestamp);
    if (!principal || instante <= 0 || instante < corte || typeof chave?.fromMe !== "boolean" ||
        typeof chave.id !== "string" || !chave.id.trim() || chave.id.length > 256) continue;
    const outro = individual(chave.remoteJidAlt);
    const conversa = principal.endsWith("@lid") && outro?.endsWith("@s.whatsapp.net") ? outro : principal;
    const remetente = chave.fromMe ? "ATENDENTE" : "CLIENTE";
    const base = { conversa, chave: JSON.stringify([conversa, remetente, chave.id]), enviada: instante * 1000 };
    const corpo = objeto(mensagem?.message);
    const dados = objeto(objeto(corpo?.ephemeralMessage)?.message) ?? corpo;
    const texto = dados?.conversation || objeto(dados?.extendedTextMessage)?.text;
    const media = objeto(dados?.audioMessage);
    const mime = media?.mimetype;
    if (typeof texto === "string") {
      const conteudo = sanitizar(texto);
      if (conteudo) yield { ...base, remetente, tipo: "texto", conteudo };
    } else if (typeof mime === "string" && /^audio\/(ogg|wav|mpeg|mp3|aac|flac|aiff)(;|$)/i.test(mime)) {
      const audio = media?.mediaKey instanceof Uint8Array ? {
        mime: mime.split(";")[0]!.toLowerCase(), mediaKey: media.mediaKey,
        directPath: typeof media.directPath === "string" ? media.directPath : undefined,
        url: typeof media.url === "string" ? media.url : undefined
      } : undefined;
      yield { ...base, remetente, tipo: "audio", conteudo: "[áudio]", audio };
    }
  }
}

