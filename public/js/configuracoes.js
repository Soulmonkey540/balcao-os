import { aplicarTema, avisar, eventos, fetchJson, lerTema, limparLog, mostrarTela, registrarLog } from "./api.js";
import { carregarLista, renderizarPrevia } from "./impressao.js";

const formulario = document.querySelector("#configuracao");
const campos = formulario.elements;
const grupo = document.querySelector("#cfgFieldset");
const btnSalvar = document.querySelector("#btnCfgSalvar");
const aviso = document.querySelector("#cfgStatus");
const saveBar = document.querySelector("#cfgSaveBar");
const themeSelect = document.querySelector("#cfgTheme");
const btnCfgTestGemini = document.querySelector("#btnCfgTestGemini");
const cfgGeminiTestStatus = document.querySelector("#cfgGeminiTestStatus");
const btnCfgGerarRegrasIa = document.querySelector("#btnCfgGerarRegrasIa");
const btnCfgRestaurarMolde = document.querySelector("#btnCfgRestaurarMolde");
const cfgRegrasStatus = document.querySelector("#cfgRegrasStatus");

const btnCheckUpdate = document.querySelector("#btnCheckUpdate");
const btnApplyUpdate = document.querySelector("#btnApplyUpdate");
const btnClearLog = document.querySelector("#btnClearLog");
const updAtual = document.querySelector("#updAtual");
const updDisponivel = document.querySelector("#updDisponivel");
const updMeta = document.querySelector("#updMeta");
const updStatus = document.querySelector("#updStatus");
const updReleaseLink = document.querySelector("#updReleaseLink");

const bvNomeLoja = document.querySelector("#bvNomeLoja");
const bvGeminiChave = document.querySelector("#bvGeminiChave");
const bvGeminiModelo = document.querySelector("#bvGeminiModelo");
const bvTestarGemini = document.querySelector("#bvTestarGemini");
const bvGeminiStatus = document.querySelector("#bvGeminiStatus");
const bvTransporte = document.querySelector("#bvTransporte");
const bvLargura = document.querySelector("#bvLargura");
const bvDestino = document.querySelector("#bvDestino");
const bvTestarImpressora = document.querySelector("#bvTestarImpressora");
const bvImpressoraStatus = document.querySelector("#bvImpressoraStatus");
const bvTicketPreview = document.querySelector("#bvTicketPreview");
const bvConcluir = document.querySelector("#bvConcluir");
const bvErro = document.querySelector("#bvErro");

let anterior = {};
let moldeRegrasPadrao = "";
let regrasForcadoEditado = false;
let infoAtualizacao = null;
let chaveTesteBv = null;
let onboardingCarregado = false;
let carregada = false;

function ativarCategoria(cat) {
  for (const btn of document.querySelectorAll("[data-cfg-cat]")) {
    btn.classList.toggle("active", btn.dataset.cfgCat === cat);
  }
  for (const sec of document.querySelectorAll("[data-cfg-section]")) {
    sec.hidden = sec.dataset.cfgSection !== cat;
  }
  saveBar.hidden = cat === "sistema" || cat === "whatsapp";
}

export function abrirConfiguracao(cat = "geral") {
  mostrarTela("config");
  ativarCategoria(cat);
}

for (const btn of document.querySelectorAll("[data-cfg-cat]")) {
  btn.addEventListener("click", () => ativarCategoria(btn.dataset.cfgCat));
}

function atualizarDestino(selectEl, inputEl) {
  const transporte = selectEl.value;
  inputEl.disabled = transporte === "simulador";
  inputEl.required = !inputEl.disabled;
  inputEl.placeholder = transporte === "usb" ? "\\\\localhost\\NomeCompartilhado"
    : transporte === "tcp" ? "Endereço IPv4 local (ex: 192.168.0.50)"
    : "Sem impressora física";
}

