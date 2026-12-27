import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { pino } from "pino";
import type { Abrir } from "./conexao.js";
import { descartar, motivoColetivo } from "./entrada.js";

import { extrairTelefoneJid, limparNomeContato } from "./telefone.js";

export async function rotacionarAuth(pasta: string) {
  try {
    await rename(pasta, join(pasta, "..", "auth_encerrada_" + Date.now()));
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== "ENOENT") throw erro;
  }
  await mkdir(pasta, { recursive: true });
}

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
  function mapear(contato: { lid?: string; id?: string; pn?: string; phoneNumber?: string; jid?: string }) {
    const lid = [contato.lid, contato.id].find(v => typeof v === "string" && v.endsWith("@lid"));
    const pn = [contato.pn, contato.phoneNumber, contato.jid, contato.id].find(extrairTelefoneJid);
    if (lid && pn) avisos.mapeamento?.(lid, pn);
  }
  socket.ev.on("lid-mapping.update", mapear);
  socket.ev.on("contacts.upsert", contatos => contatos.forEach(mapear));
  socket.ev.on("contacts.update", contatos => contatos.forEach(mapear));
  avisos.resolverLid?.(async lid => {
    try { return await socket.signalRepository?.lidMapping?.getPNForLID?.(lid) ?? undefined; }
    catch { return undefined; }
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
      avisos.aberta({
        numero: extrairTelefoneJid(socket.user?.id ?? state.creds?.me?.id) || null,
        conta: limparNomeContato(socket.user?.name ?? state.creds?.me?.name) || null
      });
    }
    if (connection === "close") {
      const erro = lastDisconnect?.error;
      const codigo = erro && "output" in erro ? erro.output.statusCode : undefined;
      if (codigo === DisconnectReason.restartRequired) console.log("[WA] reiniciando após pareamento (515)");
      avisos.fechada(codigo === DisconnectReason.loggedOut || codigo === DisconnectReason.badSession);
    }
  });
  return async (logout: boolean) => {
    if (logout) {
      try { await socket.logout?.(); } catch { /* Socket já encerrado. */ }
    }
    await socket.end(undefined);
    await gravacao;
    if (logout) {
      // Preserva as chaves antigas sem reutilizá-las no próximo pareamento.
      await rotacionarAuth(pasta);
    }
  };
}

