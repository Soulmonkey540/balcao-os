import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { pino } from "pino";
import type { Abrir } from "./conexao.js";

export const abrirBaileys: Abrir = async (pasta, avisos) => {
  const { default: criar, useMultiFileAuthState, DisconnectReason } = await import("@whiskeysockets/baileys");
  const { state, saveCreds } = await useMultiFileAuthState(pasta);
  const socket = criar({
    auth: state, logger: pino({ level: "silent" }), markOnlineOnConnect: false,
    syncFullHistory: false, shouldSyncHistoryMessage: () => false, qrTimeout: 30000,
    shouldIgnoreJid: jid => /@(g\.us|broadcast|newsletter)$/.test(jid)
  });
  let gravacao = Promise.resolve();
  socket.ev.on("creds.update", () => {
    gravacao = gravacao.then(saveCreds).catch(avisos.falha);
  });
  socket.ev.on("messages.upsert", avisos.mensagens);
  socket.ev.on("connection.update", ({ connection, qr, isNewLogin, lastDisconnect }) => {
    if (qr) avisos.qr(qr);
    if (isNewLogin) avisos.qr();
    if (connection === "open") avisos.aberta();
    if (connection === "close") {
      const erro = lastDisconnect?.error;
      const codigo = erro && "output" in erro ? erro.output.statusCode : undefined;
      avisos.fechada(codigo === DisconnectReason.loggedOut || codigo === DisconnectReason.badSession);
    }
  });
  return async logout => {
    await socket.end(undefined);
    await gravacao;
    if (logout) {
      // Preserva as chaves antigas sem reutilizá-las no próximo pareamento.
      await rename(pasta, join(pasta, "..", "auth_encerrada_" + Date.now()));
      await mkdir(pasta, { recursive: true });
    }
  };
};

