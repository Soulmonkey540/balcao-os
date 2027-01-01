import type { NivelRigorIA } from "../config.js";
import { sanitizar } from "../whatsapp/entrada.js";
import type { Lote } from "../whatsapp/sessoes.js";
import { contrato, pedido, type PedidoExtraido, type RetornoGemini, type UltimoPedido } from "./contrato.js";

type Esquema =
  | { type: "string"; enum?: readonly string[] }
  | { type: "integer"; minimum: number }
  | { type: "boolean" }
  | { type: "array"; items: Esquema }
  | { type: "object"; properties: Record<string, Esquema>; required: string[] };

export function seguro(valor: string): boolean {
  return sanitizar(valor) !== "[dados sensíveis removidos]" &&
    !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\p{Cf}]|\b(?:cpf|cvv2?|cvc2?|senha|validade|código de segurança)\b/iu.test(valor);
}

function registro(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

// Somente na fronteira do Gemini. O catálogo local determina vínculo e preço.
export function normalizarResposta(valor: unknown): unknown {
  if (!registro(valor)) return valor;
  const p = valor.pedido;
  if (registro(p)) {
    for (const campo of ["nome_cliente", "endereco", "pagamento", "observacoes", "horario"]) {
      p[campo] ??= "";
    }
    if (p.entrega === null || p.entrega === "") delete p.entrega;
    if (Array.isArray(p.itens)) for (const item of p.itens) {
      if (!registro(item)) continue;
      item.observacao ??= "";
      if (typeof item.quantidade === "string" && /^[0-9]{1,10}$/.test(item.quantidade)) {
        item.quantidade = Number(item.quantidade);
      }
      if (item.produto_id === null || item.produto_id === 0 || item.produto_id === "" || item.produto_id === "0") {
        delete item.produto_id;
      }
      if (item.avulso === true) delete item.avulso;
      if (item.preco_unitario === null) delete item.preco_unitario;
    }
  }
  if (registro(valor.alteracao)) valor.alteracao.aviso_operador ??= "";
  return valor;
}

export class ErroEsquema extends Error {}

// O caminho usa somente nomes do contrato e índices locais.
function conferir(regra: Esquema, valor: unknown, caminho = "resposta"): void {
  switch (regra.type) {
    case "string":
      if (typeof valor !== "string") break;
      if (!seguro(valor)) throw new ErroEsquema(caminho + " contém texto inseguro");
      if (regra.enum && !regra.enum.includes(valor)) throw new ErroEsquema(caminho + " fora da enumeração");
      return;
    case "integer":
      if (typeof valor === "number" && Number.isSafeInteger(valor) &&
          valor >= regra.minimum && valor < 10 ** 10) return;
      throw new ErroEsquema(caminho + " exige inteiro entre 1 e 9999999999");
    case "boolean":
      if (typeof valor === "boolean") return;
      break;
    case "array":
      if (!Array.isArray(valor)) break;
      valor.forEach((v, i) => conferir(regra.items, v, caminho + "[" + i + "]"));
      return;
    case "object":
      if (!registro(valor)) break;
      for (const k of regra.required) {
        if (!Object.hasOwn(valor, k)) throw new ErroEsquema(caminho + "." + k + " ausente");
        conferir(regra.properties[k]!, valor[k], caminho + "." + k);
      }
      if (Object.keys(valor).length !== regra.required.length) throw new ErroEsquema(caminho + " com campo extra");
      return;
  }
  throw new ErroEsquema(caminho + " exige tipo " + regra.type);
}

export function lerPedido(valor: unknown): PedidoExtraido {
  conferir(pedido, valor, "pedido");
  const dados = valor as PedidoExtraido;
  if (dados.itens.some(i => !i.nome.trim())) {
    throw new Error("Confira os itens e a forma de pagamento.");
  }
  return dados;
}

const normal = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");

function linhas(p: PedidoExtraido): string[] {
  const itens = new Map<string, number>();
  for (const i of p.itens) {
    const chave = normal(i.nome) + "|" + normal(i.observacao);
    itens.set(chave, (itens.get(chave) ?? 0) + i.quantidade);
  }
  return [
    ...Array.from(itens, ([nome, total]) => total + "|" + nome),
    ...(["nome_cliente", "endereco", "pagamento", "observacoes", "horario"] as const)
      .map(k => k + "|" + normal(p[k]))
  ];
}

function mudou(antes: PedidoExtraido, depois: PedidoExtraido, diferencas: string[]): boolean {
  const a = linhas(antes), b = linhas(depois);
  const mudancas = [...a.filter(l => !b.includes(l)), ...b.filter(l => !a.includes(l))];
  const termos = new Set(mudancas.flatMap(l => l.match(/[a-z]{3,}/g) ?? []));
  return diferencas.every(d => normal(d).match(/[a-z]{3,}/g)?.some(t => termos.has(t)));
}

function evidencia(lote: Lote, sinal: RegExp): boolean {
  return lote.mensagens.some(m => {
    if (!m.nova) return false;
    if (m.tipo === "audio") return true;
    const frase = normal(m.conteudo).replace(/\bnao precisa (?:de )?troco\b/g, "");
    return !/\?|\b(nao|talvez|nem|nunca|se|poderia)\b/.test(frase) && sinal.test(frase);
  });
}

function confirmou(lote: Lote, nivel: NivelRigorIA): boolean {
  const novas = lote.mensagens.filter(m => m.nova);
  const textos = novas.filter(m => m.tipo === "texto").map(m => ({
    remetente: m.remetente,
    texto: normal(m.conteudo).replace(/\bnao precisa (?:de )?(troco|sacola|talher|guardanapo|nota|embalagem)\b/g, "")
  }));
  if (textos.some(({ texto }) => /\b(nao|nem|nunca|talvez|depende|desconsider\w*|deixa pra la)\b/.test(texto))) return false;
  if (nivel === "rigoroso") {
    return novas.some(m => m.remetente === "ATENDENTE" && m.tipo === "audio") ||
      textos.some(({ remetente, texto }) => remetente === "ATENDENTE" && !texto.includes("?") &&
        /\b(confirmad[oa]|confirmo|fechad[oa]|fechou|pedido aceito|confirmando o pedido)\b/.test(texto));
  }
  if (novas.some(m => m.tipo === "audio")) return true;
  if (nivel === "muito_liberal") {
    return textos.some(({ texto }) => texto.trim() && !/\?|\b(quanto|cardapio|menu|precos?|valor(?:es)?|orcamento)\b/.test(texto));
  }
  return textos.some(({ texto, remetente }) => texto.split(/(?<=[.!?])\s*/).some(frase => {
    if (/\?|\b(se(?! possivel\b)|poderia|quanto|sera que|gostaria de saber)\b/.test(frase)) return false;
    if (/\b(quero (saber|ver|consultar)|cardapio|menu|precos?|valor(?:es)?|orcamento)\b/.test(frase)) return false;
    if (/\b(confirmo|confirmad[oa]|fechad[oa]|fechou|combinado|pode (fechar|confirmar|mandar|enviar|preparar|fazer)|pedido aceito)\b/.test(frase)) return true;
    if (remetente === "ATENDENTE") {
      return /\b(blz|beleza|anotad[oa]|anotei|ok(?:ay)?|certo|certinho|show|perfeito|pode deixar|ja vai sair|vai sair|saindo|ja (?:estou |to |vou )?(?:fazendo|preparando|fazer|preparar|mandar|enviar)|em preparo|ta bom|tudo certo|tranquilo)\b/.test(frase);
    }
    return /\b(quero|vou querer|manda|mande|envia|envie|prepara|separa|vou pedir|vou levar|me ve|ve pra mim|faz|faca|coloca|poe|bota|pode ser)\s+\w|(?:^|\s)(pra|para) (entregar|retirar|entrega|retirada)\b/.test(frase);
  }));
}

export function validar(valor: unknown, lote: Lote, ultimo?: UltimoPedido, nivel: NivelRigorIA = "equilibrado"): RetornoGemini {
  conferir(contrato, valor);
  const resposta = valor as RetornoGemini;
  const { acao, alteracao, resumo_curto } = resposta;
  const atual = lerPedido(resposta.pedido);
  const { houve_troca, aviso_operador, diferencas } = alteracao;
  const erro = new Error("Confira a interpretação.");
  if (!resumo_curto.trim() || (resposta.confianca === "baixa" && acao !== "pedido_confirmado")) throw erro;
  if (acao === "alteracao_pos_pedido" || acao === "cancelamento_pos_pedido") {
    // Uma solicitação anterior no lote não prevalece sobre uma retratação explícita.
    if (lote.mensagens.some(m => m.nova && m.tipo === "texto" &&
        /\b(nao (?:precisa |e pra )?(?:cancel|troc(?!o\b)|alter|mud|tir|remov)\w*|desconsider\w*|deixa como (?:esta|ta|estava|antes))\b/.test(normal(m.conteudo)))) throw erro;
    if (!ultimo || ultimo.estado === "cancelado" || !aviso_operador.trim() ||
        !diferencas.length || diferencas.some(d => !d.trim())) throw erro;
    if (acao === "alteracao_pos_pedido") {
      if (!houve_troca || !atual.itens.length || !mudou(ultimo.atual, atual, diferencas) ||
          !evidencia(lote, /\b(troc\w*|substitu\w*|alter\w*|mud\w*|retir\w*|tir\w*|remov\w*|inclu\w*|adicion\w*|acrescent\w*|mais|sem|em vez)\b/)) throw erro;
    } else if (houve_troca || (atual.itens.length &&
        linhas(atual).sort().join("\n") !== linhas(ultimo.atual).sort().join("\n")) || !diferencas.some(d =>
      /\bcancel\w*.*\b(integral|total|todo|tudo|inteiro)\b/.test(normal(d))) ||
      !evidencia(lote, /\b(cancel\w*|desist\w*)\s+((d?o|meu|o meu) )?(pedido|tudo|inteiro|total|integral)\b/)) throw erro;
  } else {
    if (houve_troca || aviso_operador !== "" || diferencas.length) throw erro;
    const novas = lote.mensagens.filter(m => m.nova);
    if (acao === "pedido_confirmado" && ultimo && ultimo.estado !== "cancelado" &&
        novas.length && novas.every(m => m.tipo === "texto" &&
          /^(pedido )?(confirmad[oa]|fechad[oa]|confirmo|fechou|combinado)[.!]*$/.test(normal(m.conteudo))) &&
        linhas(atual).sort().join("\n") === linhas(ultimo.atual).sort().join("\n")) {
      return { ...resposta, acao: "ignorar" };
    }
    if (acao === "pedido_confirmado" && (!atual.itens.length ||
        lote.mensagens.some(m => m.nova && /\b(cancel\w*|desist\w*|troc(?:a\w*|o por)|substitu\w*|alterar|mudar)\b/.test(normal(m.conteudo))) ||
        (ultimo && !evidencia(lote, /\b(novo|outro|mais um|de novo|repetir|novamente|segunda compra)\b/)))) throw erro;
    if (acao === "pedido_confirmado" && (resposta.confianca === "baixa" || !confirmou(lote, nivel))) {
      return { ...resposta, acao: "em_andamento" };
    }
  }
  return resposta;
}
