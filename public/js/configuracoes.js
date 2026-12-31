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
const cfgIaNivelRigor = document.querySelector("#cfgIaNivelRigor");
const cfgIaRigorDesc = document.querySelector("#cfgIaRigorDesc");

const cfgLimpezaAutoSelect = document.querySelector("#cfgLimpezaAutoSelect");
const cfgLimpezaAutoCustomWrap = document.querySelector("#cfgLimpezaAutoCustomWrap");
const cfgLimpezaAutoDias = document.querySelector("#cfgLimpezaAutoDias");
const cfgLimpezaManualCriterio = document.querySelector("#cfgLimpezaManualCriterio");
const cfgLimpezaManualCustomWrap = document.querySelector("#cfgLimpezaManualCustomWrap");
const cfgLimpezaManualDias = document.querySelector("#cfgLimpezaManualDias");
const cfgLimpezaIncluirAprovacaoWrap = document.querySelector("#cfgLimpezaIncluirAprovacaoWrap");
const cfgLimpezaIncluirAprovacao = document.querySelector("#cfgLimpezaIncluirAprovacao");
const btnLimpezaPrevia = document.querySelector("#btnLimpezaPrevia");
const btnLimpezaExecutar = document.querySelector("#btnLimpezaExecutar");
const btnLimpezaCancelar = document.querySelector("#btnLimpezaCancelar");
const cfgLimpezaPreviaBox = document.querySelector("#cfgLimpezaPreviaBox");
const cfgLimpezaPreviaTitulo = document.querySelector("#cfgLimpezaPreviaTitulo");
const cfgLimpezaPreviaResumo = document.querySelector("#cfgLimpezaPreviaResumo");
const cfgLimpezaPreviaNota = document.querySelector("#cfgLimpezaPreviaNota");
const cfgLimpezaStatus = document.querySelector("#cfgLimpezaStatus");

const PRESETS_LIMPEZA_AUTO = new Set([0, 7, 15, 30, 60, 90]);
const DESCRICOES_RIGOR_IA = {
  muito_liberal: "Registra o pedido assim que o cliente mencionar itens ou demonstrar intenção clara de pedido, mesmo antes de confirmação formal do atendente. Útil para agilizar a fila com aprovação manual no balcão.",
  equilibrado: "Padrão recomendado: exige itens claros na conversa acompanhados de uma resposta positiva curta do atendente (ex.: \"ok\", \"anotado\", \"beleza\", \"já separo\").",
  rigoroso: "Registra o pedido somente quando o atendente confirmar explicitamente o fechamento do pedido na conversa. Reduz falsos positivos em atendimentos consultivos."
};

const btnCheckUpdate = document.querySelector("#btnCheckUpdate");
const btnApplyUpdate = document.querySelector("#btnApplyUpdate");
const btnClearLog = document.querySelector("#btnClearLog");
const updAtual = document.querySelector("#updAtual");
const updDisponivel = document.querySelector("#updDisponivel");
const updMeta = document.querySelector("#updMeta");
const updStatus = document.querySelector("#updStatus");
const updReleaseLink = document.querySelector("#updReleaseLink");

const diagRelogioDot = document.querySelector("#diagRelogioDot");
const diagRelogioEstado = document.querySelector("#diagRelogioEstado");
const diagRelogioDetalhe = document.querySelector("#diagRelogioDetalhe");
const diagCmosAlerta = document.querySelector("#diagCmosAlerta");
const diagLogResumo = document.querySelector("#diagLogResumo");
const btnCheckClock = document.querySelector("#btnCheckClock");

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
let previaLimpeza = null;
let versaoPreviaLimpeza = 0;
let limpezaEmAndamento = false;
let versaoDiagnostico = 0;

function normalizarNivelRigor(valor) {
  return Object.prototype.hasOwnProperty.call(DESCRICOES_RIGOR_IA, valor) ? valor : "equilibrado";
}

