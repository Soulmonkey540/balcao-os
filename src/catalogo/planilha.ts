import ExcelJS from "exceljs";
import type Database from "better-sqlite3";
import { ErroCatalogo, registrarMovimento } from "./estoque.js";
import type { Produto } from "./produtos.js";

export const mimeExcel = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const consulta = "SELECT id, nome, codigo, preco_centavos, estoque, estoque_minimo, ativo FROM produtos ORDER BY nome COLLATE NOCASE, id";

export async function gerarPlanilha(db?: Database.Database) {
  const livro = new ExcelJS.Workbook();
  const aba = livro.addWorksheet("Estoque", { views: [{ state: "frozen", ySplit: 1 }] });
  const titulo = aba.addRow(["Código", "Nome", "Preço", "Estoque", "Estoque Mínimo", "Ativo"]);
  titulo.font = { bold: true, color: { argb: "FFFFFFFF" } };
  titulo.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F6A52" } };
  [18, 40, 20, 14, 20, 12].forEach((n, i) => { aba.getColumn(i + 1).width = n; });
  aba.getColumn(3).numFmt = '"R$ "#,##0.00';
  if (db) {
    for (const p of db.prepare<[], Produto>(consulta).iterate()) {
      aba.addRow([p.codigo, p.nome, p.preco_centavos / 100, p.estoque, p.estoque_minimo, p.ativo ? "Sim" : "Não"]);
    }
  } else {
    aba.addRows([["A01", "Café Expresso", 6.5, 20, 5, "Sim"], ["A02", "Pão de Queijo", 5, 30, 10, "Sim"]]);
  }
  return Buffer.from(await livro.xlsx.writeBuffer());
}

const aliases = {
  nome: ["nome", "produto", "nome do produto", "item", "descricao"],
  preco: ["preco", "preco (r$)", "preco r$", "preco unitario", "valor", "valor (r$)", "valor unitario", "preco venda"],
  codigo: ["codigo", "cod", "cod.", "sku", "ref", "referencia"],
  estoque: ["estoque", "estoque atual", "qtd", "quantidade", "saldo", "saldo atual"],
  estoque_minimo: ["estoque minimo", "minimo", "est minimo", "est. minimo", "estoque min"],
  ativo: ["ativo", "status", "situacao", "disponivel"]
};
type Campo = keyof typeof aliases;
const normalizar = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");

class LinhaInvalida extends Error {}

function valor(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "object") {
    if ("error" in v) throw new LinhaInvalida("Erro de fórmula.");
    if ("result" in v && v.result != null) return valor(v.result);
    if ("richText" in v && Array.isArray(v.richText)) return valor(v.richText.map(p => p.text).join(""));
    if ("hyperlink" in v && "text" in v) return valor(v.text);
    throw new LinhaInvalida("Célula inválida.");
  }
  if (/\p{Cc}/u.test(String(v))) throw new LinhaInvalida("Caractere de controle.");
  return String(v).trim();
}

