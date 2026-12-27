import QRCode from "qrcode";
import type { Eventos } from "../http/eventos.js";
import type { Sessoes } from "./sessoes.js";

interface Avisos {
  qr(codigo?: string): void;
  aberta(): void;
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
  private estado = "desconectado";
  private mensagem = "Conecte pelo QR Code.";

  constructor(private pasta: string, private abrir: Abrir, readonly sessoes: Sessoes,
              private eventos: Eventos) {}

  status() {
    return { estado: this.estado, mensagem: this.mensagem, qr: Boolean(this.codigo) };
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
    if (this.atual || this.espera) return;
    const id = ++this.geracao;
    this.informar("conectando", "Conectando…");
    this.atual = this.abrir(this.pasta, {
      qr: codigo => {
        if (id !== this.geracao) return;
        this.trocarQR(codigo);
        if (codigo) this.informar("pareamento", "Leia o QR Code no WhatsApp.");
        else this.informar("conectando", "Finalizando o pareamento…");
      },
      aberta: () => {
        if (id !== this.geracao) return;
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
    this.trocarQR();
    clearTimeout(this.espera);
    try {
      const fechar = await this.atual;
      await fechar?.(logout);
    } catch {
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

  encerrar(): void {
    this.sessoes.encerrar();
    void this.desligar(false, false);
  }
}