function atualizarDescricaoRigor() {
  if (!cfgIaNivelRigor || !cfgIaRigorDesc) return;
  const nivel = normalizarNivelRigor(cfgIaNivelRigor.value);
  cfgIaRigorDesc.textContent = DESCRICOES_RIGOR_IA[nivel];
}

function normalizarDiasLimpezaAuto(valor) {
  const num = Number(valor);
  if (!Number.isInteger(num) || num < 0 || num > 3650) return 0;
  return num;
}

function normalizarLinhasExtras(valor) {
  const num = Number(valor);
  if (!Number.isInteger(num) || num < 0 || num > 12) return 0;
  return num;
}

function lerLinhasExtrasFormulario() {
  const campo = campos.linhas_extras;
  if (!campo) return 0;
  const bruto = campo.value.trim();
  if (bruto === "") return NaN;
  return Number(bruto);
}

function aplicarDotDiag(nivel) {
  if (!diagRelogioDot) return;
  diagRelogioDot.classList.remove("dot-ok", "dot-warn", "dot-danger");
  diagRelogioDot.classList.add(nivel === "ok" ? "dot-ok" : nivel === "danger" ? "dot-danger" : "dot-warn");
}

function formatarKb(bytes) {
  const valor = Number(bytes);
  if (!Number.isFinite(valor) || valor < 0) return "0,0 KB";
  return (valor / 1024).toFixed(1).replace(".", ",") + " KB";
}

function renderizarDiagnostico(dados) {
  const relogio = dados?.relogio;
  if (relogio && diagRelogioEstado && diagRelogioDetalhe) {
    if (relogio.estado === "ok") {
      aplicarDotDiag("ok");
      diagRelogioEstado.textContent = "Relógio sincronizado";
    } else if (relogio.estado === "desajustado") {
      aplicarDotDiag("danger");
      diagRelogioEstado.textContent = "Relógio desajustado";
    } else {
      aplicarDotDiag("warn");
      diagRelogioEstado.textContent = "Verificação indisponível";
    }

    const partes = [];
    if (typeof relogio.diferenca_minutos === "number" && Number.isFinite(relogio.diferenca_minutos) && relogio.estado !== "indisponivel") {
      const min = Math.abs(relogio.diferenca_minutos);
      partes.push("Diferença: " + min + (min === 1 ? " minuto" : " minutos"));
    }
    if (relogio.mensagem) partes.push(relogio.mensagem);
    diagRelogioDetalhe.textContent = partes.join(" · ");

    if (diagCmosAlerta) {
      diagCmosAlerta.hidden = !relogio.alerta_cmos;
    }
  }

  const logs = dados?.logs;
  if (logs && diagLogResumo) {
    const arquivo = logs.arquivo || "balcao.log";
    const tamanho = formatarKb(logs.tamanho_bytes ?? 0);
    const limiteKb = Math.round((Number(logs.limite_bytes ?? 1048576)) / 1024) + " KB";
    const rotacionados = Number(logs.arquivos_rotacionados ?? 0);
    diagLogResumo.textContent = arquivo + ": " + tamanho + " / " + limiteKb + " · " +
      rotacionados + (rotacionados === 1 ? " arquivo rotacionado" : " arquivos rotacionados");
  }
}

async function carregarDiagnostico(forcarRelogio = false) {
  const atual = ++versaoDiagnostico;
  if (forcarRelogio && btnCheckClock) {
    btnCheckClock.disabled = true;
    if (diagRelogioEstado) diagRelogioEstado.textContent = "Verificando relógio…";
  }
  try {
    const dados = forcarRelogio
      ? await fetchJson("diagnostico/relogio", {
          method: "POST",
          body: {},
          signal: AbortSignal.timeout(15000)
        })
      : await fetchJson("diagnostico", {
          signal: AbortSignal.timeout(10000)
        });
    if (atual !== versaoDiagnostico) return;
    renderizarDiagnostico(dados);
    if (forcarRelogio) {
      registrarLog("INFO", "Diagnóstico de relógio atualizado: " + (dados?.relogio?.estado ?? "indisponivel") + ".");
    }
  } catch {
    if (atual !== versaoDiagnostico) return;
    aplicarDotDiag("warn");
    if (diagRelogioEstado) diagRelogioEstado.textContent = "Não foi possível consultar o diagnóstico";
    if (diagRelogioDetalhe) diagRelogioDetalhe.textContent = "O sistema continua operando normalmente offline.";
    if (diagCmosAlerta) diagCmosAlerta.hidden = true;
    if (diagLogResumo && !diagLogResumo.textContent) {
      diagLogResumo.textContent = "Indisponível no momento.";
    }
  } finally {
    if (forcarRelogio && btnCheckClock) btnCheckClock.disabled = false;
  }
}

