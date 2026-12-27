import { avisar, eventos, fetchJson, mostrarTela, registrarLog } from "./api.js";
import { abrirConfiguracao } from "./configuracoes.js";
import { estados } from "./impressao.js";

const conectar = document.querySelector("#conectar");
const bvConectar = document.querySelector("#bvConectarWa");
const cfgWaConectar = document.querySelector("#cfgWaConectar");
const pausa = document.querySelector("#pausa");
const connPausa = document.querySelector("#connPausa");
const cfgWaPausa = document.querySelector("#cfgWaPausa");
const desconectar = document.querySelector("#connDesconectar");
const cfgWaDesconectar = document.querySelector("#cfgWaDesconectar");
const cfgWaDiag = document.querySelector("#cfgWaDiag");
const aviso = document.querySelector("#aviso-leitura");
const cfgWaAviso = document.querySelector("#cfgWaAviso");
const bvAviso = document.querySelector("#bvErro");
const figura = document.querySelector("#pareamento");
const imagem = figura.querySelector("img");
const cfgWaFigura = document.querySelector("#cfgWaPareamento");
const cfgWaImagem = document.querySelector("#cfgWaQrImg");
const bvFigura = document.querySelector("#bvPareamento");
const bvImagem = document.querySelector("#bvQrImg");
const btnConnTestGemini = document.querySelector("#btnConnTestGemini");
const avisoGeminiConn = document.querySelector("#aviso-gemini-conn");
const sbWaBtn = document.querySelector("#sbWaBtn");
const sbVersion = document.querySelector("#sbVersion");
const updAtual = document.querySelector("#updAtual");

let pausada = false;
let versao = 0;
let ocupado = false;
let larguraAtual = 58;

function aplicarDot(el, nivel) {
  if (!el) return;
  el.classList.remove("dot-ok", "dot-warn", "dot-danger");
  el.classList.add(nivel === "ok" ? "dot-ok" : nivel === "danger" ? "dot-danger" : "dot-warn");
}

function nivelWhatsapp(estado, emPausa) {
  if (estado === "falha") return "danger";
  if (emPausa) return "warn";
  if (estado === "conectado") return "ok";
  return "warn";
}

function nivelGemini(estado) {
  if (estado === "revisao") return "danger";
  if (estado === "pronto" || estado === "analisando") return "ok";
  return "warn";
}

function nivelImpressora(estado) {
  if (estado === "falhou" || estado === "incerto") return "danger";
  if (estado === "enviado" || estado === "simulado") return "ok";
  return "warn";
}

function formatarContaWhatsapp(whatsapp) {
  const numero = String(whatsapp?.numero ?? "").trim();
  const conta = String(whatsapp?.conta ?? "").trim();
  if (numero && conta && conta !== numero) return numero + " (" + conta + ")";
  return numero || conta || "—";
}

function rotuloEstadoWhatsapp(whatsapp, emPausa) {
  if (emPausa) return "Pausado";
  if (whatsapp.estado === "conectado") return "Conectado";
  if (whatsapp.estado === "pareamento" || whatsapp.qr) return "Aguardando QR";
  if (whatsapp.estado === "conectando") return "Conectando…";
  if (whatsapp.estado === "reconectando") return "Reconectando…";
  if (whatsapp.estado === "falha") return "Falha";
  if (whatsapp.estado === "indisponivel") return "Indisponível";
  return "Desconectado";
}