function valoresFormulario() {
  const dados = {
    nome_loja: campos.nome_loja.value.trim(),
    cabecalho: campos.cabecalho.value,
    rodape: campos.rodape.value,
    modo_impressao: campos.modo_impressao.value,
    som_alerta: Number(campos.som_alerta.checked),
    transporte: campos.transporte.value,
    destino: campos.transporte.value === "simulador" ? "" : campos.destino.value.trim(),
    largura_mm: Number(campos.largura_mm.value),
    codificacao: campos.codificacao.value,
    corte: Number(campos.corte.checked),
    debounce_s: Number(campos.debounce_s.value),
    contexto_limite: Number(campos.contexto_limite.value),
    timeout_h: Number(campos.timeout_h.value),
    gemini_modelo: campos.gemini_modelo.value.trim(),
    cardapio_regras: campos.cardapio_regras.value,
    incluir_catalogo: Number(campos.incluir_catalogo.checked)
  };
  const chave = campos.gemini_chave.value.trim();
  if (chave) dados.gemini_chave = chave;
  return dados;
}

function formularioEditado() {
  if (!carregada) return false;
  if (regrasForcadoEditado) return true;
  const atuais = valoresFormulario();
  return Object.entries(atuais).some(([nome, valor]) => valor !== anterior[nome]);
}

function sincronizarBotaoSalvar() {
  btnSalvar.disabled = !carregada || grupo.disabled || !formularioEditado();
}

function aplicarNaTela(cfg) {
  anterior = cfg;
  moldeRegrasPadrao = typeof cfg.molde_regras_padrao === "string" ? cfg.molde_regras_padrao : "";
  regrasForcadoEditado = false;
  document.querySelector("#chave-atual").textContent = cfg.chave_configurada
    ? "Chave salva no servidor. Deixe em branco para mantê-la."
    : "Chave ainda não configurada.";
  for (const campo of campos) {
    if (!campo.name) continue;
    if (campo.name === "gemini_chave") {
      campo.value = "";
      continue;
    }
    if (campo.type === "checkbox") campo.checked = Boolean(cfg[campo.name]);
    else campo.value = cfg[campo.name] ?? "";
  }
  atualizarDestino(campos.transporte, campos.destino);
  themeSelect.value = lerTema();
  sincronizarBotaoSalvar();
}

function popularBoasVindas(cfg) {
  if (onboardingCarregado) return;
  onboardingCarregado = true;
  bvNomeLoja.value = cfg.nome_loja ?? "";
  bvGeminiChave.value = "";
  bvGeminiModelo.value = cfg.gemini_modelo ?? "";
  bvTransporte.value = cfg.transporte ?? "simulador";
  bvLargura.value = String(cfg.largura_mm === 80 ? 80 : 58);
  bvDestino.value = cfg.destino ?? "";
  atualizarDestino(bvTransporte, bvDestino);
}

async function configurar(salvar) {
  if (salvar && !carregada) return;
  let mudancas = [];
  if (salvar) {
    const atuais = valoresFormulario();
    mudancas = Object.entries(atuais).filter(([nome, valor]) =>
      valor !== anterior[nome] || (nome === "cardapio_regras" && regrasForcadoEditado)
    );
    if (!mudancas.length) {
      avisar(aviso, "Nenhuma alteração para salvar.");
      return;
    }
  }
  grupo.disabled = true;
  btnSalvar.disabled = true;
  try {
    const cfg = await fetchJson("configuracao", salvar ? {
      method: "PATCH",
      body: Object.fromEntries(mudancas)
    } : {});
    aplicarNaTela(cfg);
    carregada = true;
    if (!salvar && !cfg.onboarding_concluido) {
      popularBoasVindas(cfg);
      mostrarTela("boas-vindas");
    } else if (!salvar && window.location.hash === "#config-ia") {
      abrirConfiguracao("ia");
    }
    avisar(aviso, salvar ? "Configurações salvas no SQLite local." : "");
    if (salvar) registrarLog("INFO", "Configurações atualizadas pelo operador.");
  } catch (erro) {
    avisar(aviso, salvar
      ? (erro.message || "Não foi possível salvar. Confira os campos informados.")
      : "Não foi possível carregar a configuração. Recarregue a página.", "error");
    if (!salvar) return;
  } finally {
    grupo.disabled = !carregada;
    sincronizarBotaoSalvar();
  }
}

campos.transporte.addEventListener("change", () => {
  campos.destino.value = campos.transporte.value === anterior.transporte ? (anterior.destino ?? "") : "";
  atualizarDestino(campos.transporte, campos.destino);
});

