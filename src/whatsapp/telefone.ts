import { textoSeguro } from "../impressao/escpos.js";

export function sanitizar(texto: string): string {
  const normal = texto.normalize("NFKC").replace(/[\r\n\t]/g, " ").replace(/[\p{Cf}\p{Cc}]/gu, "").trim();
  const sensivel = /\b(?:cpf|cvv2?|cvc2?|cartão|cartao|validade|senha|código de segurança)\b/i;
  if (!textoSeguro(normal) || /@(?:s\.whatsapp\.net|lid)\b|\S+@\S+\.\S+/i.test(normal) ||
      (sensivel.test(normal) && /\p{Nd}/u.test(normal))) {
    return "[dados sensíveis removidos]";
  }
  return normal;
}

export function formatarTelefone(valor: string): string {
  const n = valor.replace(/\D/g, "");
  if (!/^\d{8,15}$/.test(n)) return "";
  return n.replace(/^55(\d{2})(9?\d{4})(\d{4})$/, "($1) $2-$3");
}

export function extrairTelefoneJid(jid: unknown): string {
  const partes = typeof jid === "string" && /^(\d{8,15})(?::\d+)?@(?:s\.whatsapp\.net|c\.us)$/.exec(jid);
  return partes ? formatarTelefone(partes[1]!) : "";
}

export function limparNomeContato(valor: unknown): string {
  if (typeof valor !== "string") return "";
  const nome = sanitizar(valor);
  return /@lid|@s\.whatsapp\.net|\[dados sensíveis removidos\]/i.test(nome) ? "" : nome;
}

function comparar(valor: string) {
  return valor.replace(/[()\s+-]/g, "").toLowerCase();
}

export function identificarCliente({ telefone, nomeCliente, nomeContato }: {
  telefone?: string | null; nomeCliente?: string | null; nomeContato?: string | null;
}) {
  const valor = telefone?.trim() ?? "";
  const telefone_cliente = extrairTelefoneJid(valor) ||
    (/^\(\d{2}\) ?\d{4,5}-\d{4}$/.test(valor) ? valor : /^\+?\d{8,15}$/.test(valor) ? formatarTelefone(valor) : "");
  const nome_contato = limparNomeContato(nomeContato);
  const nome = limparNomeContato(nomeCliente) || nome_contato;
  return { telefone_cliente, nome_contato, cliente_principal: telefone_cliente || nome,
    cliente_secundario: telefone_cliente && comparar(nome) !== comparar(telefone_cliente) ? nome : "" };
}

// Campos internos de consulta. Remover a conversa antes de entregar a linha à API.
export const camposCliente = `coalesce(nullif(p.cliente_telefone,''),nullif(s.cliente_telefone,''),
    CASE WHEN instr(s.conversa,'@') > 0 THEN s.conversa END) telefone,
  coalesce(nullif(p.cliente_nome_contato,''),s.cliente_nome) nomeContato,
  json_extract(p.atual_json,'$.nome_cliente') nomeCliente`;

export interface DadosCliente {
  telefone: string | null;
  nomeContato: string | null;
  nomeCliente: string | null;
}

export function comCliente<T extends DadosCliente>({ telefone, nomeContato, nomeCliente, ...linha }: T) {
  const { nome_contato, ...cliente } = identificarCliente({ telefone, nomeContato, nomeCliente });
  return { ...linha, ...cliente };
}
