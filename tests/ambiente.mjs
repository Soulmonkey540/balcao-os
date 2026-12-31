import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { iniciar } from "../dist/main.js";

export const confirmar = "pedido_confirmado", trocar = "alteracao_pos_pedido", cancelar = "cancelamento_pos_pedido";
function resposta(acao, itens) {
  const nome = acao === confirmar ? "Cola" : "Guaraná";
  const aviso = acao === trocar ? "Trocar cola por guaraná" : acao === cancelar ? "Cancelamento integral" : "";
  const valor = { acao, confianca: "alta", resumo_curto: aviso || nome,
    pedido: { nome_cliente: "", endereco: "", pagamento: "Pix", horario: "", observacoes: "",
      itens: itens ?? (acao === cancelar ? [] : [{ nome, quantidade: 1, observacao: "" }]) },
    alteracao: { houve_troca: acao === trocar, aviso_operador: aviso, diferencas: aviso ? [aviso] : [] } };
  return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(valor) }] } }] });
}

export async function ambiente(t, modo_impressao = "aprovacao", remoteJid = "101@s.whatsapp.net",
                              { itens, ...integracoes } = {}) {
  const pasta = mkdtempSync(join(tmpdir(), "Balcão integração "));
  let app, origin, canal, acao, numero = 0;
  async function api(rota, dados, status = 200, method = dados ? "POST" : "GET") {
    const res = await fetch(origin + "/api/" + rota, {
      method, headers: dados === undefined ? { origin } : { origin, "Content-Type": "application/json" }, body: JSON.stringify(dados)
    });
    const valor = await res.json();
    assert.equal(res.status, status, rota + " " + JSON.stringify(valor));
    return valor;
  }
  async function fechar() {
    app.eventos.encerrar();
    await new Promise(resolve => app.servidor.close(resolve));
  }
  async function abrir() {
    app = await iniciar(pasta, 0, async (_, avisos) => {
      canal = avisos;
      return async () => {};
    }, { enviar: async () => resposta(acao, itens), ...integracoes });
    origin = "http://127.0.0.1:" + app.servidor.address().port;
    await api("whatsapp/conectar", {}, 202);
  }
  await abrir();
  t.after(async () => {
    t.mock.timers.reset();
    await fechar();
    rmSync(pasta, { recursive: true, force: true });
  });
  await api("configuracao", { gemini_chave: "ficticia", gemini_modelo: "gemini-2.5-flash", modo_impressao }, 200, "PATCH");
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  async function receber(tipo, texto, id = String(++numero)) {
    acao = tipo;
    canal.mensagens({ type: "notify", messages: [{
      key: { id, remoteJid, fromMe: false }, pushName: "Maria",
      messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: texto }
    }] });
    t.mock.timers.tick(15000);
    await setImmediate();
  }
  return { pasta, api, receber, get origin() { return origin; }, get canal() { return canal; },
    get db() { return app.db; }, get eventos() { return app.eventos; },
    async reiniciar() { await fechar(); await abrir(); } };
}
