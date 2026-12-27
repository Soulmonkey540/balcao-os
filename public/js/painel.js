import { avisar, eventos, fetchJson, mostrarTela, registrarLog } from "./api.js";
import { estados } from "./impressao.js";

const conectar = document.querySelector("#conectar");
const bvConectar = document.querySelector("#bvConectarWa");
const pausa = document.querySelector("#pausa");
const connPausa = document.querySelector("#connPausa");
const aviso = document.querySelector("#aviso-leitura");
const bvAviso = document.querySelector("#bvErro");
const figura = document.querySelector("#pareamento");
const imagem = figura.querySelector("img");
const bvFigura = document.querySelector("#bvPareamento");
const bvImagem = document.querySelector("#bvQrImg");
const btnConnTestGemini = document.querySelector("#btnConnTestGemini");
const avisoGeminiConn = document.querySelector("#aviso-gemini-conn");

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

function indisponivel() {
  versao++;
  figura.hidden = true;
  imagem.removeAttribute("src");
  bvFigura.hidden = true;
  bvImagem.removeAttribute("src");
  conectar.disabled = bvConectar.disabled = pausa.disabled = connPausa.disabled = true;
  document.querySelector("#whatsapp").textContent = "Sem conexão local";
  document.querySelector("#gemini").textContent = "Sem conexão local";
  document.querySelector("#impressora").textContent = "Sem conexão local";
  document.querySelector("#sbWaText").textContent = "WhatsApp: Sem conexão";
  document.querySelector("#sbGeminiText").textContent = "IA Gemini: Sem conexão";
  document.querySelector("#sbPrinterText").textContent = "Impressora: Sem conexão";
  document.querySelector("#sbPassiveText").textContent = "Servidor offline";
  document.querySelector("#bvWaStatus").textContent = "Sem conexão local";
  aplicarDot(document.querySelector("#sbWaDot"), "danger");
  aplicarDot(document.querySelector("#sbGeminiDot"), "danger");
  aplicarDot(document.querySelector("#sbPrinterDot"), "danger");
  aplicarDot(document.querySelector("#connWaDot"), "danger");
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
    pausada = Boolean(dados.pausada);

    const waTexto = (pausada ? "Leitura pausada · " : "") + whatsapp.mensagem;
    const waNivel = nivelWhatsapp(whatsapp.estado, pausada);
    document.querySelector("#whatsapp").textContent = waTexto;
    document.querySelector("#bvWaStatus").textContent = waTexto;
    document.querySelector("#sbWaText").textContent = "WhatsApp: " + (
      pausada ? "Pausado" :
      whatsapp.estado === "conectado" ? "Conectado" :
      whatsapp.estado === "pareamento" || whatsapp.qr ? "Aguardando QR" :
      whatsapp.estado === "conectando" ? "Conectando…" :
      whatsapp.estado === "reconectando" ? "Reconectando…" :
      whatsapp.estado === "falha" ? "Falha" :
      whatsapp.estado === "indisponivel" ? "Indisponível" :
      "Desconectado"
    );
    document.querySelector("#sbPassiveText").textContent = pausada ? "Leitura passiva: Pausada" : "Leitura passiva: Ativa";
    aplicarDot(document.querySelector("#sbWaDot"), waNivel);
    aplicarDot(document.querySelector("#connWaDot"), waNivel);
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

    const rotuloPausa = pausada ? "Retomar Leitura" : "Pausar Leitura";
    pausa.textContent = rotuloPausa;
    connPausa.textContent = rotuloPausa;
    pausa.disabled = connPausa.disabled = ocupado;
    const podeConectar = !ocupado && ["desconectado", "falha"].includes(whatsapp.estado);
    conectar.disabled = bvConectar.disabled = !podeConectar;

    if (whatsapp.qr) {
      const qrUrl = "/api/whatsapp/qr?t=" + Date.now();
      figura.hidden = false;
      imagem.src = qrUrl;
      bvFigura.hidden = false;
      bvImagem.src = qrUrl;
    } else {
      figura.hidden = true;
      imagem.removeAttribute("src");
      bvFigura.hidden = true;
      bvImagem.removeAttribute("src");
    }
  } catch {
    if (atual === versao) indisponivel();
  }
}

async function executarWhatsapp(rota, method, dados, acaoLog, destinoAviso = aviso) {
  ocupado = true;
  conectar.disabled = bvConectar.disabled = pausa.disabled = connPausa.disabled = true;
  avisar(destinoAviso, "");
  try {
    await fetchJson("whatsapp/" + rota, {
      method,
      body: dados,
      signal: AbortSignal.timeout(10000)
    });
    registrarLog("INFO", acaoLog);
  } catch {
    avisar(destinoAviso, "Ação sem confirmação. Confira o estado da leitura.", "error");
  } finally {
    ocupado = false;
    void atualizar();
  }
}

conectar.addEventListener("click", () => {
  void executarWhatsapp("conectar", "POST", {}, "Pareamento QR solicitado.");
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