bvTransporte.addEventListener("change", () => {
  bvDestino.value = bvTransporte.value === anterior.transporte ? (anterior.destino ?? "") : "";
  atualizarDestino(bvTransporte, bvDestino);
});

themeSelect.addEventListener("change", () => {
  aplicarTema(themeSelect.value);
});

formulario.addEventListener("invalid", evento => {
  const sec = evento.target.closest?.("[data-cfg-section]");
  if (sec?.dataset.cfgSection) ativarCategoria(sec.dataset.cfgSection);
}, true);

formulario.addEventListener("input", sincronizarBotaoSalvar);
formulario.addEventListener("change", sincronizarBotaoSalvar);

formulario.addEventListener("submit", evento => {
  evento.preventDefault();
  void configurar(true);
});

function confirmarSubstituicaoRegras(acao) {
  const atual = campos.cardapio_regras.value.trim();
  const molde = moldeRegrasPadrao.trim();
  if (!atual || (molde && atual === molde)) return true;
  return confirm("O campo já tem texto personalizado. Deseja substituir por " + acao + "?");
}

btnCfgRestaurarMolde.addEventListener("click", () => {
  if (!carregada) return;
  if (!moldeRegrasPadrao) {
    avisar(cfgRegrasStatus, "Molde padrão indisponível. Recarregue a página.", "warn");
    return;
  }
  if (!confirmarSubstituicaoRegras("o molde padrão")) return;
  campos.cardapio_regras.value = moldeRegrasPadrao;
  regrasForcadoEditado = true;
  sincronizarBotaoSalvar();
  avisar(cfgRegrasStatus, "Molde padrão aplicado. Clique em Salvar Configurações para gravar.");
  campos.cardapio_regras.focus();
});

btnCfgGerarRegrasIa.addEventListener("click", async () => {
  if (!carregada || btnCfgGerarRegrasIa.disabled) return;
  if (!confirmarSubstituicaoRegras("o rascunho gerado pela IA")) return;
  const textoOriginal = btnCfgGerarRegrasIa.textContent;
  btnCfgGerarRegrasIa.disabled = true;
  btnCfgRestaurarMolde.disabled = true;
  btnCfgGerarRegrasIa.textContent = "Gerando com IA…";
  avisar(cfgRegrasStatus, "Consultando o Estoque ativo e gerando rascunho com o Gemini…");
  const corpo = {};
  const nomeLoja = campos.nome_loja.value.trim();
  const chave = campos.gemini_chave.value.trim();
  const modelo = campos.gemini_modelo.value.trim();
  if (nomeLoja) corpo.nome_loja = nomeLoja;
  if (chave) corpo.gemini_chave = chave;
  if (modelo) corpo.gemini_modelo = modelo;
  try {
    const res = await fetchJson("configuracoes/sugerir-regras", {
      method: "POST",
      body: corpo,
      signal: AbortSignal.timeout(35000)
    });
    if (!res?.texto || typeof res.texto !== "string") {
      throw new Error("A IA não retornou um texto válido.");
    }
    campos.cardapio_regras.value = res.texto;
    regrasForcadoEditado = true;
    sincronizarBotaoSalvar();
    const lidos = Number(res.produtos_lidos ?? 0);
    avisar(cfgRegrasStatus, "Rascunho gerado com " + lidos + " produto(s) ativo(s). Revise e clique em Salvar Configurações.");
    registrarLog("INFO", "Rascunho de regras gerado pela IA (" + lidos + " produtos lidos).");
    campos.cardapio_regras.focus();
  } catch (erro) {
    avisar(cfgRegrasStatus, erro.message || "Falha ao gerar regras com IA.", "error");
    registrarLog("WARN", "Geração de regras com IA falhou.");
  } finally {
    btnCfgGerarRegrasIa.disabled = false;
    btnCfgRestaurarMolde.disabled = false;
    btnCfgGerarRegrasIa.textContent = textoOriginal;
  }
});

