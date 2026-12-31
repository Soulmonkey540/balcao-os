import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { pino } from "pino";
import type { BaileysEventMap } from "@whiskeysockets/baileys";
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
  const ws = socket.ws as unknown as {
    readyState?: number; isOpen?: boolean; ping?: () => void;
    socket?: { ping?: () => void };
    on?: (ev: string, fn: () => void) => void;
    off?: (ev: string, fn: () => void) => void;
    removeListener?: (ev: string, fn: () => void) => void;
  } | undefined;
  const remover: (() => void)[] = [];
  let ultimaAtividade = Date.now();
  let resposta: ((ativa: boolean) => void) | undefined;
  function atividade(): void {
    ultimaAtividade = Date.now();
    resposta?.(true);
  }
  if (ws && typeof ws === "object" && avisos.sonda) {
    for (const evento of ["message", "pong"]) {
      ws.on?.(evento, atividade);
      remover.push(() => (ws.off ?? ws.removeListener)?.call(ws, evento, atividade));
    }
    avisos.sonda(async () => {
      if ((typeof ws.readyState === "number" && ws.readyState !== 1) || ws.isOpen === false) return false;
      // A versão instalada encaminha pong pelo wrapper e expõe ping no WebSocket interno.
      const transporte = ws.ping ? ws : ws.socket;
      if (!transporte?.ping || Date.now() - ultimaAtividade < 30_000) return true;
      return new Promise<boolean>(resolve => {
        const limite = setTimeout(() => concluir(false), 5000);
        limite.unref?.();
        function concluir(ativa: boolean): void {
          clearTimeout(limite);
          resposta = undefined;
          resolve(ativa);
        }
        resposta = concluir;
        try { transporte.ping?.(); } catch { concluir(false); }
      });
    });
  }
  function ouvir<K extends keyof BaileysEventMap>(nome: K, tratar: (dados: BaileysEventMap[K]) => void): void {
    const listener = (dados: BaileysEventMap[K]) => {
      atividade();
      tratar(dados);
    };
    socket.ev.on(nome, listener);
    remover.push(() => socket.ev.off?.(nome, listener));
  }
  function mapear(contato: { lid?: string; id?: string; pn?: string; phoneNumber?: string; jid?: string }) {
    const lid = [contato.lid, contato.id].find(v => typeof v === "string" && v.endsWith("@lid"));
    const pn = [contato.pn, contato.phoneNumber, contato.jid, contato.id].find(extrairTelefoneJid);
    if (lid && pn) avisos.mapeamento?.(lid, pn);
  }
  ouvir("lid-mapping.update", mapear);
  ouvir("contacts.upsert", contatos => contatos.forEach(mapear));
  ouvir("contacts.update", contatos => contatos.forEach(mapear));
  avisos.resolverLid?.(async lid => {
    try { return await socket.signalRepository?.lidMapping?.getPNForLID?.(lid) ?? undefined; }
    catch { return undefined; }
  });
  let gravacao = Promise.resolve();
  ouvir("creds.update", () => {
    gravacao = gravacao.then(saveCreds).catch(avisos.falha);
  });
  ouvir("messages.upsert", avisos.mensagens);
  ouvir("connection.update", ({ connection, qr, isNewLogin, lastDisconnect }) => {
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
      if (codigo === 401 || (codigo != null && codigo === DisconnectReason.loggedOut)) {
        avisos.fechada({ codigo: 401, pararReconexao: true, limparSessao: true });
      } else if (codigo === 500 || (codigo != null && codigo === DisconnectReason.badSession)) {
        avisos.fechada({ codigo, pararReconexao: true, limparSessao: true });
      } else if (codigo === 440 || (codigo != null && codigo === DisconnectReason.connectionReplaced)) {
        avisos.fechada({ codigo: 440, pararReconexao: true, limparSessao: false });
      } else avisos.fechada({ codigo, pararReconexao: false, limparSessao: false });
    }
  });
  return async (limparSessao: boolean, chamarLogout = limparSessao) => {
    resposta?.(false);
    for (const retirar of remover) retirar();
    if (chamarLogout) {
      try { await socket.logout?.(); } catch { /* Socket já encerrado. */ }
    }
    try { await socket.end(undefined); }
    finally {
      await gravacao;
      if (limparSessao) await rotacionarAuth(pasta);
    }
  };
}

