import type Database from "better-sqlite3";
import { descartar, entradas, MAX_ATRASO_MENSAGEM_S, type AnexoRecebido, type Audio, type Entrada, type TipoAnexo } from "./entrada.js";

import { extrairTelefoneJid } from "./telefone.js";

interface Sessao {
  id: number;
  ultima_atividade_em: number;
  ultimo_id_processado: number;
}
interface Mensagem {
  id: number;
  enviada_em: number;
  remetente: Entrada["remetente"];
  tipo: Entrada["tipo"];
  conteudo: string;
}
export interface Lote {
  sessao: number;
  ultimoId: number;
  cursor: number;
  mensagens: (Mensagem & { nova: boolean })[];
}

export class Sessoes {
  private corte = Math.floor(Date.now() / 1000);
  private entregues = new Map<number, number>();
  private tempos = new Map<number, { expirar: NodeJS.Timeout; silencio?: NodeJS.Timeout }>();
  private pausa: boolean;
  private audios = new Map<number, Map<number, Audio>>();
  private aliases = new Map<string, string>();
  private anexosPendentes = new Map<string, { tipo: TipoAnexo; recebidoEm: number; messageId: string }>();
  private anexosVistos = new Set<string>();

  private lidParaTelefone = new Map<string, string>();
  resolverLid?: (lid: string) => Promise<string | undefined>;

  registrarMapeamento(lid: string, pn: string): void {
    const telefone = extrairTelefoneJid(pn);
    if (!telefone || !/^\d+(?::\d+)?@lid$/.test(lid)) return;
    lid = lid.replace(/:\d+@/, "@");
    pn = pn.split(/[:@]/)[0] + "@s.whatsapp.net";
    if (this.lidParaTelefone.has(lid)) return;
    this.lidParaTelefone.set(lid, telefone);
    this.vincular(lid, pn);
    this.db.transaction(() => {
      const abertas = this.db.prepare<[string, string, string, string], { id: number }>(`
        UPDATE sessoes SET cliente_telefone=? WHERE encerrada_em IS NULL
        AND conversa IN (?,?) AND cliente_telefone IN ('',?) RETURNING id`).all(telefone, lid, pn, telefone);
      for (const { id } of abertas) {
        this.db.prepare("UPDATE pedidos SET cliente_telefone=? WHERE sessao_id=? AND cliente_telefone=''")
          .run(telefone, id);
      }
    }).immediate();
  }

  constructor(private db: Database.Database, private entregar: (lote: Lote) => void,
              private falha: () => void,
              private invalidar?: (id: number) => void,
              private aoAnexo?: (efeito: { pedido_id: number; estado: string }) => void) {
    this.pausa = Boolean(db.prepare("SELECT leitura_pausada FROM configuracao").pluck().get());
    this.reagendar();
  }

  get pausada() { return this.pausa; }

  aoConectar(agoraMs = Date.now()): void {
    this.corte = Math.max(this.corte, Math.floor(agoraMs / 1000) - MAX_ATRASO_MENSAGEM_S);
  }

  pausar(valor: boolean): void {
    if (valor === this.pausa) return;
    this.db.prepare("UPDATE configuracao SET leitura_pausada = ? WHERE id = 1").run(Number(valor));
    this.pausa = valor;
    // Descartar o segundo parcial da retomada para não importar mensagens da pausa.
    if (!valor) this.corte = Math.floor(Date.now() / 1000) + 1;
    this.reagendar(Boolean(this.invalidar));
  }

  private configurar() {
    return this.db.prepare<[], { debounce: number; limite: number; timeout: number }>(
      "SELECT debounce_s * 1000 debounce, contexto_limite limite, timeout_h * 3600000 timeout FROM configuracao"
    ).get()!;
  }

  private expirar(agora: number, timeout: number) {
    return this.db.prepare<[number, number], { id: number }>(`
      UPDATE sessoes SET encerrada_em = ? WHERE encerrada_em IS NULL
      AND ultima_atividade_em <= ? RETURNING id`).all(agora, agora - timeout);
  }

