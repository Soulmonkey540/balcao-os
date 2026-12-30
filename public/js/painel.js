import { avisar, eventos, fetchJson, mostrarTela, registrarLog } from "./api.js";
import { abrirConfiguracao } from "./configuracoes.js";
import { estados } from "./impressao.js";

const bvConectar = document.querySelector("#bvConectarWa");
const cfgWaConectar = document.querySelector("#cfgWaConectar");
const pausa = document.querySelector("#pausa");
const cfgWaPausa = document.querySelector("#cfgWaPausa");
const cfgWaDesconectar = document.querySelector("#cfgWaDesconectar");
const cfgWaAviso = document.querySelector("#cfgWaAviso");
const bvAviso = document.querySelector("#bvErro");
const cfgWaFigura = document.querySelector("#cfgWaPareamento");
const cfgWaImagem = document.querySelector("#cfgWaQrImg");
const bvFigura = document.querySelector("#bvPareamento");
const bvImagem = document.querySelector("#bvQrImg");
const sbWaBtn = document.querySelector("#sbWaBtn");
const sbGeminiBtn = document.querySelector("#sbGeminiBtn");
const sbPrinterBtn = document.querySelector("#sbPrinterBtn");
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
  if (cfgWaPausa) cfgWaPausa.textContent = rotuloPausa;
  pausa.disabled = ocupado;
  if (cfgWaPausa) cfgWaPausa.disabled = ocupado;

  const podeConectar = !ocupado && ["desconectado", "falha", "reconectando"].includes(whatsapp.estado);
  bvConectar.disabled = !podeConectar;
  if (cfgWaConectar) {
    cfgWaConectar.disabled = !podeConectar;
    cfgWaConectar.textContent = whatsapp.estado === "conectando" ? "Conectando…" :
      whatsapp.estado === "reconectando" ? "Reconectar Agora" :
      whatsapp.estado === "pareamento" || whatsapp.qr ? "Aguardando leitura do QR" :
      whatsapp.estado === "conectado" ? "WhatsApp conectado" :
      "Conectar / Exibir QR Code";
  }

  const podeDesconectar = !ocupado && ["conectado", "pareamento", "conectando", "reconectando"].includes(whatsapp.estado);
  if (cfgWaDesconectar) cfgWaDesconectar.disabled = !podeDesconectar;
}

function indisponivel() {
  versao++;
  if (cfgWaFigura) cfgWaFigura.hidden = true;
  cfgWaImagem?.removeAttribute("src");
  bvFigura.hidden = true;
  bvImagem.removeAttribute("src");
  bvConectar.disabled = pausa.disabled = true;
  if (cfgWaConectar) cfgWaConectar.disabled = true;
  if (cfgWaPausa) cfgWaPausa.disabled = true;
  if (cfgWaDesconectar) cfgWaDesconectar.disabled = true;
  document.querySelector("#cfgWaEstado").textContent = "Sem conexão local";
  document.querySelector("#cfgWaMensagem").textContent = "Servidor local indisponível";
  document.querySelector("#cfgWaNumero").textContent = "—";
  document.querySelector("#cfgWaLeitura").textContent = "Offline";
  document.querySelector("#cfgGeminiEstado").textContent = "Sem conexão local";
  document.querySelector("#cfgPrinterEstado").textContent = "Sem conexão local";
  document.querySelector("#sbWaText").textContent = "WhatsApp: Sem conexão";
  if (sbWaBtn) sbWaBtn.title = "Sem conexão local. Clique para abrir Configurações de WhatsApp.";
  document.querySelector("#sbGeminiText").textContent = "IA Gemini: Sem conexão";
  if (sbGeminiBtn) sbGeminiBtn.title = "Sem conexão local. Clique para abrir Configurações de IA (Gemini).";
  document.querySelector("#sbPrinterText").textContent = "Impressora: Sem conexão";
  if (sbPrinterBtn) sbPrinterBtn.title = "Sem conexão local. Clique para abrir Configurações de Impressora.";
  document.querySelector("#sbPassiveText").textContent = "Servidor offline";
  document.querySelector("#bvWaStatus").textContent = "Sem conexão local";
  aplicarDot(document.querySelector("#sbWaDot"), "danger");
  aplicarDot(document.querySelector("#sbGeminiDot"), "danger");
  aplicarDot(document.querySelector("#sbPrinterDot"), "danger");
  aplicarDot(document.querySelector("#cfgWaDot"), "danger");
  aplicarDot(document.querySelector("#cfgGeminiDot"), "danger");
  aplicarDot(document.querySelector("#cfgPrinterDot"), "danger");
  aplicarDot(document.querySelector("#bvWaDot"), "danger");
}

function rotuloRigorIa(nivel) {
  if (nivel === "muito_liberal") return "Muito liberal";
  if (nivel === "rigoroso") return "Rigoroso";
  return "Equilibrado";
}