function centavos(texto: string) {
  const numero = texto.replace(/^R\$\s*/i, "");
  const partes = /^(\d+)(?:,(\d{1,2}))?$/.exec(numero)
    ?? /^(\d{1,3}(?:\.\d{3})+),(\d{1,2})$/.exec(numero)
    ?? /^(\d+)\.(\d{1,2})$/.exec(numero);
  if (!partes) throw new LinhaInvalida("Preço inválido.");
  const n = Number(partes[1]!.replaceAll(".", "") + (partes[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(n)) throw new LinhaInvalida("Preço inválido.");
  return n;
}

function saldo(texto: string, anterior = 0) {
  if (!texto) return anterior;
  if (!/^\d+$/.test(texto) || !Number.isSafeInteger(Number(texto))) throw new LinhaInvalida("Estoque inválido.");
  return Number(texto);
}

function ativo(texto: string, anterior = 1) {
  if (!texto) return anterior;
  const v = normalizar(texto);
  if (["sim", "s", "1", "true", "ativo", "yes"].includes(v)) return 1;
  if (["nao", "n", "0", "false", "inativo", "no"].includes(v)) return 0;
  throw new LinhaInvalida("Situação inválida.");
}

export async function importarPlanilha(db: Database.Database, arquivo: unknown) {
  if (!Buffer.isBuffer(arquivo) || arquivo.subarray(0, 4).toString("hex") !== "504b0304") {
    throw new ErroCatalogo(400, "Envie uma planilha XLSX.");
  }
  const livro = new ExcelJS.Workbook();
  try {
    await livro.xlsx.load(Uint8Array.from(arquivo).buffer);
  } catch {
    throw new ErroCatalogo(400, "Planilha XLSX inválida.");
  }
  const aba = livro.getWorksheet("Estoque") ?? livro.worksheets[0];
  if (!aba) throw new ErroCatalogo(400, "Planilha sem abas.");
  const colunas = new Map<Campo, number>();
  aba.getRow(1).eachCell((celula, i) => {
    const titulo = normalizar(celula.text);
    for (const campo of Object.keys(aliases) as Campo[]) {
      if (aliases[campo].includes(titulo)) colunas.set(campo, i);
    }
  });
  if (!colunas.has("nome") || !colunas.has("preco")) throw new ErroCatalogo(400, "Informe as colunas Nome e Preço.");
  const linhas: ExcelJS.Row[] = [];
  aba.eachRow((linha, i) => {
    if (i === 1) return;
    let vazia = true;
    linha.eachCell(c => { if (typeof c.value !== "string" || c.value.trim()) vazia = false; });
    if (!vazia) linhas.push(linha);
    if (linhas.length > 5000) throw new ErroCatalogo(400, "O limite é de 5000 linhas.");
  });

  return db.transaction(() => {
    const nomes = new Map<string, Produto>();
    const codigos = new Map<string, number>();
    for (const p of db.prepare<[], Produto>(consulta).iterate()) {
      nomes.set(normalizar(p.nome), p);
      if (p.codigo) codigos.set(p.codigo, p.id);
    }
    const inserir = db.prepare("INSERT INTO produtos(nome,codigo,preco_centavos,estoque,estoque_minimo,ativo) VALUES (?,?,?,?,?,?)");
    const atualizar = db.prepare("UPDATE produtos SET nome=?,codigo=?,preco_centavos=?,estoque=?,estoque_minimo=?,ativo=? WHERE id=?");
    const erros: { linha: number; motivo: string }[] = [];
    let criados = 0, atualizados = 0;
    for (const linha of linhas) {
      const ler = (campo: Campo) => {
        const i = colunas.get(campo);
        return i ? valor(linha.getCell(i).value) : "";
      };
      try {
        const nome = ler("nome");
        const chave = normalizar(nome);
        if (!chave) throw new LinhaInvalida("Nome vazio.");
        const anterior = nomes.get(chave);
        const codigo = ler("codigo") || anterior?.codigo || null;
        if (codigo && codigos.has(codigo) && codigos.get(codigo) !== anterior?.id) {
          throw new LinhaInvalida("Código já cadastrado em outro produto.");
        }
        const preco_centavos = centavos(ler("preco"));
        const estoque = saldo(ler("estoque"), anterior?.estoque);
        const estoque_minimo = saldo(ler("estoque_minimo"), anterior?.estoque_minimo);
        const habilitado = ativo(ler("ativo"), anterior?.ativo);
        const dados = [nome, codigo, preco_centavos, estoque, estoque_minimo, habilitado];
        let id: number;
        if (anterior) {
          id = anterior.id;
          atualizar.run(...dados, id);
          if (anterior.codigo) codigos.delete(anterior.codigo);
          atualizados++;
        } else {
          id = Number(inserir.run(...dados).lastInsertRowid);
          criados++;
        }
        const delta = estoque - (anterior?.estoque ?? 0);
        if (delta) registrarMovimento(db, id, delta);
        nomes.set(chave, { id, nome, codigo, preco_centavos, estoque, estoque_minimo, ativo: habilitado });
        if (codigo) codigos.set(codigo, id);
      } catch (erro) {
        if (!(erro instanceof LinhaInvalida)) throw erro;
        erros.push({ linha: linha.number, motivo: erro.message });
      }
    }
    return { criados, atualizados, ignorados: erros.length, total_lidos: linhas.length, erros };
  }).immediate();
}
