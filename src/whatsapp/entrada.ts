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

const envelopes = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2",
  "viewOnceMessageV2Extension", "editedMessage", "documentWithCaptionMessage"];

function desembrulhar(valor: unknown) {
  let corpo = objeto(valor);
  for (let i = 0; corpo && i < 10; i++) {
    const envelope = envelopes.find(nome => corpo?.[nome] != null);
    if (!envelope) break;
    corpo = objeto(objeto(corpo[envelope])?.message);
  }
  return corpo;
}

export function motivoColetivo(jid: string) {
  if (jid.endsWith("@g.us")) return "grupo";
  if (jid === "status@broadcast") return "status";
  if (jid.endsWith("@broadcast")) return "broadcast";
  if (jid.endsWith("@newsletter")) return "newsletter";
}

export function descartar(motivo: string): void {
  console.log("[WA] descartada: " + motivo);
}

export function* entradas(evento: unknown, corte: number, pausa = false,
    resolver = (principal: string, telefone?: string, _lid?: string) => telefone ?? principal): Generator<Entrada> {
  const lote = objeto(evento);
  const tipo = lote?.type === "notify" || lote?.type === "append" ? lote.type : "desconhecido";
  console.log("[WA] evento messages.upsert " + tipo + " mensagens=" +
    (Array.isArray(lote?.messages) ? lote.messages.length : 0));
  if (pausa) return descartar("leitura_pausada");
  if (tipo !== "notify") return descartar("tipo_" + tipo);
  if (!Array.isArray(lote?.messages)) return descartar("lote_invalido");
  for (const item of lote.messages) {
    const mensagem = objeto(item);
    const chave = objeto(mensagem?.key);
    const jid = chave?.remoteJid;
    const principal = individual(jid);
    if (!principal) {
      descartar((typeof jid === "string" && motivoColetivo(jid)) || "jid_ignorado");
      continue;
    }
    if (typeof chave?.fromMe !== "boolean") { descartar("remetente_invalido"); continue; }
    const instante = segundos(mensagem?.messageTimestamp);
    if (instante <= 0) { descartar("timestamp_invalido"); continue; }
    if (instante < corte) { descartar("anterior_ao_corte"); continue; }
    if (typeof chave.id !== "string" || !chave.id.trim() || chave.id.length > 256) {
      descartar("id_invalido");
      continue;
    }
    const outro = individual(chave.remoteJidAlt);
    const telefone = [principal, outro, ...(chave.fromMe ? [] : [individual(chave.senderPn), individual(mensagem?.senderPn)])]
      .find(j => j?.endsWith("@s.whatsapp.net"));
    const lid = [principal, outro].find(j => j?.endsWith("@lid"));
    const conversa = resolver(principal, telefone, lid);
    const remetente = chave.fromMe ? "ATENDENTE" : "CLIENTE";
    const base = { conversa, chave: JSON.stringify([conversa, remetente, chave.id]), enviada: instante * 1000 };
    const dados = desembrulhar(mensagem?.message);
    const texto = [dados?.conversation, objeto(dados?.extendedTextMessage)?.text,
      objeto(dados?.documentMessage)?.caption].find((v): v is string => typeof v === "string" && !!v.trim());
    const media = objeto(dados?.audioMessage);
    const mime = media?.mimetype;
    if (typeof texto === "string") {
      const conteudo = sanitizar(texto);
      if (conteudo) yield { ...base, remetente, tipo: "texto", conteudo };
      else descartar("sem_texto");
    } else if (typeof mime === "string" && /^audio\/(ogg|wav|mpeg|mp3|aac|flac|aiff)(;|$)/i.test(mime)) {
      const audio = media?.mediaKey instanceof Uint8Array ? {
        mime: mime.split(";")[0]!.toLowerCase(), mediaKey: media.mediaKey,
        directPath: typeof media.directPath === "string" ? media.directPath : undefined,
        url: typeof media.url === "string" ? media.url : undefined
      } : undefined;
      yield { ...base, remetente, tipo: "audio", conteudo: "[áudio]", audio };
    } else descartar(media ? "audio_incompativel" : "sem_texto");
  }
}