async function atualizarConfigInfo() {
  try {
    const cfg = await fetchJson("configuracao");
    larguraAtual = cfg.largura_mm === 80 ? 80 : 58;
    const nome = cfg.nome_loja || "BalcãoOS";
    document.querySelector("#topStoreName").textContent = nome;
    const modelo = cfg.gemini_modelo || "Desativado";
    document.querySelector("#cfgGeminiInfo").textContent =
      "Modelo: " + modelo + " | Debounce: " + cfg.debounce_s + "s | Rigor: " + rotuloRigorIa(cfg.ia_nivel_rigor);
    const destino = cfg.transporte === "simulador" ? "Simulador local" : (cfg.destino || "Não configurado");
    document.querySelector("#cfgPrinterInfo").textContent =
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
    aplicarDot(document.querySelector("#cfgWaDot"), waNivel);
    aplicarDot(document.querySelector("#bvWaDot"), waNivel);

    const gemNivel = nivelGemini(gemini.estado);
    const gemCurto = gemini.estado === "pronto" ? "Ativa" :
      gemini.estado === "analisando" ? "Analisando" :
      gemini.estado === "espera" ? "Aguardando" :
      gemini.estado === "revisao" ? "Revisão" :
      "Inativa";
    document.querySelector("#cfgGeminiEstado").textContent = gemini.mensagem;
    document.querySelector("#sbGeminiText").textContent = "IA Gemini: " + gemCurto;
    if (sbGeminiBtn) {
      sbGeminiBtn.title = "IA Gemini: " + gemCurto + " · " + gemini.mensagem + " (clique para configurar)";
    }
    aplicarDot(document.querySelector("#sbGeminiDot"), gemNivel);
    aplicarDot(document.querySelector("#cfgGeminiDot"), gemNivel);

    const impEstado = estados[impressora.estado] ?? impressora.estado;
    const impNivel = nivelImpressora(impressora.estado);
    const impResumo = [
      impressora.transporte.toUpperCase(),
      impEstado,
      impressora.erro
    ].filter(Boolean).join(" · ");
    document.querySelector("#cfgPrinterEstado").textContent = impResumo;
    document.querySelector("#sbPrinterText").textContent =
      "Impressora: " + larguraAtual + "mm (" + impressora.transporte.toUpperCase() + ")";
    if (sbPrinterBtn) {
      sbPrinterBtn.title = "Impressora: " + impResumo + " (clique para configurar)";
    }
    aplicarDot(document.querySelector("#sbPrinterDot"), impNivel);
    aplicarDot(document.querySelector("#cfgPrinterDot"), impNivel);

    sincronizarBotoesWhatsapp(whatsapp);

    if (whatsapp.qr) {
      const qrUrl = "/api/whatsapp/qr?t=" + Date.now();
      if (cfgWaFigura && cfgWaImagem) {
        cfgWaFigura.hidden = false;
        cfgWaImagem.src = qrUrl;
      }
      bvFigura.hidden = false;
      bvImagem.src = qrUrl;
    } else {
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

async function executarWhatsapp(rota, method, dados, acaoLog, destinoAviso = cfgWaAviso) {
  ocupado = true;
  bvConectar.disabled = pausa.disabled = true;
  if (cfgWaConectar) cfgWaConectar.disabled = true;
  if (cfgWaPausa) cfgWaPausa.disabled = true;
  if (cfgWaDesconectar) cfgWaDesconectar.disabled = true;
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
    const emWaConfig = !document.querySelector("#screen-config")?.hidden &&
      !document.querySelector('[data-cfg-section="whatsapp"]')?.hidden;
    if (destinoAviso === cfgWaAviso && !emWaConfig) {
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
cfgWaPausa?.addEventListener("click", () => {
  const proxima = !pausada;
  void executarWhatsapp("pausa", "PUT", { pausada: proxima }, proxima ? "Leitura passiva pausada." : "Leitura passiva retomada.", cfgWaAviso);
});
cfgWaDesconectar?.addEventListener("click", () => confirmarDesconexao(cfgWaAviso));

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
eventos.addEventListener("pedidos.limpos", ev => {
  const dados = lerPayload(ev);
  const removidos = Number(dados?.removidos ?? 0);
  registrarLog(
    "INFO",
    Number.isFinite(removidos) && removidos > 0
      ? "Limpeza de pedidos concluída (" + removidos + " removido" + (removidos === 1 ? "" : "s") + ")."
      : "Limpeza de pedidos concluída."
  );
});
eventos.addEventListener("configuracao.atualizada", () => {
  registrarLog("INFO", "Configuração local atualizada.");
  void atualizarConfigInfo();
  void atualizar();
});

void atualizarConfigInfo().finally(() => { void atualizar(); });