  private conversa = (principal: string, telefone?: string, lid?: string): string => {
    if (!telefone || !lid) return this.aliases.get(principal) ?? principal;
    if (extrairTelefoneJid(telefone)) {
      this.registrarMapeamento(lid, telefone);
      return this.aliases.get(lid) ?? principal;
    }
    return this.vincular(lid, telefone);
  };

  private vincular(lid: string, telefone: string): string {
    // Se o primeiro trecho veio só com LID, mantenha a sessão e seu debounce.
    const aberta = this.db.prepare(`SELECT conversa FROM sessoes WHERE encerrada_em IS NULL
      AND conversa IN (?, ?) ORDER BY conversa = ? DESC LIMIT 1`).pluck().get(lid, telefone, telefone);
    const destino = aberta === lid ? lid : telefone;
    const origem = destino === lid ? telefone : lid;
    const pendente = this.anexosPendentes.get(origem);
    if (pendente) {
      if ((this.anexosPendentes.get(destino)?.recebidoEm ?? 0) <= pendente.recebidoEm) {
        this.anexosPendentes.set(destino, pendente);
      }
      this.anexosPendentes.delete(origem);
      this.lembrarAnexo(destino + "|" + pendente.messageId);
    }
    this.aliases.set(lid, destino);
    this.aliases.set(telefone, destino);
    return destino;
  }

  private lembrarAnexo(chave: string): void {
    this.anexosVistos.add(chave);
    if (this.anexosVistos.size > 500) this.anexosVistos.delete(this.anexosVistos.values().next().value!);
  }

  private marcarAnexoSessao(sessaoId: number, tipo: TipoAnexo, agora: number) {
    const ultimo = this.db.prepare<[number], { pedido_id: number; estado: string }>(`
      SELECT id AS pedido_id, estado FROM pedidos WHERE sessao_id=?
      ORDER BY id DESC LIMIT 1`).get(sessaoId);
    const pedido = ultimo?.estado === "cancelado" ? undefined : ultimo;
    this.db.prepare("UPDATE sessoes SET anexo_recebido=1, anexo_tipo=?, anexo_em=?, anexo_pendente=? WHERE id=?")
      .run(tipo, agora, Number(!pedido), sessaoId);
    if (pedido) this.db.prepare("UPDATE pedidos SET anexo_recebido=1, anexo_tipo=?, atualizado_em=? WHERE id=?")
      .run(tipo, agora, pedido.pedido_id);
    return pedido;
  }

  private receberAnexo = ({ conversa, telefone, messageId, tipo }: AnexoRecebido): void => {
    const chave = conversa + "|" + messageId;
    if (this.anexosVistos.has(chave)) return;
    telefone ||= this.lidParaTelefone.get(conversa) || extrairTelefoneJid(conversa);
    const agora = Date.now();
    const { timeout } = this.configurar();
    const resultado = this.db.transaction(() => {
      const vencidas = this.expirar(agora, timeout);
      const sessao = this.db.prepare<[string, string, string], { id: number }>(`
        SELECT id FROM sessoes WHERE encerrada_em IS NULL AND conversa=?
        UNION ALL
        SELECT id FROM sessoes WHERE encerrada_em IS NULL AND ? <> '' AND cliente_telefone=?
        ORDER BY id DESC LIMIT 1`).get(conversa, telefone, telefone);
      const efeito = sessao && this.marcarAnexoSessao(sessao.id, tipo, agora);
      return { vencidas, sessao, efeito };
    }).immediate();
    this.lembrarAnexo(chave);
    this.esquecer(resultado.vencidas);
    if (!resultado.sessao) {
      this.anexosPendentes.delete(conversa);
      this.anexosPendentes.set(conversa, { tipo, recebidoEm: agora, messageId });
      if (this.anexosPendentes.size > 500) this.anexosPendentes.delete(this.anexosPendentes.keys().next().value!);
    }
    if (resultado.efeito) this.aoAnexo?.(resultado.efeito);
  };