async function testarGemini(inputChave, inputModelo, statusEl, botao) {
  botao.disabled = true;
  avisar(statusEl, "Testando chave no Google AI Studio…");
  const corpo = {};
  const chave = inputChave.value.trim();
  const modelo = inputModelo.value.trim();
  if (chave) corpo.gemini_chave = chave;
  corpo.gemini_modelo = modelo;
  try {
    const res = await fetchJson("gemini/teste", {
      method: "POST",
      body: corpo,
      signal: AbortSignal.timeout(25000)
    });
    const extra = chave ? " Lembre-se de salvar para gravar a chave." : "";
    avisar(statusEl, "Chave válida · " + res.modelo + " (" + res.latencia_ms + " ms)." + extra);
    registrarLog("INFO", "Teste Gemini OK (" + res.modelo + ", " + res.latencia_ms + "ms).");
  } catch (erro) {
    avisar(statusEl, erro.message || "Falha ao testar a chave do Gemini.", "error");
    registrarLog("WARN", "Teste Gemini falhou.");
  } finally {
    botao.disabled = false;
  }
}

btnCfgTestGemini.addEventListener("click", () => {
  void testarGemini(campos.gemini_chave, campos.gemini_modelo, cfgGeminiTestStatus, btnCfgTestGemini);
});

bvTestarGemini.addEventListener("click", () => {
  void testarGemini(bvGeminiChave, bvGeminiModelo, bvGeminiStatus, bvTestarGemini);
});

bvTestarImpressora.addEventListener("click", async () => {
  bvTestarImpressora.disabled = true;
  const transporte = bvTransporte.value;
  const destino = transporte === "simulador" ? "" : bvDestino.value.trim();
  if (transporte !== "simulador" && !destino) {
    avisar(bvImpressoraStatus, "Informe o destino da impressora ou escolha Simulador.", "warn");
    bvDestino.focus();
    bvTestarImpressora.disabled = false;
    return;
  }
  avisar(bvImpressoraStatus, "Preparando cupom de teste…");
  try {
    const largura_mm = Number(bvLargura.value);
    const patch = {};
    if (transporte !== anterior.transporte || destino !== (anterior.destino ?? "")) {
      patch.transporte = transporte;
      patch.destino = destino;
    }
    if (largura_mm !== anterior.largura_mm) patch.largura_mm = largura_mm;
    if (Object.keys(patch).length) {
      const cfg = await fetchJson("configuracao", { method: "PATCH", body: patch });
      aplicarNaTela(cfg);
    }
    chaveTesteBv ??= crypto.randomUUID();
    const { ticket_id } = await fetchJson("impressora/teste", {
      method: "POST",
      body: { chave_operacao: chaveTesteBv },
      signal: AbortSignal.timeout(15000)
    });
    chaveTesteBv = null;
    avisar(bvImpressoraStatus, "Cupom de teste #" + ticket_id + " enviado.");
    const ticket = await carregarLista(ticket_id, false);
    if (ticket) {
      bvTicketPreview.hidden = false;
      renderizarPrevia(bvTicketPreview, ticket);
    }
  } catch (erro) {
    if (erro?.definitiva) chaveTesteBv = null;
    avisar(bvImpressoraStatus, erro.message || "Falha ao testar a impressora.", "error");
  } finally {
    bvTestarImpressora.disabled = false;
  }
});

bvConcluir.addEventListener("click", async () => {
  bvConcluir.disabled = true;
  avisar(bvErro, "");
  const transporte = bvTransporte.value;
  const destino = transporte === "simulador" ? "" : bvDestino.value.trim();
  if (transporte !== "simulador" && !destino) {
    avisar(bvErro, "Informe o destino da impressora ou escolha Simulador.", "warn");
    bvDestino.focus();
    bvConcluir.disabled = false;
    return;
  }
  const patch = {
    nome_loja: bvNomeLoja.value.trim(),
    transporte,
    destino,
    largura_mm: Number(bvLargura.value),
    onboarding_concluido: true
  };
  const modelo = bvGeminiModelo.value.trim();
  if (modelo !== (anterior.gemini_modelo ?? "")) patch.gemini_modelo = modelo;
  const chave = bvGeminiChave.value.trim();
  if (chave) patch.gemini_chave = chave;
  try {
    const cfg = await fetchJson("configuracao", { method: "PATCH", body: patch });
    bvGeminiChave.value = "";
    aplicarNaTela(cfg);
    mostrarTela("pedidos");
    registrarLog("INFO", "Configuração inicial concluída.");
  } catch (erro) {
    avisar(bvErro, erro.message || "Confira os dados antes de concluir.", "error");
  } finally {
    bvConcluir.disabled = false;
  }
});

