export interface Formato {
  largura_mm: 58 | 80;
  codificacao: "CP860" | "CP850" | "ASCII";
  corte: number;
  remover_acentos?: number | boolean;
  linhas_extras?: number;
  nome_loja: string;
  cabecalho: string;
  rodape: string;
}

interface Item { nome: string; quantidade: number }
export type Conteudo =
  | { tipo: "teste" }
  | { tipo: "fechamento"; dia: string; horario: string; quantidade_vendas: number; quantidade_pedidos: number;
      total_centavos: number; pix_centavos: number; dinheiro_centavos: number; cartao_centavos: number;
      outros_centavos: number; outros_detalhe?: { pagamento: string; total_centavos: number }[] }
  | { tipo: "venda"; id: number; pagamento: string; total_centavos: number; observacao: string;
      itens: (Item & { unitario_centavos: number })[] }
  | { tipo: "pedido"; id: number; horario: string; nome_cliente: string; telefone_cliente?: string; endereco: string;
      pagamento: string; observacoes: string; itens: (Item & { observacao: string })[] }
  | { tipo: "alteracao"; pedido_id: number; cancelamento: boolean; diferencas: string[] };

const tabelas = {
  CP860: "ÇüéâãàÁçêÊèÍÔìÃÂÉÀÈôõòÚùÌÕÜ¢£Ù₧ÓáíóúñÑªº¿Ò¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ",
  CP850: "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ",
  ASCII: ""
};

export function telefoneSeguroParaCupom(valor: string): boolean {
  return /^(?:\(\d{2}\) ?\d{4,5}-\d{4}|\+?\d{8,15})$/.test(valor);
}

export function textoSeguro(valor: string): boolean {
  const normal = valor.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return !/(?:\p{Nd}[.\s/\p{Pd}−]*){11}|\b(cpf|cvv2?|cvc2?|cid|senha|validade|c[oó]digo de seguran[cç]a)\b\s*[:=-]?\s*\p{Nd}/iu.test(normal);
}

function normalizar(texto: string, tabela: string): string {
  return texto.normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/[^\x20-\x7e]/gu, c => {
    if (tabela.includes(c)) return c;
    const simples = c.normalize("NFD")[0]!;
    return /[a-z]/i.test(simples) ? simples : "?";
  });
}

function* quebrar(texto: string, limite: number) {
  let linha = "";
  for (let palavra of texto.trim().split(/\s+/)) {
    if (linha && linha.length + 1 + palavra.length > limite) {
      yield linha;
      linha = "";
    }
    while (palavra.length > limite) {
      yield palavra.slice(0, limite);
      palavra = palavra.slice(limite);
    }
    linha += (linha ? " " : "") + palavra;
  }
  if (linha) yield linha;
}

function reais(valor: number): string {
  return "R$ " + Math.floor(valor / 100) + "," + String(valor % 100).padStart(2, "0");
}