  receber(evento: unknown): void {
    for (const entrada of entradas(evento, this.corte, this.pausa, this.conversa, undefined, this.receberAnexo)) {
      const lid = entrada.conversa.endsWith("@lid") ? entrada.conversa : "";
      const telefone = entrada.telefone || this.lidParaTelefone.get(lid) || extrairTelefoneJid(entrada.conversa);
      const agora = Date.now();
      const { timeout } = this.configurar();
      const pendente = this.anexosPendentes.get(entrada.conversa);
      const chaveAnexo = entrada.conversa + "|" + entrada.messageId;
      const novoAnexo = !this.anexosVistos.has(chaveAnexo) && entrada.anexoTipo;
      const resultado = this.db.transaction(() => {
        if (this.db.prepare("SELECT 1 FROM mensagens WHERE chave_externa = ?").get(entrada.chave)) return;
        if (this.db.prepare(`SELECT 1 FROM mensagens m JOIN sessoes s ON s.id=m.sessao_id
          WHERE m.message_id <> '' AND m.message_id=? AND m.remetente=?
          AND (s.conversa=? OR (? <> '' AND s.cliente_telefone=?)) LIMIT 1`)
          .get(entrada.messageId, entrada.remetente, entrada.conversa, telefone, telefone)) return;
        const vencidas = this.expirar(agora, timeout);
        const sessao = this.db.prepare<[string, number, number, string, string], Sessao>(`
          INSERT INTO sessoes(conversa, iniciada_em, ultima_atividade_em, cliente_telefone, cliente_nome) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(conversa) WHERE encerrada_em IS NULL DO UPDATE SET
          cliente_telefone = coalesce(nullif(cliente_telefone,''), excluded.cliente_telefone),
          cliente_nome = coalesce(nullif(excluded.cliente_nome,''), cliente_nome),
          ultima_atividade_em = max(ultima_atividade_em, excluded.ultima_atividade_em)
          RETURNING id, ultima_atividade_em, ultimo_id_processado`).get(entrada.conversa, agora, agora, telefone, entrada.nomeContato)!;
        const gravada = this.db.prepare(`INSERT INTO mensagens
          (sessao_id, chave_externa, message_id, remetente, tipo, conteudo, enviada_em, recebida_em)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(sessao.id, entrada.chave, entrada.messageId, entrada.remetente,
            entrada.tipo, entrada.conteudo, entrada.enviada, agora);
        let efeito;
        if (pendente && agora - pendente.recebidoEm <= timeout) {
          efeito = this.marcarAnexoSessao(sessao.id, pendente.tipo, pendente.recebidoEm);
        }
        if (novoAnexo) efeito = this.marcarAnexoSessao(sessao.id, novoAnexo, agora);
        return { vencidas, sessao, mensagem: Number(gravada.lastInsertRowid), efeito };
      }).immediate();
      if (!resultado) { descartar("duplicada"); continue; }
      this.anexosPendentes.delete(entrada.conversa);
      if (novoAnexo) this.lembrarAnexo(chaveAnexo);
      if (lid && !telefone && this.resolverLid) {
        const resolver = this.resolverLid;
        void resolver(lid).then(pn => {
          if (pn && resolver === this.resolverLid) this.registrarMapeamento(lid, pn);
        }).catch(() => {});
      }
      this.esquecer(resultado.vencidas);
      const id = resultado.sessao.id;
      this.invalidar?.(id);
      if (entrada.audio) {
        const mapa = this.audios.get(id) ?? new Map<number, Audio>();
        mapa.set(resultado.mensagem, entrada.audio);
        if (mapa.size > 12) mapa.delete(mapa.keys().next().value!);
        this.audios.set(id, mapa);
      }
      this.agendar(resultado.sessao);
      if (resultado.efeito) this.aoAnexo?.(resultado.efeito);
      console.log("[WA] mensagem enfileirada para sessão " + id);
    }
  }

  midias(id: number): ReadonlyMap<number, Audio> {
    return this.audios.get(id) ?? new Map();
  }

  reagendar(reanalisar = false): void {
    for (const id of this.tempos.keys()) {
      this.cancelar(id);
      if (reanalisar) {
        this.invalidar?.(id);
        this.entregues.delete(id);
      }
    }
    this.esquecer(this.expirar(Date.now(), this.configurar().timeout));
    const abertas = this.db.prepare<[], Sessao>(
      "SELECT id, ultima_atividade_em, ultimo_id_processado FROM sessoes WHERE encerrada_em IS NULL"
    ).all();
    for (const sessao of abertas) this.agendar(sessao);
  }

  private depois(prazo: number, executar: () => void) {
    const timer = setTimeout(() => {
      try { executar(); } catch { this.falha(); }
    }, Math.max(0, prazo - Date.now()));
    timer.unref?.();
    return timer;
  }

  private agendar(sessao: Sessao): void {
    const { id, ultima_atividade_em: atividade } = sessao;
    this.cancelar(id);
    const { debounce, timeout } = this.configurar();
    const expirar = this.depois(atividade + timeout, () => {
      this.esquecer(this.expirar(Date.now(), this.configurar().timeout));
      if (this.tempos.has(id)) this.agendar(sessao);
    });
    const silencio = this.pausa ? undefined : this.depois(atividade + debounce, () => this.ler(id));
    this.tempos.set(id, { expirar, silencio });
  }

  private ler(id: number): void {
    if (this.pausa) return;
    const { limite, timeout, debounce } = this.configurar();
    const agora = Date.now();
    this.esquecer(this.expirar(agora, timeout));
    const sessao = this.db.prepare<[number], Sessao>(
      "SELECT id, ultima_atividade_em, ultimo_id_processado FROM sessoes WHERE id = ? AND encerrada_em IS NULL"
    ).get(id);
    if (!sessao) return;
    if (agora < sessao.ultima_atividade_em + debounce) return this.agendar(sessao);
    const janela = this.db.prepare<[number, number], Mensagem>(`
      SELECT id, remetente, tipo, conteudo, enviada_em FROM mensagens
      WHERE sessao_id = ? ORDER BY id DESC LIMIT ?`).all(id, limite);
    const ultimoId = janela[0]?.id;
    if (!ultimoId || ultimoId <= sessao.ultimo_id_processado || this.entregues.get(id) === ultimoId) return;
    const mensagens = janela.sort((a, b) => a.enviada_em - b.enviada_em || a.id - b.id)
      .map(m => ({ ...m, nova: m.id > sessao.ultimo_id_processado }));
    console.log("[WA] debounce concluído para Gemini, sessão " + id);
    this.entregar({ sessao: id, ultimoId, cursor: sessao.ultimo_id_processado, mensagens });
    this.entregues.set(id, ultimoId);
  }

  private esquecer(vencidas: { id: number }[]): void {
    for (const { id } of vencidas) {
      this.cancelar(id);
      this.invalidar?.(id);
      this.audios.delete(id);
      this.entregues.delete(id);
    }
  }

  private cancelar(id: number): void {
    const tempos = this.tempos.get(id);
    clearTimeout(tempos?.expirar);
    clearTimeout(tempos?.silencio);
    this.tempos.delete(id);
  }

  encerrar(): void {
    for (const id of this.tempos.keys()) {
      this.cancelar(id);
      this.invalidar?.(id);
    }
    this.audios.clear();
    this.entregues.clear();
    this.anexosPendentes.clear();
    this.anexosVistos.clear();
    this.aliases.clear();
    this.lidParaTelefone.clear();
    this.resolverLid = undefined;
  }
}

