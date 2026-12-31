import QRCode from "qrcode";
import type { Eventos } from "../http/eventos.js";
import type { Sessoes } from "./sessoes.js";

import { rotacionarAuth } from "./baileys.js";

export type MotivoFechamento = boolean | { codigo?: number; pararReconexao: boolean; limparSessao: boolean };
export interface OpcoesConexao {
  watchdogMs?: number;
  aoSessaoInvalida?: (codigo?: number) => void;
  aoWatchdogReconexao?: () => void;
}
type Sonda = () => Promise<boolean>;

interface Avisos {
  qr(codigo?: string): void;
  aberta(info?: { numero: string | null; conta: string | null }): void;
  mapeamento?(lid: string, pn: string): void;
  resolverLid?(resolver: NonNullable<Sessoes["resolverLid"]>): void;
  fechada(motivo: MotivoFechamento): void;
  sonda?(verificar: Sonda): void;
  mensagens(evento: unknown): void;
  falha(): void;
}
export type Abrir = (pasta: string, avisos: Avisos) => Promise<(limparSessao: boolean, chamarLogout?: boolean) => Promise<void>>;

export class Conexao {
  private geracao = 0;
  private atual?: ReturnType<Abrir>;
  private espera?: NodeJS.Timeout;
  private validade?: NodeJS.Timeout;
  private tentativa = 0;
  private watchdog?: NodeJS.Timeout;
  private sonda?: Sonda;
  private codigo?: string;
  private numero: string | null = null;
  private conta: string | null = null;
  private encerrando?: Promise<void>;
  private estado = "desconectado";
  private mensagem = "Conecte pelo QR Code.";

  constructor(private pasta: string, private abrir: Abrir, readonly sessoes: Sessoes,
              private eventos: Eventos, private opcoes: OpcoesConexao = {}) {}

  private iniciarWatchdog(id: number): void {
    const verificar = this.sonda;
    if (!verificar || this.watchdog) return;
    let sondando = false;
    this.watchdog = setInterval(async () => {
      if (sondando || id !== this.geracao || this.estado !== "conectado") return;
      sondando = true;
      let ativa = false;
      try { ativa = await verificar(); } catch { /* Falha de transporte. */ }
      finally { sondando = false; }
      if (ativa || id !== this.geracao || this.estado !== "conectado") return;
      this.sonda = undefined;
      this.opcoes.aoWatchdogReconexao?.();
      this.informar("reconectando", "Queda silenciosa detectada. Reconectando…");
      void this.desligar(true, false);
    }, this.opcoes.watchdogMs ?? 45_000);
    this.watchdog.unref?.();
  }

  status() {
    return { estado: this.estado, mensagem: this.mensagem, qr: Boolean(this.codigo), numero: this.numero, conta: this.conta };
  }

  private informar(estado: string, mensagem: string): void {
    this.estado = estado;
    this.mensagem = mensagem;
    this.eventos.status(estado, mensagem);
  }

  private trocarQR(codigo?: string): void {
    if (!codigo && !this.codigo) return;
    clearTimeout(this.validade);
    this.codigo = codigo;
    if (codigo) this.validade = setTimeout(() => {
      this.trocarQR();
      this.informar("conectando", "Aguardando novo QR Code…");
    }, 30000);
    this.validade?.unref?.();
    this.eventos.qr(Boolean(codigo));
  }

  async imagem(): Promise<Buffer | undefined> {
    const codigo = this.codigo;
    if (!codigo) return;
    const png = await QRCode.toBuffer(codigo, { width: 320 });
    if (codigo === this.codigo) return png;
  }