export function renderizar(f: Formato, dados: Conteudo) {
  const colunas = f.largura_mm === 58 ? 32 : 48;
  const tabela = f.remover_acentos ? "" : tabelas[f.codificacao];
  const linhas: { texto: string; destaque: boolean }[] = [];
  const bytes = [27, 64];
  if (tabela) bytes.push(27, 116, f.codificacao === "CP860" ? 3 : 2);
  function escrever(valor: string, destaque = false) {
    if (!textoSeguro(valor)) throw new Error("Texto impróprio para impressão.");
    emitir(valor, destaque);
  }
  function emitir(valor: string, destaque = false) {
    if (f.remover_acentos) {
      valor = valor.replace(/º/g, "o").replace(/ª/g, "a").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    }
    const limite = destaque ? colunas / 2 : colunas;
    if (destaque) bytes.push(27, 69, 1, 29, 33, 17);
    for (const parte of valor.split(/\r?\n/)) {
      const recuo = dados.tipo === "fechamento" && parte.startsWith("  ") ? "  " : "";
      for (const linha of quebrar(normalizar(parte, tabela), limite - recuo.length)) {
        const texto = destaque ? " ".repeat(Math.floor((limite - linha.length) / 2)) + linha : recuo + linha;
        linhas.push({ texto, destaque });
        for (const c of texto) bytes.push(c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 128 + tabela.indexOf(c));
        bytes.push(10);
      }
    }
    if (destaque) bytes.push(29, 33, 0, 27, 69, 0);
  }
  if (dados.tipo === "alteracao") {
    if (!dados.diferencas.length || dados.diferencas.some(d => !d.trim())) throw new Error("Faltam diferenças.");
    escrever("=".repeat(colunas));
    escrever("*** ATENCAO: TROCA / ALTERACAO ***", true);
    escrever("PEDIDO " + dados.pedido_id, true);
    if (dados.cancelamento) escrever("CANCELAMENTO INTEGRAL", true);
    escrever("=".repeat(colunas));
    for (const diferenca of dados.diferencas) escrever(diferenca);
  }
  escrever(f.nome_loja);
  escrever(f.cabecalho);
  switch (dados.tipo) {
    case "fechamento":
      escrever("FECHAMENTO DE CAIXA", true);
      escrever("Data: " + dados.dia + (dados.horario ? " " + dados.horario : ""));
      escrever("=".repeat(colunas));
      escrever("Pedidos no dia: " + dados.quantidade_pedidos);
      escrever("Vendas: " + dados.quantidade_vendas);
      escrever("-".repeat(colunas));
      escrever("Pix: " + reais(dados.pix_centavos));
      escrever("Dinheiro: " + reais(dados.dinheiro_centavos));
      escrever("Cartão: " + reais(dados.cartao_centavos));
      escrever("Outros: " + reais(dados.outros_centavos));
      for (const item of dados.outros_detalhe ?? []) {
        escrever("  " + item.pagamento + ": " + reais(item.total_centavos));
      }
      escrever("=".repeat(colunas));
      escrever("TOTAL " + reais(dados.total_centavos), true);
      break;
    case "teste":
      escrever("CUPOM DE TESTE", true);
      escrever("ação, pão, açúcar, café");
      escrever("123456789|".repeat(5).slice(0, colunas));
      break;
    case "venda":
      escrever("VENDA " + dados.id, true);
      for (const item of dados.itens) {
        escrever(item.nome);
        escrever(item.quantidade + " x " + reais(item.unitario_centavos) + " = " +
          reais(item.quantidade * item.unitario_centavos));
      }
      escrever("Total " + reais(dados.total_centavos), true);
      escrever("Pagamento: " + dados.pagamento);
      escrever(dados.observacao);
      break;
    case "pedido":
      escrever("PEDIDO " + dados.id, true);
      escrever(dados.horario);
      const tel = dados.telefone_cliente?.trim();
      if (tel && telefoneSeguroParaCupom(tel)) {
        emitir("Cliente: " + tel);
        if (dados.nome_cliente.trim() && dados.nome_cliente.trim() !== tel) escrever("Nome: " + dados.nome_cliente);
      } else escrever(dados.nome_cliente);
      for (const item of dados.itens) {
        escrever(item.quantidade + " x " + item.nome);
        escrever(item.observacao);
      }
      escrever(dados.observacoes);
      escrever(dados.endereco);
      if (dados.pagamento) escrever("Pagamento: " + dados.pagamento);
  }
  escrever(f.rodape);
  bytes.push(27, 100, 4);
  if (f.linhas_extras && f.linhas_extras > 0) {
    const extras = Math.min(12, Math.max(0, Math.trunc(f.linhas_extras)));
    for (let i = 0; i < extras; i++) bytes.push(10);
  }
  if (f.corte) bytes.push(29, 86, 1);
  return { previa: { colunas, linhas }, escpos: Buffer.from(bytes) };
}