function sincronizarBotoesWhatsapp(whatsapp) {
  const rotuloPausa = pausada ? "Retomar Leitura" : "Pausar Leitura";
  pausa.textContent = rotuloPausa;
  connPausa.textContent = rotuloPausa;
  if (cfgWaPausa) cfgWaPausa.textContent = rotuloPausa;
  pausa.disabled = connPausa.disabled = ocupado;
  if (cfgWaPausa) cfgWaPausa.disabled = ocupado;

  const podeConectar = !ocupado && ["desconectado", "falha", "reconectando"].includes(whatsapp.estado);
  conectar.disabled = bvConectar.disabled = !podeConectar;
  if (cfgWaConectar) {
    cfgWaConectar.disabled = !podeConectar;
    cfgWaConectar.textContent = whatsapp.estado === "conectando" ? "Conectando…" :
      whatsapp.estado === "reconectando" ? "Reconectar Agora" :
      whatsapp.estado === "pareamento" || whatsapp.qr ? "Aguardando leitura do QR" :
      whatsapp.estado === "conectado" ? "WhatsApp conectado" :
      "Conectar / Exibir QR Code";
  }

  const podeDesconectar = !ocupado && ["conectado", "pareamento", "conectando", "reconectando"].includes(whatsapp.estado);
  if (desconectar) desconectar.disabled = !podeDesconectar;
  if (cfgWaDesconectar) cfgWaDesconectar.disabled = !podeDesconectar;
}

function indisponivel() {
  versao++;
  figura.hidden = true;
  imagem.removeAttribute("src");
  if (cfgWaFigura) cfgWaFigura.hidden = true;
  cfgWaImagem?.removeAttribute("src");
  bvFigura.hidden = true;
  bvImagem.removeAttribute("src");
  conectar.disabled = bvConectar.disabled = pausa.disabled = connPausa.disabled = true;
  if (cfgWaConectar) cfgWaConectar.disabled = true;
  if (cfgWaPausa) cfgWaPausa.disabled = true;
  if (cfgWaDesconectar) cfgWaDesconectar.disabled = true;
  if (desconectar) desconectar.disabled = true;
  document.querySelector("#whatsapp").textContent = "Sem conexão local";
  document.querySelector("#cfgWaEstado").textContent = "Sem conexão local";
  document.querySelector("#cfgWaMensagem").textContent = "Servidor local indisponível";
  document.querySelector("#cfgWaNumero").textContent = "—";
  document.querySelector("#cfgWaLeitura").textContent = "Offline";
  document.querySelector("#gemini").textContent = "Sem conexão local";
  document.querySelector("#impressora").textContent = "Sem conexão local";
  document.querySelector("#sbWaText").textContent = "WhatsApp: Sem conexão";
  if (sbWaBtn) sbWaBtn.title = "Sem conexão local. Clique para abrir Configurações de WhatsApp.";
  document.querySelector("#sbGeminiText").textContent = "IA Gemini: Sem conexão";
  document.querySelector("#sbPrinterText").textContent = "Impressora: Sem conexão";
  document.querySelector("#sbPassiveText").textContent = "Servidor offline";
  document.querySelector("#bvWaStatus").textContent = "Sem conexão local";
  aplicarDot(document.querySelector("#sbWaDot"), "danger");
  aplicarDot(document.querySelector("#sbGeminiDot"), "danger");
  aplicarDot(document.querySelector("#sbPrinterDot"), "danger");
  aplicarDot(document.querySelector("#connWaDot"), "danger");
  aplicarDot(document.querySelector("#cfgWaDot"), "danger");
  aplicarDot(document.querySelector("#connGeminiDot"), "danger");
  aplicarDot(document.querySelector("#connPrinterDot"), "danger");
  aplicarDot(document.querySelector("#bvWaDot"), "danger");
}

async function atualizarConfigInfo() {
  try {
    const cfg = await fetchJson("configuracao");
    larguraAtual = cfg.largura_mm === 80 ? 80 : 58;
    const nome = cfg.nome_loja || "BalcãoOS";
    document.querySelector("#topStoreName").textContent = nome;
    const modelo = cfg.gemini_modelo || "Desativado";
    document.querySelector("#connGeminiInfo").textContent =
      "Modelo: " + modelo + " | Debounce: " + cfg.debounce_s + "s";
    const destino = cfg.transporte === "simulador" ? "Simulador local" : (cfg.destino || "Não configurado");
    document.querySelector("#connPrinterInfo").textContent =
      "Transporte: " + cfg.transporte.toUpperCase() + " · " + larguraAtual + "mm · " + destino;
  } catch {
    // Mantém valores anteriores.
  }
}