function atualizarVisibilidadeLimpezaAuto(ehCustom) {
  if (cfgLimpezaAutoCustomWrap) cfgLimpezaAutoCustomWrap.hidden = !ehCustom;
  if (cfgLimpezaAutoDias) cfgLimpezaAutoDias.hidden = !ehCustom;
}

function sincronizarLimpezaAutoNaTela(dias) {
  const normalizado = normalizarDiasLimpezaAuto(dias);
  if (cfgLimpezaAutoDias) cfgLimpezaAutoDias.value = String(normalizado);
  const ehPreset = PRESETS_LIMPEZA_AUTO.has(normalizado);
  if (cfgLimpezaAutoSelect) cfgLimpezaAutoSelect.value = ehPreset ? String(normalizado) : "custom";
  atualizarVisibilidadeLimpezaAuto(!ehPreset);
}

function lerDiasLimpezaAutoFormulario() {
  if (!cfgLimpezaAutoDias) return 0;
  const bruto = cfgLimpezaAutoDias.value.trim();
  if (bruto === "") return NaN;
  return Number(bruto);
}

function limparPreviaLimpeza() {
  versaoPreviaLimpeza++;
  previaLimpeza = null;
  if (cfgLimpezaPreviaBox) cfgLimpezaPreviaBox.hidden = true;
  cfgLimpezaPreviaResumo?.replaceChildren();
  if (cfgLimpezaPreviaNota) cfgLimpezaPreviaNota.textContent = "";
  if (btnLimpezaExecutar) btnLimpezaExecutar.hidden = true;
  if (btnLimpezaCancelar) btnLimpezaCancelar.hidden = true;
}

function sincronizarControlesLimpezaManual() {
  if (!cfgLimpezaManualCriterio) return;
  const valor = cfgLimpezaManualCriterio.value;
  const ehCustom = valor === "custom";
  const ehConcluidos = valor === "concluidos";
  if (cfgLimpezaManualCustomWrap) cfgLimpezaManualCustomWrap.hidden = !ehCustom;
  if (cfgLimpezaManualDias) {
    cfgLimpezaManualDias.hidden = !ehCustom;
    cfgLimpezaManualDias.disabled = !ehCustom;
  }
  if (cfgLimpezaIncluirAprovacaoWrap) cfgLimpezaIncluirAprovacaoWrap.hidden = ehConcluidos;
  if (cfgLimpezaIncluirAprovacao) {
    cfgLimpezaIncluirAprovacao.disabled = ehConcluidos;
    if (ehConcluidos) cfgLimpezaIncluirAprovacao.checked = false;
  }
}

function lerCriterioLimpezaManual() {
  const criterio = cfgLimpezaManualCriterio?.value || "30";
  if (criterio === "concluidos") {
    return { modo: "concluidos", incluir_aguarda_aprovacao: false };
  }
  const diasBruto = criterio === "custom" ? cfgLimpezaManualDias?.value?.trim() : criterio;
  const dias = diasBruto === "" ? NaN : Number(diasBruto);
  if (!Number.isInteger(dias) || dias < 1 || dias > 3650) {
    return null;
  }
  return {
    modo: "dias",
    dias,
    incluir_aguarda_aprovacao: Boolean(cfgLimpezaIncluirAprovacao?.checked)
  };
}

