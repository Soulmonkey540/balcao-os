import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { pino } from "pino";
import type { Abrir } from "./conexao.js";
import { descartar, motivoColetivo } from "./entrada.js";

type Baileys = Pick<typeof import("@whiskeysockets/baileys"), "default" | "useMultiFileAuthState" | "DisconnectReason">;

export const abrirBaileys: Abrir = async (pasta, avisos) =>
  abrirSocket(pasta, avisos, await import("@whiskeysockets/baileys"));

export async function abrirSocket(pasta: string, avisos: Parameters<Abrir>[1],
    { default: criar, useMultiFileAuthState, DisconnectReason }: Baileys) {
  const { state, saveCreds } = await useMultiFileAuthState(pasta);
  const socket = criar({
    auth: state, logger: pino({ level: "silent" }), markOnlineOnConnect: false,
    syncFullHistory: false, shouldSyncHistoryMessage: () => false, qrTimeout: 30000,
    shouldIgnoreJid: jid => {
      const motivo = motivoColetivo(jid);
      if (motivo) descartar(motivo);
      return Boolean(motivo);
    }
  });
  let gravacao = Promise.resolve();
  socket.ev.on("creds.update", () => {
    gravacao = gravacao.then(saveCreds).catch(avisos.falha);
  });
  socket.ev.on("messages.upsert", avisos.mensagens);
  socket.ev.on("connection.update", ({ connection, qr, isNewLogin, lastDisconnect }) => {
    if (qr) avisos.qr(qr);
    if (isNewLogin) avisos.qr();
    if (connection === "open") {
      console.log("[WA] conectado, escutando messages.upsert");
      avisos.aberta();
    }
    if (connection === "close") {
      const erro = lastDisconnect?.error;
      const codigo = erro && "output" in erro ? erro.output.statusCode : undefined;
      if (codigo === DisconnectReason.restartRequired) console.log("[WA] reiniciando após pareamento (515)");
      avisos.fechada(codigo === DisconnectReason.loggedOut || codigo === DisconnectReason.badSession);
    }
  });
  return async (logout: boolean) => {
    await socket.end(undefined);
    await gravacao;
    if (logout) {
      // Preserva as chaves antigas sem reutilizá-las no próximo pareamento.
      await rename(pasta, join(pasta, "..", "auth_encerrada_" + Date.now()));
      await mkdir(pasta, { recursive: true });
    }
  };
}