  conectar(): void {
    if (this.atual || this.encerrando) return;
    clearTimeout(this.espera);
    this.espera = undefined;
    const id = ++this.geracao;
    this.informar("conectando", "Conectando…");
    this.atual = this.abrir(this.pasta, {
      qr: codigo => {
        if (id !== this.geracao) return;
        this.trocarQR(codigo);
        if (codigo) this.informar("pareamento", "Leia o QR Code no WhatsApp.");
        else this.informar("conectando", "Finalizando o pareamento…");
      },
      resolverLid: resolver => {
        if (id === this.geracao) this.sessoes.resolverLid = resolver;
      },
      mapeamento: (lid, pn) => {
        if (id !== this.geracao) return;
        try { this.sessoes.registrarMapeamento(lid, pn); } catch { this.falha(); }
      },
      sonda: verificar => {
        if (id !== this.geracao) return;
        this.sonda = verificar;
        if (this.estado === "conectado") this.iniciarWatchdog(id);
      },
      aberta: info => {
        if (id !== this.geracao) return;
        this.numero = info?.numero ?? null;
        this.conta = info?.conta ?? null;
        this.tentativa = 0;
        this.trocarQR();
        this.informar("conectado", "Conectado");
        this.sessoes.aoConectar?.();
        this.iniciarWatchdog(id);
      },
      mensagens: evento => {
        if (id !== this.geracao) return;
        try { this.sessoes.receber(evento); } catch { this.falha(); }
      },
      falha: () => { if (id === this.geracao) this.falha(); },
      fechada: motivo => {
        if (id !== this.geracao) return;
        const { codigo, pararReconexao, limparSessao } = typeof motivo === "boolean"
          ? { codigo: undefined, pararReconexao: motivo, limparSessao: motivo } : motivo;
        if (pararReconexao) {
          this.tentativa = 0;
          const mensagem = codigo === 401 ? "Sessão expirada ou desconectada (401). Conecte novamente pelo QR Code."
            : codigo === 440 ? "Sessão substituída em outra instância ou aparelho (440). Conecte novamente pelo QR Code."
            : "Sessão encerrada. Conecte novamente pelo QR Code.";
          void this.desligar(false, limparSessao).catch(() => this.falha());
          this.informar("desconectado", mensagem);
          this.opcoes.aoSessaoInvalida?.(codigo);
        } else void this.desligar(true, limparSessao);
      }
    });
    void this.atual.catch(() => {
      if (id === this.geracao) {
        this.atual = undefined;
        void this.desligar(true, false);
      }
    });
  }

  falha(): void {
    console.error("[WA] falha na leitura ou gravação local");
    this.informar("falha", "Falha na leitura ou gravação local. Confira o armazenamento.");
  }

  private async desligar(repetir: boolean, limparSessao: boolean, chamarLogout = false): Promise<void> {
    const id = ++this.geracao;
    clearInterval(this.watchdog);
    this.watchdog = undefined;
    this.sonda = undefined;
    this.numero = this.conta = null;
    this.sessoes.resolverLid = undefined;
    this.trocarQR();
    clearTimeout(this.validade);
    clearTimeout(this.espera);
    this.espera = undefined;
    try {
      const fechar = await this.atual;
      if (fechar) await fechar(limparSessao, chamarLogout);
      else if (limparSessao) await rotacionarAuth(this.pasta);
    } catch {
      if (!repetir && limparSessao) throw new Error("Falha ao encerrar a sessão.");
      if (id === this.geracao && repetir) this.falha();
      return;
    } finally {
      this.atual = undefined;
    }
    if (!repetir || id !== this.geracao) return;
    const segundos = Math.min(60, 2 ** this.tentativa++);
    this.informar("reconectando", "Nova tentativa em " + segundos + " s.");
    this.espera = setTimeout(() => {
      this.espera = undefined;
      this.conectar();
    }, segundos * 1000);
    this.espera.unref?.();
  }

  async desconectar(): Promise<void> {
    if (this.encerrando) return this.encerrando;
    if (!this.codigo) this.eventos.qr(false);
    this.encerrando = this.desligar(false, true, true).then(() => {
      this.tentativa = 0;
      this.informar("desconectado", "Desconectado. Conecte novamente pelo QR Code.");
    }).finally(() => { this.encerrando = undefined; });
    return this.encerrando;
  }

  encerrar(): void {
    this.sessoes.encerrar();
    void this.desligar(false, false);
  }
}