function criarStatLimpeza(rotulo, valor, classeValor = "") {
  const item = document.createElement("div");
  item.className = "cfg-cleanup-stat";
  const labelEl = document.createElement("span");
  labelEl.className = "kpi-label";
  labelEl.textContent = rotulo;
  const valEl = document.createElement("span");
  valEl.className = "cfg-cleanup-stat-val" + (classeValor ? " " + classeValor : "");
  valEl.textContent = valor;
  item.append(labelEl, valEl);
  return item;
}

function renderizarPreviaLimpeza(criterio, dados) {
  if (!cfgLimpezaPreviaBox || !cfgLimpezaPreviaResumo) return;
  const totalPedidos = Number(dados?.total_pedidos ?? 0);
  const tickets = Number(dados?.tickets_afetados ?? 0);
  const alteracoes = Number(dados?.alteracoes_afetadas ?? 0);
  const vendasDesv = Number(dados?.vendas_desvinculadas ?? 0);
  const protegidos = Number(dados?.aguarda_aprovacao_ignorados ?? 0);

  if (cfgLimpezaPreviaTitulo) {
    cfgLimpezaPreviaTitulo.textContent = criterio.modo === "concluidos"
      ? "Prévia · Pedidos concluídos / impressos"
      : "Prévia · Pedidos com mais de " + criterio.dias + " dia" + (criterio.dias === 1 ? "" : "s");
  }

  cfgLimpezaPreviaResumo.replaceChildren(
    criarStatLimpeza(
      "Pedidos a remover",
      String(totalPedidos),
      totalPedidos > 0 ? "is-danger" : ""
    ),
    criarStatLimpeza(
      "Tickets e alterações vinculados",
      tickets + " ticket" + (tickets === 1 ? "" : "s") + " · " + alteracoes + " alt."
    ),
    criarStatLimpeza(
      "Vendas preservadas (desvinculadas)",
      String(vendasDesv),
      "is-ok"
    ),
    criarStatLimpeza(
      "Aguardando aprovação protegidos",
      String(protegidos)
    )
  );

  if (cfgLimpezaPreviaNota) {
    if (totalPedidos > 0) {
      cfgLimpezaPreviaNota.textContent =
        "Ao confirmar, " + totalPedidos + " pedido(s), " + tickets + " ticket(s) e " + alteracoes +
        " alteração(ões) vinculados serão removidos. O histórico de vendas e itens_venda fica 100% preservado" +
        (vendasDesv > 0 ? " (" + vendasDesv + " venda(s) mantida(s) desvinculada(s))." : ".") +
        (protegidos > 0 ? " " + protegidos + " pedido(s) em aguarda_aprovacao permanecerão protegidos." : "");
    } else {
      cfgLimpezaPreviaNota.textContent =
        "Nenhum pedido elegível encontrado para este critério." +
        (protegidos > 0 ? " " + protegidos + " pedido(s) em aguarda_aprovacao foram protegidos." : "");
    }
  }

  cfgLimpezaPreviaBox.hidden = false;
  if (btnLimpezaCancelar) btnLimpezaCancelar.hidden = false;
  if (btnLimpezaExecutar) {
    btnLimpezaExecutar.hidden = totalPedidos <= 0;
    if (totalPedidos > 0) {
      btnLimpezaExecutar.textContent = totalPedidos === 1
        ? "Limpar 1 pedido antigo agora"
        : "Limpar " + totalPedidos + " pedidos antigos agora";
    }
  }
}