async function atualizar() {
  const atual = ++versao;
  try {
    const dados = await fetchJson("status");
    if (atual !== versao) return;
    const { whatsapp, impressora, gemini } = dados;
    if (dados.versao_atual) {
      if (sbVersion) sbVersion.textContent = "BalcãoOS v" + dados.versao_atual;
      if (updAtual && (!updAtual.textContent || updAtual.textContent === "—")) {
        updAtual.textContent = dados.versao_atual;
      }
    }
    pausada = Boolean(dados.pausada);

    const waTexto = (pausada ? "Leitura pausada · " : "") + whatsapp.mensagem;
    const waCurto = rotuloEstadoWhatsapp(whatsapp, pausada);
    const waConta = formatarContaWhatsapp(whatsapp);
    const waNivel = nivelWhatsapp(whatsapp.estado, pausada);
    document.querySelector("#whatsapp").textContent = waTexto;
    document.querySelector("#cfgWaEstado").textContent = rotuloEstadoWhatsapp(whatsapp, false);
    document.querySelector("#cfgWaMensagem").textContent = waTexto;
    document.querySelector("#cfgWaNumero").textContent = waConta;
    document.querySelector("#cfgWaLeitura").textContent = pausada ? "Leitura pausada" : "Leitura passiva";
    document.querySelector("#bvWaStatus").textContent = waTexto;
    document.querySelector("#sbWaText").textContent = "WhatsApp: " + waCurto;
    if (sbWaBtn) {
      sbWaBtn.title = "WhatsApp: " + waCurto + (waConta !== "—" ? " · " + waConta : "") + " (clique para configurar)";
    }
    document.querySelector("#sbPassiveText").textContent = pausada ? "Leitura passiva: Pausada" : "Leitura passiva: Ativa";
    aplicarDot(document.querySelector("#sbWaDot"), waNivel);
    aplicarDot(document.querySelector("#connWaDot"), waNivel);
    aplicarDot(document.querySelector("#cfgWaDot"), waNivel);
    aplicarDot(document.querySelector("#bvWaDot"), waNivel);

    const gemNivel = nivelGemini(gemini.estado);
    document.querySelector("#gemini").textContent = gemini.mensagem;
    document.querySelector("#sbGeminiText").textContent = "IA Gemini: " + (
      gemini.estado === "pronto" ? "Ativa" :
      gemini.estado === "analisando" ? "Analisando" :
      gemini.estado === "espera" ? "Aguardando" :
      gemini.estado === "revisao" ? "Revisão" :
      "Inativa"
    );
    aplicarDot(document.querySelector("#sbGeminiDot"), gemNivel);
    aplicarDot(document.querySelector("#connGeminiDot"), gemNivel);

    const impEstado = estados[impressora.estado] ?? impressora.estado;
    const impNivel = nivelImpressora(impressora.estado);
    document.querySelector("#impressora").textContent = [
      impressora.transporte.toUpperCase(),
      impEstado,
      impressora.erro
    ].filter(Boolean).join(" · ");
    document.querySelector("#sbPrinterText").textContent =
      "Impressora: " + larguraAtual + "mm (" + impressora.transporte.toUpperCase() + ")";
    aplicarDot(document.querySelector("#sbPrinterDot"), impNivel);
    aplicarDot(document.querySelector("#connPrinterDot"), impNivel);

    sincronizarBotoesWhatsapp(whatsapp);

    if (whatsapp.qr) {
      const qrUrl = "/api/whatsapp/qr?t=" + Date.now();
      figura.hidden = false;
      imagem.src = qrUrl;
      if (cfgWaFigura && cfgWaImagem) {
        cfgWaFigura.hidden = false;
        cfgWaImagem.src = qrUrl;
      }
      bvFigura.hidden = false;
      bvImagem.src = qrUrl;
    } else {
      figura.hidden = true;
      imagem.removeAttribute("src");
      if (cfgWaFigura) cfgWaFigura.hidden = true;
      cfgWaImagem?.removeAttribute("src");
      bvFigura.hidden = true;
      bvImagem.removeAttribute("src");
    }
  } catch {
    if (atual === versao) indisponivel();
  }
}

