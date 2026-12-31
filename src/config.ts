import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { textoSeguro } from "./impressao/escpos.js";
import { isIPv4 } from "node:net";
import type Database from "better-sqlite3";

export const MOLDE_REGRAS_PADRAO = `Formas de pagamento:
[Informe os meios aceitos e as condições de troco.]

Entrega e retirada:
[Confirme áreas atendidas, taxas, prazos e horários de retirada.]

Adicionais:
[Liste opções, valores e limites por item.]

Itens avulsos e observações:
[Descreva itens fora do catálogo e combinações que exigem confirmação.]`;

export type NivelRigorIA = "muito_liberal" | "equilibrado" | "rigoroso";

const opcoes = (...valores: unknown[]) => (valor: unknown) => valores.includes(valor);
const texto = (valor: unknown): valor is string =>
  typeof valor === "string" && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(valor);
const imprimivel = (v: unknown) => texto(v) && textoSeguro(v);
const flag = opcoes(true, false, 0, 1);

export function validarChaveGemini(v: unknown): v is string {
  return texto(v) && /^\S+$/.test(v);
}

export const modeloPadraoGemini = "gemini-3.5-flash-lite";

export function normalizarModeloGemini(v: unknown): string | undefined {
  if (!texto(v)) return;
  const modelo = v.trim().replace(/^models\//, "");
  if (modelo === "gemini-flash-latest" || modelo === "gemini-flash-lite-latest" ||
      /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?(?:-(?:preview|latest|\d+))*$/.test(modelo)) return modelo;
}

export function resolverPastaDados(raizApp?: string): string {
  const env = process.env.BALCAO_DATA_DIR?.trim();
  if (env) return resolve(env);
  const raiz = resolve(raizApp ?? fileURLToPath(new URL("../", import.meta.url)));
  const pai = dirname(raiz);
  if (basename(raiz).toLowerCase() === "app" &&
      (existsSync(join(pai, "runtime")) || existsSync(join(pai, "data")))) {
    return join(pai, "data");
  }
  return join(raiz, "data");
}

const validadores: Record<string, (valor: unknown) => boolean> = {
  limpeza_pedidos_dias: v => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 3650,
  nome_loja: imprimivel,
  gemini_chave: v => v === null || v === "" || validarChaveGemini(v),
  gemini_modelo: v => v === "" || normalizarModeloGemini(v) !== undefined,
  cardapio_regras: imprimivel,
  ia_nivel_rigor: opcoes("muito_liberal", "equilibrado", "rigoroso"),
  incluir_catalogo: flag,
  debounce_s: opcoes(12, 13, 14, 15),
  contexto_limite: opcoes(10, 11, 12),
  timeout_h: opcoes(2, 3, 4),
  modo_impressao: opcoes("automatico", "aprovacao"),
  largura_mm: opcoes(58, 80),
  transporte: opcoes("usb", "tcp", "simulador"),
  destino: texto,
  codificacao: opcoes("CP860", "CP850", "ASCII"),
  corte: flag,
  remover_acentos: flag,
  linhas_extras: v => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 12,
  cabecalho: imprimivel,
  rodape: imprimivel,
  som_alerta: flag,
  onboarding_concluido: flag
};

export function destinoLocal(transporte: unknown, destino: unknown): boolean {
  if (typeof destino !== "string") return false;
  if (transporte === "simulador") return destino === "";
  if (transporte === "usb") return /^\\\\localhost\\[^\\/:*?"<>|\r\n]+$/i.test(destino)
    && destino.slice(12).trim().length > 0;
  return transporte === "tcp" && isIPv4(destino) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(destino);
}

export function lerConfiguracao(db: Database.Database): Record<string, unknown> {
  const campos = Object.keys(validadores).filter(campo => campo !== "gemini_chave");
  const linha = db.prepare<[], Record<string, unknown>>(
    "SELECT " + campos.join(", ") + ", leitura_pausada, " +
    "length(coalesce(gemini_chave, '')) > 0 AS chave_configurada FROM configuracao WHERE id = 1"
  ).get();
  if (!linha) throw new Error("Configuração ausente.");
  return {
    ...linha,
    molde_regras_padrao: MOLDE_REGRAS_PADRAO,
    cardapio_regras: String(linha.cardapio_regras ?? "").trim() ? linha.cardapio_regras : MOLDE_REGRAS_PADRAO,
    chave_configurada: Boolean(linha.chave_configurada),
    onboarding_concluido: Boolean(linha.onboarding_concluido)
  };
}

export function atualizarConfiguracao(db: Database.Database, dados: unknown): boolean {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) return false;
  const entradas: [string, unknown][] = Object.entries(dados);
  if (!entradas.length) return false;
  for (const [campo, valor] of entradas) {
    if (!Object.hasOwn(validadores, campo) || !validadores[campo]?.(valor)) return false;
  }

  const persistir = entradas.filter(([campo, valor]) => !(campo === "gemini_chave" && valor === ""));
  const atual = { ...lerConfiguracao(db), ...Object.fromEntries(persistir) };
  if (!destinoLocal(atual.transporte, atual.destino)) return false;
  if (!persistir.length) return true;
  const colunas = persistir.map(([campo]) => campo + " = ?").join(", ");
  const valores = persistir.map(([, v]) => typeof v === "boolean" ? Number(v) : v);
  db.prepare("UPDATE configuracao SET " + colunas + " WHERE id = 1").run(...valores);
  return true;
}