function ativarCategoria(cat) {
  for (const btn of document.querySelectorAll("[data-cfg-cat]")) {
    btn.classList.toggle("active", btn.dataset.cfgCat === cat);
  }
  for (const sec of document.querySelectorAll("[data-cfg-section]")) {
    sec.hidden = sec.dataset.cfgSection !== cat;
  }
  saveBar.hidden = cat === "sistema" || cat === "whatsapp";
  if (cat === "sistema") {
    void carregarDiagnostico(false);
  }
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
    remover_acentos: Number(campos.remover_acentos.checked),
    linhas_extras: lerLinhasExtrasFormulario(),
    debounce_s: Number(campos.debounce_s.value),
    contexto_limite: Number(campos.contexto_limite.value),
    timeout_h: Number(campos.timeout_h.value),
    gemini_modelo: campos.gemini_modelo.value.trim(),
    ia_nivel_rigor: normalizarNivelRigor(campos.ia_nivel_rigor?.value),
    cardapio_regras: campos.cardapio_regras.value,
    incluir_catalogo: Number(campos.incluir_catalogo.checked),
    limpeza_pedidos_dias: lerDiasLimpezaAutoFormulario()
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
  const rigor = normalizarNivelRigor(cfg.ia_nivel_rigor);
  const diasAuto = normalizarDiasLimpezaAuto(cfg.limpeza_pedidos_dias);
  const linhasExtras = normalizarLinhasExtras(cfg.linhas_extras);
  const removerAcentos = Number(Boolean(cfg.remover_acentos));
  anterior = {
    ...cfg,
    ia_nivel_rigor: rigor,
    limpeza_pedidos_dias: diasAuto,
    linhas_extras: linhasExtras,
    remover_acentos: removerAcentos
  };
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
    if (campo.type === "checkbox") campo.checked = Boolean(anterior[campo.name]);
    else campo.value = anterior[campo.name] ?? "";
  }
  atualizarDescricaoRigor();
  sincronizarLimpezaAutoNaTela(diasAuto);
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
    if (!Number.isInteger(atuais.linhas_extras) || atuais.linhas_extras < 0 || atuais.linhas_extras > 12) {
      ativarCategoria("impressora");
      avisar(aviso, "Informe um número inteiro entre 0 e 12 para as linhas extras no fim do cupom.", "error");
      campos.linhas_extras?.focus();
      return;
    }
    if (!Number.isInteger(atuais.limpeza_pedidos_dias) || atuais.limpeza_pedidos_dias < 0 || atuais.limpeza_pedidos_dias > 3650) {
      ativarCategoria("operacao");
      avisar(aviso, "Informe um número inteiro entre 0 e 3650 dias para a limpeza automática.", "error");
      cfgLimpezaAutoDias?.focus();
      return;
    }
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

cfgIaNivelRigor?.addEventListener("change", () => {
  atualizarDescricaoRigor();
  sincronizarBotaoSalvar();
});

cfgLimpezaAutoSelect?.addEventListener("change", () => {
  const escolha = cfgLimpezaAutoSelect.value;
  if (escolha === "custom") {
    atualizarVisibilidadeLimpezaAuto(true);
    if (cfgLimpezaAutoDias) {
      const atual = Number(cfgLimpezaAutoDias.value);
      if (!Number.isInteger(atual) || atual <= 0) {
        cfgLimpezaAutoDias.value = "30";
      }
      cfgLimpezaAutoDias.focus();
      cfgLimpezaAutoDias.select();
    }
  } else {
    if (cfgLimpezaAutoDias) cfgLimpezaAutoDias.value = escolha;
    atualizarVisibilidadeLimpezaAuto(false);
  }
  sincronizarBotaoSalvar();
});

cfgLimpezaAutoDias?.addEventListener("input", sincronizarBotaoSalvar);
cfgLimpezaAutoDias?.addEventListener("change", sincronizarBotaoSalvar);

cfgLimpezaManualCriterio?.addEventListener("change", () => {
  sincronizarControlesLimpezaManual();
  limparPreviaLimpeza();
  avisar(cfgLimpezaStatus, "");
  if (cfgLimpezaManualCriterio.value === "custom") {
    cfgLimpezaManualDias?.focus();
    cfgLimpezaManualDias?.select();
  }
});

cfgLimpezaManualDias?.addEventListener("input", () => {
  limparPreviaLimpeza();
  avisar(cfgLimpezaStatus, "");
});

cfgLimpezaManualDias?.addEventListener("change", () => {
  limparPreviaLimpeza();
  avisar(cfgLimpezaStatus, "");
});

cfgLimpezaIncluirAprovacao?.addEventListener("change", () => {
  limparPreviaLimpeza();
  avisar(cfgLimpezaStatus, "");
});

