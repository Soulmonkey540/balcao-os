import { reconciliar } from "../pedidos/pedidos.js";
import type Database from "better-sqlite3";
import { transportar, type Trabalho } from "./transportes.js";

const incerto = "Confira a saída na impressora. O sistema não repetirá o envio.";
const falhou = "Falha antes da impressão. Confira a conexão e a configuração da impressora.";

export class Fila {
  private ativa = false;
  constructor(private db: Database.Database,
              private publicar: (id: number, estado: string) => void,
              private enviar = transportar) {}

  async iniciar(): Promise<void> {
    this.db.prepare(`UPDATE tickets SET estado = 'incerto', erro = ?, atualizado_em = ?
      WHERE estado = 'enviando'`).run(incerto, Date.now());
    return this.processar();
  }

  async processar(): Promise<void> {
    if (this.ativa) return;
    this.ativa = true;
    try {
      const reservar = this.db.prepare<[number], Trabalho>(`UPDATE tickets SET estado = 'enviando',
        atualizado_em = ? WHERE estado = 'fila' AND id = (SELECT id FROM tickets WHERE estado = 'fila'
        ORDER BY (tipo = 'alteracao') DESC, id LIMIT 1) RETURNING id, transporte, destino, escpos`);
      while (this.db.open) {
        const trabalho = reservar.get(Date.now());
        if (!trabalho) break;
        this.publicar(trabalho.id, "enviando");
        let estado: Awaited<ReturnType<typeof transportar>>;
        try {
          estado = await this.enviar(trabalho);
        } catch {
          estado = "incerto";
        }
        if (!this.db.open) return;
        const erro = estado === "incerto" ? incerto : estado === "falhou" ? falhou : null;
        const resultado = this.db.transaction(() => {
          const atual = this.db.prepare<[string, string | null, number, number], { pedido_id: number | null }>(
            `UPDATE tickets SET estado = ?, erro = ?, atualizado_em = ?
            WHERE id = ? AND estado = 'enviando' RETURNING pedido_id`).get(estado, erro, Date.now(), trabalho.id);
          if (atual?.pedido_id) reconciliar(this.db, atual.pedido_id);
          return atual;
        }).immediate();
        if (resultado) this.publicar(trabalho.id, estado);
      }
    } finally {
      this.ativa = false;
    }
  }
}
