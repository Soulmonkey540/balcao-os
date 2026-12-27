import { validarChaveGemini } from "../config.js";
import { decidir } from "../pedidos/pedidos.js";
import type Database from "better-sqlite3";
import type { Eventos } from "../http/eventos.js";
import type { Audio } from "../whatsapp/entrada.js";
import type { Lote } from "../whatsapp/sessoes.js";
import type { RetornoGemini } from "./contrato.js";
import { consultar, ErroGemini, testarConexao, type Opcoes } from "./gemini.js";
import { baixarAudio, preparar, ultimoPedido } from "./prompt.js";
import { seguro, validar } from "./validar.js";

export { ErroGemini };

export interface Integracoes extends Opcoes { baixar?: typeof baixarAudio }
export interface Resultado { sessao: number; ultimoId: number; interpretacao: RetornoGemini }

export class Interpretacao {
  private ativas = new Map<number, AbortController>();
  private revisoes = new Map<number, string>();
  private espera = new Map<number, number>();

  constructor(private db: Database.Database, private eventos: Eventos,
              private entregar: (resultado: Resultado) => void, private opcoes: Integracoes = {}) {}

  private configurar() {
    return this.db.prepare<[], { chave: string | null; modelo: string }>(
      "SELECT gemini_chave chave, gemini_modelo modelo FROM configuracao"
    ).get()!;
  }

  status() {
    const { chave, modelo } = this.configurar();
    if (!chave || !modelo) return { estado: "inativo", mensagem: "Configure a chave e o modelo do Gemini." };
    const aviso = this.revisoes.values().next().value;
    if (aviso) return { estado: "revisao", mensagem: aviso };
    const ms = this.espera.values().next().value;
    if (ms) return { estado: "espera", mensagem: "Gemini indisponível. Nova tentativa em " + Math.ceil(ms / 1000) + " s." };
    if (this.ativas.size) return { estado: "analisando", mensagem: "Analisando conversa…" };
    return { estado: "pronto", mensagem: "Pronto para analisar" };
  }

  private publicar(): void {
    const { estado, mensagem } = this.status();
    this.eventos.status(estado, mensagem, "gemini");
  }

  invalidar(id: number): void {
    this.ativas.get(id)?.abort();
    this.espera.delete(id);
    const mudou = this.ativas.delete(id);
    if (this.revisoes.delete(id) || mudou) this.publicar();
  }

  async testarChave(chaveInformada?: string, modeloInformado?: string): Promise<{ ok: true; modelo: string; latencia_ms: number }> {
    const salva = chaveInformada === undefined || modeloInformado === undefined ? this.configurar() : undefined;
    const chave = (chaveInformada ?? salva?.chave ?? "").trim();
    if (!validarChaveGemini(chave)) {
      throw new ErroGemini(400, "Informe ou configure uma chave válida do Gemini.");
    }
    const inicio = Date.now();
    const modelo = await testarConexao(chave, modeloInformado ?? salva?.modelo ?? "", AbortSignal.timeout(20000), this.opcoes);
    return { ok: true, modelo, latencia_ms: Math.max(0, Date.now() - inicio) };
  }

  async analisar(lote: Lote, audios: ReadonlyMap<number, Audio>): Promise<void> {
    const { sessao, ultimoId, cursor } = lote;
    const controle = new AbortController();
    const { signal } = controle;
    const log = (mensagem: string) => console.log("[IA] sessão " + sessao + " " + mensagem);
    let segredo = "";
    let etapa = "preparação";
    try {
      const { chave, modelo } = this.configurar();
      if (!chave) return log("sem_chave_gemini");
      segredo = chave;
      if (!modelo) return log("sem_modelo_gemini");
      if (this.ativas.has(sessao)) return log("analise_em_curso");
      this.ativas.set(sessao, controle);
      this.publicar();
      const ultimo = ultimoPedido(this.db, sessao);
      const body = await preparar(this.db, lote, ultimo, audios,
        AbortSignal.any([signal, AbortSignal.timeout(30000)]), this.opcoes.baixar);
      etapa = "consulta ao Gemini";
      log("consultando Gemini");
      const valor = await consultar(modelo, chave, body, signal, ms => {
        signal.throwIfAborted();
        log("nova tentativa em " + ms + " ms");
        this.espera.set(sessao, ms);
        this.publicar();
      }, this.opcoes);
      signal.throwIfAborted();
      etapa = "validação da resposta";
      const interpretacao = validar(valor, lote, ultimo);
      const resultado = { sessao, ultimoId, interpretacao };
      etapa = "gravação da decisão";
      const vigente = this.db.transaction(() => {
        const valida = this.db.prepare(`SELECT 1 FROM sessoes s, configuracao c
          WHERE s.id = ? AND s.encerrada_em IS NULL AND c.leitura_pausada = 0
          AND s.ultima_atividade_em + c.timeout_h * 3600000 > ?
          AND s.ultimo_id_processado = ? AND s.ultimo_id_processado < ?
          AND (SELECT max(id) FROM mensagens WHERE sessao_id = s.id) = ?`
        ).get(sessao, Date.now(), cursor, ultimoId, ultimoId);
        if (!valida) return false;
        const efeito = decidir(this.db, resultado);
        this.db.prepare("UPDATE sessoes SET ultimo_id_processado = ? WHERE id = ?").run(ultimoId, sessao);
        return { efeito };
      }).immediate();
      if (!vigente) return log("lote desatualizado");
      log(vigente.efeito ? "pedido #" + vigente.efeito.pedido_id + " salvo (" + interpretacao.acao + ")"
        : "sem pedido (" + interpretacao.acao + ")");
      etapa = "publicação da decisão";
      this.revisoes.delete(sessao);
      if (vigente.efeito) this.eventos.pedido(vigente.efeito);
      this.entregar(resultado);
    } catch (erro) {
      let motivo = erro instanceof Error ? erro.message : "Erro desconhecido";
      if (segredo) motivo = motivo.replaceAll(segredo, "[omitida]");
      for (const m of lote.mensagens) {
        if (m.conteudo) motivo = motivo.replaceAll(m.conteudo, "[omitido]");
      }
      motivo = motivo.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 320);
      if (!seguro(motivo)) motivo = "Detalhe sensível omitido.";
      log(signal.aborted ? "análise cancelada" : "falha na " + etapa +
        (erro instanceof ErroGemini ? " HTTP " + erro.status : "") + " · " + motivo);
      if (!signal.aborted) this.revisoes.set(sessao, "Falha na interpretação. Confira a conversa no WhatsApp.");
    } finally {
      if (this.ativas.get(sessao) === controle) {
        this.ativas.delete(sessao);
        this.espera.delete(sessao);
        this.publicar();
      }
    }
  }
}