function formatarTamanho(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) return "";
  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
}

function linkHttpsSeguro(url) {
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

btnClearLog?.addEventListener("click", () => {
  limparLog();
});

btnCheckUpdate.addEventListener("click", async () => {
  btnCheckUpdate.disabled = true;
  btnApplyUpdate.hidden = true;
  updReleaseLink.hidden = true;
  avisar(updStatus, "Verificando atualizações…");
  try {
    const info = await fetchJson("atualizacao", { signal: AbortSignal.timeout(20000) });
    infoAtualizacao = info;
    updAtual.textContent = info.versao_atual || "—";
    updDisponivel.textContent = info.versao_disponivel || "—";
    const meta = [];
    if (info.asset_nome) meta.push(info.asset_nome);
    if (info.tamanho_bytes !== null) meta.push(formatarTamanho(info.tamanho_bytes));
    if (info.publicada_em) {
      const data = new Date(info.publicada_em);
      if (!Number.isNaN(data.getTime())) meta.push(data.toLocaleDateString("pt-BR"));
    }
    updMeta.textContent = meta.join(" · ");
    const releaseHref = linkHttpsSeguro(info.url_release);
    if (releaseHref) {
      updReleaseLink.href = releaseHref;
      updReleaseLink.hidden = false;
    }
    if (info.disponivel && info.asset_url) {
      btnApplyUpdate.hidden = false;
      avisar(updStatus, "Nova versão " + info.versao_disponivel + " pronta para instalação.");
    } else if (info.disponivel) {
      avisar(updStatus, "Nova versão publicada sem pacote Windows x64 disponível.", "warn");
    } else {
      avisar(updStatus, "Você já está na versão mais recente.");
    }
  } catch (erro) {
    infoAtualizacao = null;
    avisar(updStatus, erro.message || "Não foi possível verificar atualizações (verifique a internet).", "error");
  } finally {
    btnCheckUpdate.disabled = false;
  }
});

async function aguardarReinicio(destino) {
  const limite = Date.now() + 180000;
  let caiu = false;
  while (Date.now() < limite) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    try {
      const status = await fetchJson("status", { cache: "no-store", signal: AbortSignal.timeout(2000) });
      if (status.versao_atual === destino) {
        avisar(updStatus, "Servidor reiniciado! Recarregando…");
        window.location.reload();
        return;
      }
      if (caiu) break;
    } catch {
      caiu = true;
      avisar(updStatus, "Aplicando atualização e reiniciando o serviço local…");
    }
  }
  throw new Error("O servidor não confirmou a versão " + destino + ". Consulte data/logs/atualizacao.log.");
}

btnApplyUpdate.addEventListener("click", async () => {
  if (!infoAtualizacao?.disponivel) return;
  if (!confirm("Criar backup e atualizar para a versão " + infoAtualizacao.versao_disponivel + "? O BalcãoOS será reiniciado.")) {
    return;
  }
  btnApplyUpdate.disabled = true;
  btnCheckUpdate.disabled = true;
  avisar(updStatus, "Baixando pacote e criando backup do banco…");
  try {
    const res = await fetchJson("atualizacao/aplicar", {
      method: "POST",
      body: {},
      signal: AbortSignal.timeout(150000)
    });
    avisar(updStatus, "Atualização iniciada para " + res.versao_destino + ". Aguardando reinício…");
    registrarLog("INFO", "Atualização iniciada para v" + res.versao_destino + ".");
    await aguardarReinicio(res.versao_destino);
  } catch (erro) {
    avisar(updStatus, erro.message || "Falha ao iniciar a atualização.", "error");
    btnApplyUpdate.disabled = false;
    btnCheckUpdate.disabled = false;
  }
});

eventos.addEventListener("configuracao.atualizada", async () => {
  if (!carregada || grupo.disabled) return;
  try {
    const cfg = await fetchJson("configuracao");
    if (!carregada || grupo.disabled || formularioEditado()) return;
    aplicarNaTela(cfg);
  } catch {
    // Mantém valores atuais.
  }
});

window.addEventListener("storage", () => {
  themeSelect.value = lerTema();
});

ativarCategoria("geral");
void configurar(false);
