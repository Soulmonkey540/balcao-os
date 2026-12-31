import { gerarPlanilha, importarPlanilha, mimeExcel } from "../catalogo/planilha.js";
import { ErroAtualizacao, lerVersaoAtual, verificarAtualizacao, type Atualizador } from "../atualizacao.js";
import { limparPedidosAntigos, preverLimpezaPedidos, removerPedido } from "../pedidos/limpeza.js";
import { listarPedidos, detalhe, alteracoes } from "../pedidos/pedidos.js";
import { comando, corpo, ErroPedido } from "../pedidos/comandos.js";
import { ErroGemini, type Interpretacao } from "../ia/interpretacao.js";
import { Fila } from "../impressao/fila.js";
import { consultar, ErroFechamento, fechamentoCaixa, recentes, teste } from "../impressao/tickets.js";
import { textoSeguro } from "../impressao/escpos.js";
import express, { type ErrorRequestHandler } from "express";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { atualizarConfiguracao, lerConfiguracao } from "../config.js";
import { LIMITE_LOG_BYTES, type Log } from "../logs.js";
import { type criarDiagnostico, verificarRelogioSistema } from "../diagnostico.js";
import { alternarDisponibilidade, listar, listarAvulsosHistorico, salvar } from "../catalogo/produtos.js";
import { ErroCatalogo, movimentar } from "../catalogo/estoque.js";
import { Eventos } from "./eventos.js";
import type { Conexao } from "../whatsapp/conexao.js";
import { ErroVenda, listarVendasDia, registrarVenda, resumoDiario } from "../vendas/vendas.js";

const publico = fileURLToPath(new URL("../../public/", import.meta.url));
const invalido = { erro: "entrada_invalida", mensagem: "Confira os dados enviados." };

function identificador(valor: string): number {
  if (!/^[1-9]\d*$/.test(valor) || !Number.isSafeInteger(Number(valor))) throw new ErroCatalogo();
  return Number(valor);
}

function chaveImpressaoValida(chave: unknown): chave is string {
  return typeof chave === "string" && /^[\w./-]{1,128}$/.test(chave) &&
    (textoSeguro(chave) || /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(chave));
}

