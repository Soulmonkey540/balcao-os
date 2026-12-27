import QRCode from "qrcode";
import type { Eventos } from "../http/eventos.js";
import type { Sessoes } from "./sessoes.js";

import { rotacionarAuth } from "./baileys.js";

interface Avisos {
  qr(codigo?: string): void;
  aberta(info?: { numero: string | null; conta: string | null }): void;
  mapeamento?(lid: string, pn: string): void;
  resolverLid?(resolver: NonNullable<Sessoes["resolverLid"]>): void;
  fechada(logout: boolean): void;
  mensagens(evento: unknown): void;
  falha(): void;
}
export type Abrir = (pasta: string, avisos: Avisos) => Promise<(logout: boolean) => Promise<void>>;

export class Conexao {
  private geracao = 0;
  private atual?: ReturnType<Abrir>;
  private espera?: NodeJS.Timeout;
  private validade?: NodeJS.Timeout;
  private tentativa = 0;
  private codigo?: string;
  private numero: string | null = null;
  private conta: string | null = null;
  private encerrando?: Promise<void>;
  private estado = "desconectado";
  private mensagem = "Conecte pelo QR Code.";

  constructor(private pasta: string, private abrir: Abrir, readonly sessoes: Sessoes,
              private eventos: Eventos) {}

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
      aberta: info => {
        if (id !== this.geracao) return;
        this.numero = info?.numero ?? null;
        this.conta = info?.conta ?? null;
        this.tentativa = 0;
        this.trocarQR();
        this.informar("conectado", "Conectado");
      },
      mensagens: evento => {
        if (id !== this.geracao) return;
        try { this.sessoes.receber(evento); } catch { this.falha(); }
      },
      falha: () => { if (id === this.geracao) this.falha(); },
      fechada: logout => { if (id === this.geracao) void this.desligar(true, logout); }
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

  private async desligar(repetir: boolean, logout: boolean): Promise<void> {
    const id = ++this.geracao;
    this.numero = this.conta = null;
    this.sessoes.resolverLid = undefined;
    this.trocarQR();
    clearTimeout(this.validade);
    clearTimeout(this.espera);
    this.espera = undefined;
    try {
      const fechar = await this.atual;
      if (fechar) await fechar(logout);
      else if (logout) await rotacionarAuth(this.pasta);
    } catch {
      if (!repetir && logout) throw new Error("Falha ao encerrar a sessão.");
      if (id === this.geracao && repetir) this.falha();
      return;
    } finally {
      this.atual = undefined;
    }
    if (!repetir || id !== this.geracao) return;
    if (logout) {
      this.tentativa = 0;
      this.informar("desconectado", "Sessão encerrada. Conecte novamente pelo QR Code.");
      return;
    }
    const segundos = Math.min(60, 2 ** this.tentativa++);
    this.informar("reconectando", "Nova tentativa em " + segundos + " s.");
    this.espera = setTimeout(() => {
      this.espera = undefined;
      this.conectar();
    }, segundos * 1000);
  }

  async desconectar(): Promise<void> {
    if (this.encerrando) return this.encerrando;
    if (!this.codigo) this.eventos.qr(false);
    this.encerrando = this.desligar(false, true).then(() => {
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