btnLimpezaCancelar?.addEventListener("click", () => {
  limparPreviaLimpeza();
  avisar(cfgLimpezaStatus, "");
});

btnLimpezaPrevia?.addEventListener("click", async () => {
  if (!carregada || limpezaEmAndamento) return;
  const criterio = lerCriterioLimpezaManual();
  if (!criterio) {
    limparPreviaLimpeza();
    avisar(cfgLimpezaStatus, "Informe uma quantidade inteira entre 1 e 3650 dias.", "warn");
    cfgLimpezaManualDias?.focus();
    return;
  }
  limparPreviaLimpeza();
  const atual = ++versaoPreviaLimpeza;
  limpezaEmAndamento = true;
  btnLimpezaPrevia.disabled = true;
  avisar(cfgLimpezaStatus, "Verificando pedidos elegíveis…");
  try {
    const dados = await fetchJson("pedidos/limpeza/previa", {
      method: "POST",
      body: criterio,
      signal: AbortSignal.timeout(20000)
    });
    if (atual !== versaoPreviaLimpeza) return;
    previaLimpeza = { criterio, dados };
    renderizarPreviaLimpeza(criterio, dados);
    avisar(cfgLimpezaStatus, "");
  } catch (erro) {
    if (atual !== versaoPreviaLimpeza) return;
    limparPreviaLimpeza();
    avisar(cfgLimpezaStatus, erro.message || "Não foi possível verificar pedidos elegíveis.", "error");
    registrarLog("WARN", "Falha ao calcular prévia de limpeza de pedidos.");
  } finally {
    limpezaEmAndamento = false;
    btnLimpezaPrevia.disabled = false;
  }
});

btnLimpezaExecutar?.addEventListener("click", async () => {
  if (!carregada || limpezaEmAndamento || !previaLimpeza) return;
  const { criterio } = previaLimpeza;
  limpezaEmAndamento = true;
  btnLimpezaExecutar.disabled = true;
  if (btnLimpezaPrevia) btnLimpezaPrevia.disabled = true;
  if (btnLimpezaCancelar) btnLimpezaCancelar.disabled = true;
  avisar(cfgLimpezaStatus, "Removendo pedidos antigos…");
  try {
    const res = await fetchJson("pedidos/limpeza", {
      method: "POST",
      body: { ...criterio, confirmar: true },
      signal: AbortSignal.timeout(30000)
    });
    const removidos = Number(res?.removidos ?? 0);
    const tickets = Number(res?.tickets_removidos ?? 0);
    const alteracoes = Number(res?.alteracoes_removidas ?? 0);
    const vendasDesv = Number(res?.vendas_desvinculadas ?? 0);
    limparPreviaLimpeza();
    avisar(
      cfgLimpezaStatus,
      "Limpeza concluída: " + removidos + " pedido(s) removido(s), " +
      tickets + " ticket(s), " + alteracoes + " alteração(ões). " +
      vendasDesv + " venda(s) mantida(s) intacta(s)."
    );
    registrarLog(
      "INFO",
      "Limpeza manual de pedidos: " + removidos + " removido(s), " +
      tickets + " ticket(s), " + alteracoes + " alteração(ões), " +
      vendasDesv + " venda(s) preservada(s)."
    );
  } catch (erro) {
    avisar(cfgLimpezaStatus, erro.message || "Não foi possível executar a limpeza de pedidos.", "error");
    registrarLog("WARN", "Falha ao executar limpeza manual de pedidos.");
  } finally {
    limpezaEmAndamento = false;
    btnLimpezaExecutar.disabled = false;
    if (btnLimpezaPrevia) btnLimpezaPrevia.disabled = false;
    if (btnLimpezaCancelar) btnLimpezaCancelar.disabled = false;
  }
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

btnCheckClock?.addEventListener("click", () => {
  void carregarDiagnostico(true);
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

atualizarDescricaoRigor();
sincronizarControlesLimpezaManual();
ativarCategoria("geral");
void configurar(false);