export function criarServidor(db: Database.Database, log: Log, eventos = new Eventos(),
                              fila = new Fila(db, (id, estado) => eventos.ticketAtualizado(id, estado)),
                              whatsapp?: Conexao, ia?: Interpretacao,
                              atualizador?: Atualizador, diagnostico?: ReturnType<typeof criarDiagnostico>): express.Express {
  const diag = diagnostico ?? {
    async consultar() {
      return {
        relogio: await verificarRelogioSistema({ log }),
        logs: { arquivo: "balcao.log", tamanho_bytes: 0, limite_bytes: LIMITE_LOG_BYTES, arquivos_rotacionados: 0 }
      };
    },
    ultimoRelogio: () => null
  };
  function processar() {
    void fila.processar().catch(() => log("falha_impressao"));
  }
  const app = express();
  const versao = lerVersaoAtual();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const porta = req.socket.localPort;
    if (!["localhost:" + porta, "127.0.0.1:" + porta].includes(req.headers.host ?? "")) {
      res.status(400).json(invalido);
      return;
    }
    res.set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    next();
  });
  app.get("/apps/catalogo", (_req, res) => res.sendFile(join(publico, "apps/catalogo/index.html")));
  app.get("/favicon.ico", (_req, res) => {
    res.sendFile(fileURLToPath(new URL("../../scripts/balcao.ico", import.meta.url)), erro => {
      if (erro && !res.headersSent) res.sendStatus(404);
    });
  });
  app.use(express.static(publico, { redirect: false }));
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/api/configuracao", (_req, res) => res.json(lerConfiguracao(db)));
  const validarJson: express.RequestHandler = (req, res, next) => {
    if (req.get("origin") !== "http://" + req.headers.host || !req.is("application/json")) {
      res.status(400).json(invalido);
      return;
    }
    next();
  };
  const escrita = [validarJson, express.json()];
  app.get("/api/status", (_req, res) => {
    const config = lerConfiguracao(db);
    const ultimo = db.prepare<[unknown, unknown], { estado: string; erro: string | null }>(
      `SELECT estado, erro FROM tickets WHERE transporte = ? AND destino = ?
      ORDER BY atualizado_em DESC, id DESC LIMIT 1`).get(config.transporte, config.destino);
    res.json({
      versao_atual: versao,
      relogio: diag.ultimoRelogio(),
      whatsapp: whatsapp?.status() ?? { estado: "indisponivel", mensagem: "Leitura indisponível.", qr: false, numero: null, conta: null },
      pausada: Boolean(config.leitura_pausada),
      primeiro_acesso: !config.onboarding_concluido,
      gemini: ia?.status() ?? { estado: "inativo", mensagem: "Interpretação inativa" },
      impressora: { transporte: config.transporte, estado: "sem_teste", ...ultimo }
    });
  });
  app.get("/api/diagnostico", async (req, res) => {
    const { forcar } = req.query;
    if (forcar !== undefined && forcar !== "0" && forcar !== "1") {
      res.status(400).json(invalido);
      return;
    }
    res.json(await diag.consultar({ forcar: forcar === "1" }));
  });
  app.post("/api/diagnostico/relogio", escrita, async (req: express.Request, res: express.Response) => {
    corpo(req.body);
    res.json(await diag.consultar({ forcar: true }));
  });
  app.post(["/api/whatsapp/conectar", "/api/whatsapp/desconectar"], escrita, async (req: express.Request, res: express.Response) => {
    const dados: unknown = req.body;
    if (!dados || typeof dados !== "object" || Array.isArray(dados) || Object.keys(dados).length) {
      res.status(400).json(invalido);
      return;
    }
    if (!whatsapp) {
      res.status(503).json({ erro: "indisponivel", mensagem: "Leitura indisponível." });
      return;
    }
    if (/\/desconectar\/?$/i.test(req.path)) {
      await whatsapp.desconectar();
      res.json(whatsapp.status());
      return;
    }
    whatsapp.conectar();
    res.status(202).json(whatsapp.status());
  });
  app.get("/api/whatsapp/qr", async (_req, res, next) => {
    res.set("Cross-Origin-Resource-Policy", "same-origin");
    const imagem = await whatsapp?.imagem();
    if (!imagem) return next();
    res.type("png").end(imagem);
  });
  app.put("/api/whatsapp/pausa", escrita, (req: express.Request, res: express.Response) => {
    const dados: unknown = req.body;
    if (!dados || typeof dados !== "object" || !("pausada" in dados) ||
        typeof dados.pausada !== "boolean" || Object.keys(dados).length !== 1) {
      res.status(400).json(invalido);
      return;
    }
    if (!whatsapp) {
      res.status(503).json({ erro: "indisponivel", mensagem: "Leitura indisponível." });
      return;
    }
    whatsapp.sessoes.pausar(dados.pausada);
    const { estado, mensagem } = whatsapp.status();
    eventos.status(estado, mensagem);
    res.json({ pausada: whatsapp.sessoes.pausada });
  });
  app.get("/api/eventos", (_req, res) => eventos.conectar(res));
  app.post("/api/pedidos/limpeza/previa", escrita, (req: express.Request, res: express.Response) => {
    res.json(preverLimpezaPedidos(db, req.body));
  });
  app.post("/api/pedidos/limpeza", escrita, (req: express.Request, res: express.Response) => {
    const { confirmar, ...criterio } = req.body ?? {};
    if (confirmar !== true) throw new ErroPedido(400);
    const resultado = limparPedidosAntigos(db, criterio, log);
    if (resultado.removidos) eventos.pedidosLimpos(resultado.removidos);
    res.json(resultado);
  });
  app.get("/api/pedidos", (_req, res) => res.json(listarPedidos(db)));
  app.get("/api/pedidos/:id", (req, res, next) => {
    const pedido = detalhe(db, identificador(req.params.id));
    if (!pedido) return next();
    res.json(pedido);
  });
  app.delete("/api/pedidos/:id", (req, res, next) => {
    const temCorpo = Number(req.headers["content-length"] ?? 0) > 0 || req.headers["transfer-encoding"] !== undefined;
    if (req.get("origin") !== "http://" + req.headers.host || (temCorpo && !req.is("application/json"))) {
      res.status(400).json(invalido);
      return;
    }
    next();
  }, express.json(), (req, res) => {
    if (req.is("application/json")) corpo(req.body);
    const resultado = removerPedido(db, identificador(String(req.params.id)), log);
    for (const alertaId of resultado.alertas_removidos) eventos.visto(alertaId);
    eventos.pedidosLimpos(1);
    res.json({
      removido: true,
      pedido_id: resultado.pedido_id,
      tickets_removidos: resultado.tickets_removidos,
      alteracoes_removidas: resultado.alteracoes_removidas,
      venda_preservada: resultado.venda_preservada
    });
  });
  app.get("/api/alertas", (_req, res) => res.json(alteracoes(db)));
  app.put("/api/alertas/:id/visto", escrita, (req: express.Request, res: express.Response) => {
    corpo(req.body);
    const id = identificador(String(req.params.id));
    const resultado = db.prepare("UPDATE alteracoes SET vista_em=? WHERE id=? AND vista_em IS NULL")
      .run(Date.now(), id);
    if (resultado.changes) eventos.visto(id);
    else if (!db.prepare("SELECT 1 FROM alteracoes WHERE id=?").get(id)) throw new ErroPedido(404);
    res.json({ alerta_id: id });
  });
  for (const acao of ["aprovar", "conferir", "reimprimir"]) {
    app.post("/api/tickets/:id/" + acao, escrita, (req: express.Request, res: express.Response) => {
      const ticket = comando(db, identificador(String(req.params.id)), acao, req.body);
      eventos.ticketAtualizado(ticket.id, ticket.estado);
      res.status(acao === "conferir" ? 200 : 202).json({ ticket_id: ticket.id });
      processar();
    });
  }
  app.get("/api/tickets", (_req, res) => res.json(recentes(db)));
  app.get("/api/tickets/:id", (req, res, next) => {
    const ticket = consultar(db, identificador(req.params.id));
    if (!ticket) return next();
    res.json(ticket);
  });
  app.post("/api/impressora/teste", escrita, (req: express.Request, res: express.Response) => {
    const dados: unknown = req.body;
    if (!dados || typeof dados !== "object" || !("chave_operacao" in dados) || Object.keys(dados).length !== 1 ||
        !chaveImpressaoValida(dados.chave_operacao)) {
      res.status(400).json(invalido);
      return;
    }
    const ticket_id = teste(db, dados.chave_operacao);
    res.status(202).json({ ticket_id });
    processar();
  });
  app.post("/api/impressora/fechamento", escrita, (req: express.Request, res: express.Response) => {
    const dados: unknown = req.body;
    if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
        Object.keys(dados).some(campo => campo !== "chave_operacao" && campo !== "dia")) {
      res.status(400).json(invalido);
      return;
    }
    const { chave_operacao, dia } = dados as Record<string, unknown>;
    if (!chaveImpressaoValida(chave_operacao) || (dia !== undefined && typeof dia !== "string")) {
      res.status(400).json(invalido);
      return;
    }
    const { ticket_id, novo } = fechamentoCaixa(db, chave_operacao, dia);
    if (novo) {
      log("fechamento_impresso");
      eventos.ticketAtualizado(ticket_id, "fila");
    }
    res.status(202).json({ ticket_id });
    if (novo) processar();
  });
  app.post(["/api/configuracoes/sugerir-regras", "/api/configuracao/sugerir-regras"], escrita,
    async (req: express.Request, res: express.Response) => {
      const dados: unknown = req.body === undefined ? {} : req.body;
      if (!dados || typeof dados !== "object" || Array.isArray(dados) ||
          Object.entries(dados).some(([k, v]) => !["nome_loja", "gemini_chave", "gemini_modelo"].includes(k) || typeof v !== "string")) {
        res.status(400).json(invalido);
        return;
      }
      if (!ia) throw new ErroGemini(503, "Interpretação indisponível.");
      res.json(await ia.sugerirRegras(dados));
    });
  app.post("/api/gemini/teste", escrita, async (req: express.Request, res: express.Response) => {
    const dados: unknown = req.body;
    if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
      res.status(400).json(invalido);
      return;
    }
    const entrada = dados as Record<string, unknown>;
    if (Object.keys(entrada).some(c => c !== "gemini_chave" && c !== "gemini_modelo")) {
      res.status(400).json(invalido);
      return;
    }
    const { gemini_chave: chaveInformada, gemini_modelo: modeloInformado } = entrada;
    if ((chaveInformada !== undefined && typeof chaveInformada !== "string") ||
        (modeloInformado !== undefined && typeof modeloInformado !== "string")) {
      res.status(400).json(invalido);
      return;
    }
    if (!ia) {
      res.status(503).json({ erro: "indisponivel", mensagem: "Interpretação indisponível." });
      return;
    }
    const resultado = await ia.testarChave(chaveInformada, modeloInformado);
    res.json(resultado);
  });
  app.get("/api/atualizacao", async (_req, res) => {
    const info = atualizador ? await atualizador.verificar() : await verificarAtualizacao();
    res.json(info);
  });
  app.post("/api/atualizacao/aplicar", escrita, async (req: express.Request, res: express.Response) => {
    const dados: unknown = req.body;
    if (!dados || typeof dados !== "object" || Array.isArray(dados) || Object.keys(dados).length) {
      res.status(400).json(invalido);
      return;
    }
    if (!atualizador) {
      log("falha_atualizacao");
      res.status(503).json({ erro: "indisponivel", mensagem: "Atualização indisponível." });
      return;
    }
    try {
      const resultado = await atualizador.aplicar();
      log("atualizacao_iniciada");
      res.once("finish", () => atualizador.encerrar());
      res.status(202).json(resultado);
    } catch (erro) {
      log("falha_atualizacao");
      throw erro;
    }
  });
  app.get("/api/vendas/resumo", (req, res) => {
    res.json(resumoDiario(db, req.query.dia));
  });
  app.get("/api/vendas/historico", (req, res) => {
    res.json(listarVendasDia(db, req.query.dia));
  });
  app.get("/api/avulsos", (_req, res) => res.json(listarAvulsosHistorico(db)));
  app.post("/api/vendas", escrita, (req: express.Request, res: express.Response) => {
    const { venda, nova, saldos, produtosCriados } = registrarVenda(db, req.body, log);
    if (nova) {
      for (const [id, estoque] of saldos) eventos.publicar(id, estoque);
      for (const produtoId of produtosCriados) eventos.publicar(produtoId);
      if (produtosCriados.length) whatsapp?.sessoes.reagendar(true);
      eventos.vendaCriada(venda.id);
    }
    res.status(nova ? 201 : 200).json(venda);
    if (venda.ticket_id) processar();
  });
  for (const acao of ["modelo", "exportar"]) {
    app.get("/api/produtos/" + acao + ".xlsx", async (_req, res) => {
      const modelo = acao === "modelo";
      const arquivo = await gerarPlanilha(modelo ? undefined : db);
      const nome = (modelo ? "modelo-" : "") + "estoque-balcao-os.xlsx";
      res.set("Content-Disposition", 'attachment; filename="' + nome + '"').type(mimeExcel).send(arquivo);
    });
  }
  app.post("/api/produtos/importar.xlsx", (req, res, next) => {
    if (req.get("origin") !== "http://" + req.headers.host) {
      res.status(400).json(invalido);
      return;
    }
    next();
  }, express.raw({ type: [mimeExcel, "application/octet-stream"], limit: "5mb" }), async (req, res) => {
    const resultado = await importarPlanilha(db, req.body);
    const { criados, atualizados } = resultado;
    if (criados || atualizados) eventos.catalogoAtualizado(criados, atualizados);
    res.json(resultado);
  });
  app.get("/api/produtos", (req, res) => {
    res.json(listar(db, req.query.q, req.query.ativos));
  });
  const gravar: express.RequestHandler = (req, res) => {
    const id = req.method === "POST" ? undefined : identificador(String(req.params.id));
    const { produto, delta } = salvar(db, req.body, id);
    eventos.publicar(produto.id);
    if (delta) eventos.publicar(produto.id, produto.estoque);
    res.status(id ? 200 : 201).json(produto);
  };
  app.post("/api/produtos", escrita, gravar);
  const disponibilidade: express.RequestHandler = (req, res) => {
    const { produto, mudou } = alternarDisponibilidade(db, identificador(String(req.params.id)), req.body, log);
    if (mudou) {
      eventos.publicar(produto.id);
      whatsapp?.sessoes.reagendar(true);
    }
    res.json(produto);
  };
  app.patch("/api/produtos/:id/disponibilidade", escrita, disponibilidade);
  app.post("/api/produtos/:id/disponibilidade", escrita, disponibilidade);
  app.patch("/api/produtos/:id", escrita, gravar);
  app.post("/api/produtos/:id/movimentos", escrita, (req: express.Request, res: express.Response) => {
    const id = identificador(String(req.params.id));
    const { estoque, novo } = movimentar(db, id, req.body);
    if (novo) eventos.publicar(id, estoque);
    res.status(novo ? 201 : 200).json({ estoque });
  });
  app.patch("/api/configuracao", escrita, (req: express.Request, res: express.Response) => {
    if (!atualizarConfiguracao(db, req.body)) {
      res.status(400).json(invalido);
      return;
    }
    log("configuracao_atualizada");
    if (["timeout_h", "debounce_s", "contexto_limite", "gemini_chave", "gemini_modelo",
         "ia_nivel_rigor", "incluir_catalogo", "cardapio_regras"].some(c => Object.hasOwn(req.body, c) && !(c === "gemini_chave" && req.body[c] === ""))) {
      whatsapp?.sessoes.reagendar(true);
    }
    eventos.configuracao();
    res.json(lerConfiguracao(db));
  });
  app.use((_req, res) => {
    res.status(404).json({ erro: "nao_encontrado", mensagem: "Recurso não encontrado." });
  });
  const tratarErro: ErrorRequestHandler = (erro: unknown, _req, res, next) => {
    if (res.headersSent) return next(erro);
    if (erro && typeof erro === "object" && (("status" in erro && erro.status === 413) ||
        ("type" in erro && erro.type === "entity.too.large"))) {
      res.status(413).json({ erro: "arquivo_grande", mensagem: "O arquivo excede o limite de 5 MB." });
      return;
    }
    if (erro instanceof ErroPedido || erro instanceof ErroCatalogo || erro instanceof ErroVenda ||
        erro instanceof ErroAtualizacao || erro instanceof ErroGemini || erro instanceof ErroFechamento) {
      const codigo = erro.status === 409 ? "conflito"
        : erro.status === 401 ? "nao_autorizado"
        : erro.status === 403 ? "sem_permissao"
        : erro.status === 404 ? "nao_encontrado"
        : erro.status === 429 ? "limite_excedido"
        : erro.status === 502 ? "resposta_invalida"
        : erro.status === 504 ? "tempo_esgotado"
        : erro.status === 503 ? "indisponivel"
        : invalido.erro;
      res.status(erro.status).json({ erro: codigo, mensagem: erro.message });
      return;
    }
    if (erro instanceof Error && "status" in erro && Number(erro.status) < 500) {
      res.status(400).json(invalido);
      return;
    }
    log("falha_http");
    res.status(500).json({ erro: "falha_local", mensagem: "Falha no serviço local." });
  };
  app.use(tratarErro);
  return app;
}