function avisoVisivelAtual() {
  const mapa = [
    ["#screen-pedidos", "#aviso-pedidos"],
    ["#screen-caixa", "#resultado"],
    ["#screen-vendas", "#vendasNotice"],
    ["#screen-config", "#cfgStatus"],
    ["#screen-boas-vindas", "#bvErro"]
  ];
  for (const [tela, seletor] of mapa) {
    const el = document.querySelector(tela);
    if (el && !el.hidden) return document.querySelector(seletor);
  }
  return null;
}

async function executarWhatsapp(rota, method, dados, acaoLog, destinoAviso = aviso) {
  ocupado = true;
  conectar.disabled = bvConectar.disabled = pausa.disabled = connPausa.disabled = true;
  if (cfgWaConectar) cfgWaConectar.disabled = true;
  if (cfgWaPausa) cfgWaPausa.disabled = true;
  if (cfgWaDesconectar) cfgWaDesconectar.disabled = true;
  if (desconectar) desconectar.disabled = true;
  avisar(destinoAviso, "");
  try {
    await fetchJson("whatsapp/" + rota, {
      method,
      body: dados,
      signal: AbortSignal.timeout(10000)
    });
    registrarLog("INFO", acaoLog);
  } catch {
    const msg = "Ação sem confirmação. Confira o estado da leitura.";
    avisar(destinoAviso, msg, "error");
    registrarLog("WARN", "Falha na ação do WhatsApp (" + rota + ").");
    const emConexoes = !document.querySelector("#screen-conexoes")?.hidden;
    const emConfig = !document.querySelector("#screen-config")?.hidden;
    if ((destinoAviso === aviso && !emConexoes) || (destinoAviso === cfgWaAviso && !emConfig)) {
      const visivel = avisoVisivelAtual();
      if (visivel) avisar(visivel, msg, "error");
    }
  } finally {
    ocupado = false;
    void atualizar();
  }
}

function confirmarDesconexao(destinoAviso) {
  if (!confirm("Desconectar este WhatsApp e exigir novo QR Code?")) return;
  void executarWhatsapp("desconectar", "POST", {}, "Sessão do WhatsApp desconectada.", destinoAviso);
}

conectar.addEventListener("click", () => {
  void executarWhatsapp("conectar", "POST", {}, "Pareamento QR solicitado.");
});
cfgWaConectar?.addEventListener("click", () => {
  void executarWhatsapp("conectar", "POST", {}, "Pareamento QR solicitado (configurações).", cfgWaAviso);
});
bvConectar.addEventListener("click", () => {
  void executarWhatsapp("conectar", "POST", {}, "Pareamento QR solicitado (boas-vindas).", bvAviso);
});
pausa.addEventListener("click", () => {
  const proxima = !pausada;
  void executarWhatsapp("pausa", "PUT", { pausada: proxima }, proxima ? "Leitura passiva pausada." : "Leitura passiva retomada.");
});
connPausa.addEventListener("click", () => {
  const proxima = !pausada;
  void executarWhatsapp("pausa", "PUT", { pausada: proxima }, proxima ? "Leitura passiva pausada." : "Leitura passiva retomada.");
});
cfgWaPausa?.addEventListener("click", () => {
  const proxima = !pausada;
  void executarWhatsapp("pausa", "PUT", { pausada: proxima }, proxima ? "Leitura passiva pausada." : "Leitura passiva retomada.", cfgWaAviso);
});
desconectar?.addEventListener("click", () => confirmarDesconexao(aviso));
cfgWaDesconectar?.addEventListener("click", () => confirmarDesconexao(cfgWaAviso));
cfgWaDiag?.addEventListener("click", () => mostrarTela("conexoes"));

