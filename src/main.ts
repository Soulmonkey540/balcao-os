import { agendarLimpezaPedidos } from "./pedidos/limpeza.js";
import { Interpretacao, type Integracoes, type Resultado } from "./ia/interpretacao.js";
import { Fila } from "./impressao/fila.js";
import { EventEmitter, once } from "node:events";
import type { Server } from "node:http";
import { pathToFileURL } from "node:url";
import { abrirBanco } from "./db/conexao.js";
import { agendarBackupSemanal, type BackupAgendado, type OpcoesBackupAgendado } from "./db/backup.js";
import { criarAtualizador, type OpcoesAtualizacao } from "./atualizacao.js";
import { resolverPastaDados } from "./config.js";
import { criarServidor } from "./http/servidor.js";
import { criarLog, rotacionarLogSeNecessario } from "./logs.js";
import { criarDiagnostico } from "./diagnostico.js";
import { Eventos } from "./http/eventos.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Conexao } from "./whatsapp/conexao.js";
import { abrirBaileys } from "./whatsapp/baileys.js";
import { Sessoes, type Lote } from "./whatsapp/sessoes.js";

export interface OpcoesInicio {
  backup?: OpcoesBackupAgendado;
  atualizacao?: Omit<OpcoesAtualizacao, "encerrar">;
}

export async function iniciar(
  dados = resolverPastaDados(),
  porta = 3000,
  abrir = abrirBaileys,
  integracoes: Integracoes = {},
  opcoes: OpcoesInicio = {}
) {
  if (!/^(20|22)\./.test(process.versions.node)) {
    throw new Error("Use Node.js 20 ou 22.");
  }
  const log = criarLog(dados);
  rotacionarLogSeNecessario(dados);
  const db = await abrirBanco(dados).catch(erro => {
    log("falha_inicializacao");
    throw erro;
  });
  const pasta = join(dados, "auth_baileys");
  const lotes = new EventEmitter<{ lote: [Lote]; interpretacao: [Resultado] }>();
  let whatsapp: Conexao | undefined;
  let limpeza: ReturnType<typeof agendarLimpezaPedidos> | undefined;
  let backup: BackupAgendado | undefined;
  let servidor: Server | undefined;
  try {
    const eventos = new Eventos();
    const fila = new Fila(db, (id, estado) => eventos.ticketAtualizado(id, estado));
    const ia = new Interpretacao(db, eventos, resultado => {
      void fila.processar().catch(() => log("falha_impressao"));
      lotes.emit("interpretacao", resultado);
    }, integracoes);
    const sessoes = new Sessoes(db, lote => {
      lotes.emit("lote", lote);
      void ia.analisar(lote, sessoes.midias(lote.sessao)).catch(() => whatsapp?.falha());
    }, () => whatsapp?.falha(), id => ia.invalidar(id), efeito => eventos.pedido(efeito));
    whatsapp = new Conexao(pasta, abrir, sessoes, eventos, {
      aoSessaoInvalida: () => log("whatsapp_sessao_invalida"),
      aoWatchdogReconexao: () => log("whatsapp_watchdog_reconexao")
    });
    backup = agendarBackupSemanal(db, dados, log, opcoes.backup);
    await backup.pronto;
    limpeza = agendarLimpezaPedidos(db, log, eventos);
    const encerrar = () => {
      eventos.encerrar();
      servidor?.close();
    };
    const atualizador = criarAtualizador(db, dados, { ...opcoes.atualizacao, encerrar });
    const diagnostico = criarDiagnostico(dados, log);
    servidor = criarServidor(db, log, eventos, fila, whatsapp, ia, atualizador, diagnostico).listen(porta, "127.0.0.1");
    await once(servidor, "listening");
    servidor.once("close", () => {
      limpeza?.parar();
      backup?.parar();
      whatsapp?.encerrar();
      db.close();
      log("encerrado");
    });
    void fila.iniciar().catch(() => log("falha_impressao"));
    if (existsSync(join(pasta, "creds.json"))) whatsapp.conectar();
    log("iniciado");
    return { servidor, db, eventos, lotes, backup };
  } catch (erro) {
    backup?.parar();
    limpeza?.parar();
    await backup?.pronto;
    whatsapp?.encerrar();
    db.close();
    log("falha_inicializacao");
    throw erro;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { servidor, eventos } = await iniciar();
    console.log("BalcãoOS disponível em http://localhost:3000/");
    const parar = () => {
      servidor.close();
      eventos.encerrar();
    };
    process.once("SIGINT", parar);
    process.once("SIGTERM", parar);
  } catch {
    console.error("Falha ao iniciar. Verifique Node.js 20 ou 22, SQLite, pasta de dados e porta 3000.");
    process.exitCode = 1;
  }
}
