import type { Response } from "express";

export class Eventos {
  private readonly clientes = new Set<Response>();

  status(estado: string, mensagem: string, componente: "whatsapp" | "gemini" = "whatsapp"): void {
    this.emitir("status", { componente, estado, mensagem });
  }

  qr(disponivel: boolean): void {
    this.emitir("whatsapp.qr", { disponivel });
  }

  configuracao(): void {
    this.emitir("configuracao.atualizada", {});
  }

  conectar(res: Response): void {
    res.set("Content-Type", "text/event-stream; charset=utf-8");
    res.write(": conectado\n\n");
    this.clientes.add(res);
    const pulso = setInterval(() => res.write(": ativo\n\n"), 25000);
    pulso.unref?.();
    res.once("close", () => {
      clearInterval(pulso);
      this.clientes.delete(res);
    });
  }

  catalogoAtualizado(criados: number, atualizados: number): void {
    this.emitir("produto.atualizado", { lote: true, criados, atualizados });
  }

  publicar(produto_id: number, estoque?: number): void {
    const evento = estoque === undefined ? "produto.atualizado" : "estoque.atualizado";
    this.emitir(evento, { produto_id, estoque });
  }

  ticketAtualizado(ticket_id: number, estado: string): void {
    this.emitir("ticket.atualizado", { ticket_id, estado });
  }

  pedido({ pedido_id, estado, alerta_id }: { pedido_id: number; estado: string; alerta_id?: number }): void {
    this.emitir("pedido.atualizado", { pedido_id, estado });
    if (alerta_id) this.emitir("alerta.aberto", { alerta_id, pedido_id });
  }

  pedidosLimpos(removidos: number): void {
    this.emitir("pedidos.limpos", { removidos });
  }

  visto(alerta_id: number): void {
    this.emitir("alerta.visto", { alerta_id });
  }

  vendaCriada(venda_id: number): void {
    this.emitir("venda.criada", { venda_id });
  }

  private emitir(evento: string, campos: object): void {
    const dados = JSON.stringify(campos);
    for (const cliente of this.clientes) cliente.write(`event: ${evento}\ndata: ${dados}\n\n`);
  }

  encerrar(): void {
    for (const cliente of this.clientes) cliente.end();
  }
}
