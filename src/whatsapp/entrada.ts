import { extrairTelefoneJid, limparNomeContato, sanitizar } from "./telefone.js";

export interface Audio {
  mime: string;
  mediaKey: Uint8Array;
  directPath?: string;
  url?: string;
}

export const MAX_ATRASO_MENSAGEM_S = 10 * 60;
export type TipoAnexo = "imagem" | "pdf" | "documento";
export interface AnexoRecebido {
  conversa: string;
  telefone: string;
  messageId: string;
  tipo: TipoAnexo;
  enviada: number;
}

export interface Entrada {
  messageId: string;
  anexoTipo?: TipoAnexo;
  audio?: Audio;
  conversa: string;
  telefone: string;
  nomeContato: string;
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

export { sanitizar } from "./telefone.js";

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

function tipoAnexo(dados?: Record<string, unknown>): TipoAnexo | undefined {
  if (objeto(dados?.imageMessage)) return "imagem";
  const doc = objeto(dados?.documentMessage);
  if (!doc) return;
  const mime = typeof doc.mimetype === "string" ? doc.mimetype.toLowerCase() : "";
  if (mime.includes("pdf") || (typeof doc.fileName === "string" && /\.pdf$/i.test(doc.fileName))) return "pdf";
  return mime.startsWith("image/") ? "imagem" : "documento";
}

export function* entradas(evento: unknown, corte: number, pausa = false,
    resolver = (principal: string, telefone?: string, _lid?: string) => telefone ?? principal,
    agoraSegundos = Math.floor(Date.now() / 1000), aoAnexo?: (anexo: AnexoRecebido) => void): Generator<Entrada> {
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
    if (agoraSegundos - instante > MAX_ATRASO_MENSAGEM_S) { descartar("mensagem_antiga"); continue; }
    if (typeof chave.id !== "string" || !chave.id.trim() || chave.id.length > 256) {
      descartar("id_invalido");
      continue;
    }
    const outro = individual(chave.remoteJidAlt);
    const telefone = [principal, outro, ...(chave.fromMe ? [] : [individual(chave.senderPn), individual(mensagem?.senderPn), individual(chave.participantAlt)])]
      .find(j => j?.endsWith("@s.whatsapp.net"));
    const lid = [principal, outro].find(j => j?.endsWith("@lid"));
    const conversa = resolver(principal, telefone, lid);
    const remetente = chave.fromMe ? "ATENDENTE" : "CLIENTE";
    const nome = chave.fromMe ? "" : limparNomeContato(mensagem?.pushName);
    const messageId = chave.id.trim();
    const base = { conversa, messageId, telefone: extrairTelefoneJid(telefone),
      nomeContato: nome === lid?.split("@")[0] ? "" : nome,
      chave: JSON.stringify([conversa, remetente, messageId]), enviada: instante * 1000 };
    const dados = desembrulhar(mensagem?.message);
    const anexoTipo = chave.fromMe ? undefined : tipoAnexo(dados);
    const texto = [dados?.conversation, objeto(dados?.extendedTextMessage)?.text,
      objeto(dados?.documentMessage)?.caption].find((v): v is string => typeof v === "string" && !!v.trim());
    const media = objeto(dados?.audioMessage);
    const mime = media?.mimetype;
    const conteudo = texto && sanitizar(texto);
    if (conteudo) {
      yield { ...base, remetente, tipo: "texto", conteudo, anexoTipo };
    } else if (typeof mime === "string" && /^audio\/(ogg|wav|mpeg|mp3|aac|flac|aiff)(;|$)/i.test(mime)) {
      const audio = media?.mediaKey instanceof Uint8Array ? {
        mime: mime.split(";")[0]!.toLowerCase(), mediaKey: media.mediaKey,
        directPath: typeof media.directPath === "string" ? media.directPath : undefined,
        url: typeof media.url === "string" ? media.url : undefined
      } : undefined;
      yield { ...base, remetente, tipo: "audio", conteudo: "[áudio]", audio };
    } else {
      if (anexoTipo) aoAnexo?.({ conversa, messageId, telefone: base.telefone, enviada: base.enviada, tipo: anexoTipo });
      descartar(media && !anexoTipo ? "audio_incompativel" : "sem_texto");
    }
  }
}