btnConnTestGemini.addEventListener("click", async () => {
  btnConnTestGemini.disabled = true;
  avisar(avisoGeminiConn, "Testando conexão com o Gemini…");
  try {
    const res = await fetchJson("gemini/teste", {
      method: "POST",
      body: {},
      signal: AbortSignal.timeout(25000)
    });
    avisar(avisoGeminiConn, "Chave válida · " + res.modelo + " (" + res.latencia_ms + " ms).");
    registrarLog("INFO", "Teste Gemini OK (" + res.modelo + ", " + res.latencia_ms + "ms).");
  } catch (erro) {
    avisar(avisoGeminiConn, erro.message || "Falha ao testar a chave do Gemini.", "error");
    registrarLog("WARN", "Teste Gemini falhou.");
  } finally {
    btnConnTestGemini.disabled = false;
  }
});

for (const btn of document.querySelectorAll(".nav-tab[data-tab]")) {
  btn.addEventListener("click", () => {
    mostrarTela(btn.dataset.tab);
  });
}

for (const btn of document.querySelectorAll("[data-open-cfg]")) {
  btn.addEventListener("click", () => {
    abrirConfiguracao(btn.dataset.openCfg || "geral");
  });
}

for (const btn of document.querySelectorAll("[data-open-conn]")) {
  btn.addEventListener("click", () => {
    mostrarTela("conexoes");
  });
}

document.querySelector("#btnCloseConexoes").addEventListener("click", () => {
  mostrarTela("pedidos");
});

function lerPayload(evento) {
  try {
    return JSON.parse(evento.data);
  } catch {
    return null;
  }
}

eventos.addEventListener("open", () => {
  registrarLog("INFO", "Canal SSE local conectado.");
  void atualizarConfigInfo();
  void atualizar();
});
eventos.addEventListener("error", () => {
  registrarLog("WARN", "Conexão SSE local interrompida.");
  indisponivel();
});
eventos.addEventListener("status", ev => {
  const dados = lerPayload(ev);
  if (dados?.componente && dados?.estado) {
    registrarLog("INFO", "Status " + dados.componente + ": " + dados.estado);
  }
  void atualizar();
});
eventos.addEventListener("whatsapp.qr", ev => {
  const dados = lerPayload(ev);
  registrarLog("INFO", dados?.disponivel ? "QR Code disponível para pareamento." : "QR Code encerrado.");
  void atualizar();
});
eventos.addEventListener("ticket.atualizado", ev => {
  const dados = lerPayload(ev);
  if (dados?.ticket_id) {
    registrarLog("INFO", "Ticket #" + dados.ticket_id + ": " + dados.estado);
  }
  void atualizar();
});
eventos.addEventListener("pedido.atualizado", ev => {
  const dados = lerPayload(ev);
  if (dados?.pedido_id) {
    registrarLog("INFO", "Pedido #" + dados.pedido_id + ": " + dados.estado);
  }
});
eventos.addEventListener("alerta.aberto", ev => {
  const dados = lerPayload(ev);
  if (dados?.pedido_id) {
    registrarLog("WARN", "Alteração pós-pedido detectada no #" + dados.pedido_id + ".");
  }
});
eventos.addEventListener("alerta.visto", ev => {
  const dados = lerPayload(ev);
  if (dados?.alerta_id) {
    registrarLog("INFO", "Alerta #" + dados.alerta_id + " reconhecido.");
  }
});
eventos.addEventListener("venda.criada", ev => {
  const dados = lerPayload(ev);
  if (dados?.venda_id) {
    registrarLog("INFO", "Venda #" + dados.venda_id + " confirmada.");
  }
});
eventos.addEventListener("configuracao.atualizada", () => {
  registrarLog("INFO", "Configuração local atualizada.");
  void atualizarConfigInfo();
  void atualizar();
});

void atualizarConfigInfo().finally(() => { void atualizar(); });
