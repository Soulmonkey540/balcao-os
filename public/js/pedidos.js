import { avisar, eventos, fetchJson, horaLocal, mostrarTela, normalizar, pad3, reais, registrarLog } from "./api.js";
import { exibirAlertas } from "./alertas.js";
import { carregarLista, verTicket } from "./impressao.js";
import { importar } from "./vendas.js";

const aviso = document.querySelector("#aviso-pedidos");
const faixa = document.querySelector("#faixa");
const tbody = document.querySelector("#pedidos");
const searchInput = document.querySelector("#ordersSearch");
const countLabel = document.querySelector("#ordersCount");
const btnSomNovoPedido = document.querySelector("#btnSomNovoPedido");
const modeWrap = document.querySelector("#ticketModeWrap");
const btnModeOriginal = document.querySelector("#btnModeOriginal");
const btnModeTroca = document.querySelector("#btnModeTroca");
const btnSendToCaixa = document.querySelector("#btnSendToCaixa");
const vendaTag = document.querySelector("#inspectorVendaTag");
const inspectorOrderMeta = document.querySelector("#inspectorOrderMeta");

const CHAVE_SOM_PEDIDO = "balcao-som-pedido";
const SVG_NS = "http://www.w3.org/2000/svg";

function lerSomPedido() {
  try {
    return window.localStorage.getItem(CHAVE_SOM_PEDIDO) !== "0";
  } catch {
    return true;
  }
}

function salvarSomPedido(ativo) {
  try {
    window.localStorage.setItem(CHAVE_SOM_PEDIDO, ativo ? "1" : "0");
  } catch {
    // Sem acesso a localStorage; mantém preferência em memória.
  }
}

let som = false;
let somNovoPedido = lerSomPedido();
let contextoAudio = null;
let versaoLista = 0;
let versaoDetalhe = 0;
let consultaAlertas = 0;
let filtroAtual = "all";
let pedidosCache = [];
let pedidoSelecionadoId = null;
let detalheAtual = null;
let modoTicket = "troca";
let ticketManualSelecionado = false;
let ticketManualId = null;
let cargaInicialPedidos = false;
let maiorPedidoId = 0;
const conhecidos = new Set();
const pedidosConhecidos = new Set();

function sincronizarBotaoSomPedido() {
  if (!btnSomNovoPedido) return;
  btnSomNovoPedido.textContent = somNovoPedido ? "Som pedidos: Ativo" : "Som pedidos: Mudo";
  btnSomNovoPedido.setAttribute("aria-pressed", String(somNovoPedido));
  btnSomNovoPedido.classList.toggle("is-muted", !somNovoPedido);
}

function habilitarAudio() {
  if ((!som && !somNovoPedido) || !window.AudioContext) return;
  contextoAudio ??= new AudioContext();
  contextoAudio.resume().catch(() => {});
}

function tocarBipNovoPedido() {
  if (!somNovoPedido || !window.AudioContext) return;
  try {
    contextoAudio ??= new AudioContext();
    if (contextoAudio.state === "suspended") {
      contextoAudio.resume().catch(() => {});
    }
    if (contextoAudio.state !== "running") return;
    const osc = contextoAudio.createOscillator();
    const ganho = contextoAudio.createGain();
    const agora = contextoAudio.currentTime;
    osc.type = "sine";
    osc.frequency.value = 740;
    ganho.gain.setValueAtTime(0.05, agora);
    ganho.gain.exponentialRampToValueAtTime(0.001, agora + 0.14);
    osc.connect(ganho).connect(contextoAudio.destination);
    osc.start(agora);
    osc.stop(agora + 0.14);
  } catch {
    // Autoplay bloqueado ou Web Audio indisponível.
  }
}

document.addEventListener("click", habilitarAudio);
document.addEventListener("keydown", habilitarAudio);

btnSomNovoPedido?.addEventListener("click", () => {
  somNovoPedido = !somNovoPedido;
  salvarSomPedido(somNovoPedido);
  sincronizarBotaoSomPedido();
  if (somNovoPedido) habilitarAudio();
});

window.addEventListener("storage", evento => {
  if (evento.key === CHAVE_SOM_PEDIDO) {
    somNovoPedido = lerSomPedido();
    sincronizarBotaoSomPedido();
  }
});

sincronizarBotaoSomPedido();

function classificarPedido(p) {
  if (p.estado === "alterado" || p.estado === "cancelado" || p.tipo === "alteracao" ||
      p.impressao === "incerto" || p.impressao === "falhou") {
    return "danger";
  }
  if ((p.impressao === "enviado" || p.impressao === "simulado") && p.estado === "confirmado") {
    return "ok";
  }
  return "neutral";
}

function rotuloStatus(p) {
  if (p.estado === "cancelado") return "Cancelado";
  if (p.impressao === "incerto") return "Saída incerta";
  if (p.impressao === "falhou") return "Falhou";
  if (p.estado === "alterado") {
    return p.impressao === "aguarda_aprovacao" ? "Troca · Aprovar" : "Troca Pós-Pedido";
  }
  if (p.impressao === "enviado" || p.impressao === "simulado") return "Impresso";
  if (p.impressao === "aguarda_aprovacao") return "Aguarda aprovação";
  if (p.impressao === "fila" || p.impressao === "enviando") return "Enviando";
  return p.estado || "Em andamento";
}

function resolverTickets(pedido) {
  const tickets = pedido?.tickets ?? [];
  const original = tickets.find(t => t.tipo === "pedido" && t.copia_de === null && t.estado !== "invalidado")
    ?? tickets.filter(t => t.tipo === "pedido" && t.copia_de === null).at(-1)
    ?? tickets.filter(t => t.tipo === "pedido").at(-1)
    ?? tickets.at(-1)
    ?? null;
  const troca = tickets.find(t => t.tipo === "alteracao" && t.copia_de === null)
    ?? tickets.find(t => t.tipo === "alteracao")
    ?? null;
  const recente = tickets[0] ?? null;
  return { original, troca, recente };
}

function rotuloAnexoTabela(anexoTipo) {
  if (anexoTipo === "pdf") return "Comprovante/PDF recebido";
  if (anexoTipo === "imagem") return "Comprovante/Anexo recebido";
  return "Anexo recebido";
}

function rotuloAnexoInspetor(anexoTipo) {
  if (anexoTipo === "pdf") return "Comprovante PDF recebido";
  if (anexoTipo === "imagem") return "Comprovante imagem recebido";
  return "Anexo/Comprovante recebido";
}

function criarBadge(texto, variante) {
  const span = document.createElement("span");
  span.className = "pill-badge " + variante;
  span.textContent = texto;
  return span;
}

function criarIconeLixeira() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.classList.add("trash-icon");
  for (const d of [
    "M2.5 4h11",
    "M6 4V2.8a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8V4",
    "M4 4l.6 9a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9L12 4",
    "M6.5 7v4",
    "M9.5 7v4"
  ]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function renderizarMetaInspetor(pedido) {
  if (!inspectorOrderMeta) return;
  inspectorOrderMeta.replaceChildren();
  if (!pedido) {
    inspectorOrderMeta.hidden = true;
    return;
  }
  const itens = Array.isArray(pedido.atual?.itens) ? pedido.atual.itens : [];
  const temAvulso = Boolean(pedido.tem_avulso) || itens.some(i => i.avulso);
  const qtdAvulsos = Number.isInteger(pedido.qtd_avulsos)
    ? pedido.qtd_avulsos
    : itens.filter(i => i.avulso).length;
  const temAnexo = Boolean(pedido.anexo_recebido);
  const totalEstimado = Number.isSafeInteger(pedido.total_estimado_centavos)
    ? pedido.total_estimado_centavos
    : 0;

  if (!temAnexo && !itens.length && totalEstimado <= 0) {
    inspectorOrderMeta.hidden = true;
    return;
  }

  if (temAnexo) {
    const badges = document.createElement("div");
    badges.className = "row-wrap";
    badges.append(criarBadge(rotuloAnexoInspetor(pedido.anexo_tipo), "pill-info"));
    inspectorOrderMeta.append(badges);
  }

  if (itens.length) {
    const lista = document.createElement("ul");
    lista.className = "inspector-items-list";
    for (const item of itens) {
      const li = document.createElement("li");
      li.className = "inspector-item-row";

      const nomeEl = document.createElement("span");
      nomeEl.className = "inspector-item-name";
      nomeEl.textContent = item.quantidade + " × " + item.nome +
        (item.observacao ? " (" + item.observacao + ")" : "");
      li.append(nomeEl);

      if (item.avulso) {
        li.append(criarBadge("Avulso — informar preço no Caixa", "pill-warn"));
      } else {
        const valorEl = document.createElement("span");
        valorEl.className = "mono";
        const sub = Number.isSafeInteger(item.subtotal_centavos)
          ? item.subtotal_centavos
          : (Number.isSafeInteger(item.unitario_centavos) ? item.unitario_centavos * item.quantidade : null);
        valorEl.textContent = sub !== null ? reais(sub) : "—";
        li.append(valorEl);
      }

      lista.append(li);
    }
    inspectorOrderMeta.append(lista);
  }

  const totalRow = document.createElement("div");
  totalRow.className = "inspector-total-row";
  const totalLabel = document.createElement("span");
  totalLabel.className = "text-muted text-sm";
  totalLabel.textContent = "Total estimado (estoque)";
  const totalVal = document.createElement("strong");
  totalVal.className = "mono";
  totalVal.textContent = reais(totalEstimado);
  totalRow.append(totalLabel, totalVal);
  inspectorOrderMeta.append(totalRow);

  if (temAvulso) {
    const nota = document.createElement("span");
    nota.className = "text-warn text-xs";
    const qtd = qtdAvulsos || 1;
    nota.textContent = "+ " + qtd + (qtd === 1 ? " item avulso pendente de preço no Caixa." : " itens avulsos pendentes de preço no Caixa.");
    inspectorOrderMeta.append(nota);
  }

  inspectorOrderMeta.hidden = false;
}

function atualizarControlesInspetor(pedido) {
  renderizarMetaInspetor(pedido);
  if (!pedido) {
    modeWrap.hidden = true;
    btnSendToCaixa.hidden = true;
    vendaTag.hidden = true;
    return;
  }
  const { original, troca } = resolverTickets(pedido);
  const temAlternancia = Boolean(troca && original && troca.id !== original.id);
  modeWrap.hidden = !temAlternancia;
  btnModeOriginal.classList.toggle("active", modoTicket === "original");
  btnModeTroca.classList.toggle("active", modoTicket === "troca");

  const podeVender = !pedido.venda_id && pedido.estado !== "cancelado";
  btnSendToCaixa.hidden = !podeVender;
  vendaTag.hidden = !pedido.venda_id;
  if (pedido.venda_id) vendaTag.textContent = "Venda #" + pad3(pedido.venda_id);
}

async function selecionarPedido(id, opcoes = {}) {
  const atual = ++versaoDetalhe;
  const trocouPedido = pedidoSelecionadoId !== id;
  if (!opcoes.silencioso) {
    ticketManualSelecionado = false;
    ticketManualId = null;
  }
  pedidoSelecionadoId = id;
  renderizarTabela();
  try {
    const pedido = await fetchJson("pedidos/" + id);
    if (atual !== versaoDetalhe) return;
    const anterior = detalheAtual;
    detalheAtual = pedido;
    const { original, troca, recente } = resolverTickets(pedido);
    if (opcoes.silencioso) {
      const ant = resolverTickets(anterior);
      if (troca && troca.id !== ant.troca?.id) {
        modoTicket = "troca";
        ticketManualId = null;
        atualizarControlesInspetor(pedido);
        await verTicket(troca.id, { navegar: false, notificar: false, limparAviso: false });
      } else if (!ticketManualId && recente && recente.copia_de === null && recente.id !== ant.recente?.id) {
        atualizarControlesInspetor(pedido);
        await verTicket(recente.id, { navegar: false, notificar: false, limparAviso: false });
      } else {
        atualizarControlesInspetor(pedido);
      }
      if (!opcoes.manterAviso) avisar(aviso, "");
      return;
    }
    if (opcoes.modo) modoTicket = opcoes.modo;
    else if (trocouPedido) modoTicket = troca ? "troca" : "original";
    else if (troca && modoTicket !== "original") modoTicket = "troca";
    atualizarControlesInspetor(pedido);

    const alvo = troca && original && troca.id !== original.id
      ? (modoTicket === "troca" ? troca : original)
      : (recente ?? original);
    if (alvo) {
      await verTicket(alvo.id, { navegar: Boolean(opcoes.navegar), notificar: false });
    } else if (opcoes.navegar) {
      mostrarTela("pedidos");
    }
    if (!opcoes.manterAviso) avisar(aviso, "");
  } catch {
    if (atual === versaoDetalhe) avisar(aviso, "Não foi possível abrir o pedido #" + pad3(id) + ".", "error");
  }
}

function limparTextoCliente(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto || /@(?:lid|s\.whatsapp\.net|c\.us)\b/i.test(texto)) return "";
  return texto;
}

function pareceTelefone(texto) {
  return /^\+?\(?\d{2,3}\)?[\s\d-]{6,}$/.test(String(texto ?? "").trim());
}

function identificarCliente(p) {
  const telefone = limparTextoCliente(p?.telefone_cliente);
  const nome = limparTextoCliente(p?.nome_cliente) || limparTextoCliente(p?.nome_contato);
  const principal = limparTextoCliente(p?.cliente_principal) || telefone || nome || "";
  const secBruto = limparTextoCliente(p?.cliente_secundario) ||
    (telefone && nome && normalizar(nome) !== normalizar(telefone) ? nome : "");
  const secundario = normalizar(secBruto) !== normalizar(principal) ? secBruto : "";
  return { telefone, principal, secundario };
}

async function apagarPedido(pedido, botao) {
  if (!confirm("Apagar este pedido?")) return;
  botao.disabled = true;
  try {
    const res = await fetchJson("pedidos/" + pedido.id, { method: "DELETE", body: {} });
    const msgVenda = res?.venda_preservada ? " Venda associada preservada." : "";
    const msg = "Pedido #" + pad3(pedido.id) + " apagado." + msgVenda;
    registrarLog("INFO", msg);
    const eraSelecionado = pedidoSelecionadoId === pedido.id;
    if (eraSelecionado) {
      pedidoSelecionadoId = null;
      detalheAtual = null;
      atualizarControlesInspetor(null);
    }
    avisar(aviso, msg);
    await atualizarPedidos({ manterAviso: true });
    await atualizarAlertas();
    if (eraSelecionado && !pedidosCache.length) {
      void carregarLista(null, false);
    }
  } catch (erro) {
    botao.disabled = false;
    avisar(aviso, erro?.message || "Não foi possível apagar o pedido #" + pad3(pedido.id) + ".", "error");
  }
}

function renderizarTabela() {
  const termoBruto = searchInput.value.trim();
  const termo = normalizar(termoBruto);
  const termoDigitos = termoBruto.replace(/\D/g, "");
  const filtrados = pedidosCache.filter(p => {
    const tipo = classificarPedido(p);
    if (filtroAtual !== "all" && tipo !== filtroAtual) return false;
    if (!termo) return true;
    const cli = identificarCliente(p);
    const alvo = normalizar([
      "#" + pad3(p.id),
      String(p.id),
      cli.telefone,
      cli.principal,
      cli.secundario,
      limparTextoCliente(p.nome_cliente),
      limparTextoCliente(p.nome_contato),
      p.resumo_curto,
      p.pagamento
    ].join(" "));
    if (alvo.includes(termo)) return true;
    if (termoDigitos.length >= 3) {
      const foneDigitos = cli.telefone.replace(/\D/g, "");
      if (foneDigitos.includes(termoDigitos)) return true;
    }
    return false;
  });

  countLabel.textContent = filtrados.length + (filtrados.length === 1 ? " registro" : " registros");
  tbody.replaceChildren();

  if (!filtrados.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "cell-empty";
    td.textContent = pedidosCache.length
      ? "Nenhum pedido encontrado para o filtro atual."
      : "Nenhum pedido registrado.";
    tr.append(td);
    tbody.append(tr);
    return;
  }

  for (const p of filtrados) {
    const tipo = classificarPedido(p);
    const tr = document.createElement("tr");
    tr.className = "clickable" + (p.id === pedidoSelecionadoId ? " selected" : "");
    tr.tabIndex = 0;

    const tdId = document.createElement("td");
    tdId.className = "mono st-cell-" + tipo;
    const idStrong = document.createElement("strong");
    idStrong.textContent = "#" + pad3(p.id);
    tdId.append(idStrong);

    const tdHora = document.createElement("td");
    tdHora.className = "mono";
    tdHora.textContent = horaLocal(p.criado_em);

    const tdCliente = document.createElement("td");
    tdCliente.className = "cli-cell";
    const cli = identificarCliente(p);
    const clientePrincipal = cli.principal || "—";
    tdCliente.title = cli.secundario ? clientePrincipal + " · " + cli.secundario : clientePrincipal;
    const cliStrong = document.createElement("strong");
    cliStrong.className = "cli-main" + (cli.principal && pareceTelefone(cli.principal) ? " mono" : "");
    cliStrong.textContent = clientePrincipal;
    tdCliente.append(cliStrong);
    if (cli.secundario) {
      const cliSub = document.createElement("span");
      cliSub.className = "cli-sub text-muted";
      cliSub.textContent = cli.secundario;
      tdCliente.append(cliSub);
    }

    const tdResumo = document.createElement("td");
    const temBadges = Boolean(p.tem_avulso || p.anexo_recebido);
    tdResumo.className = temBadges ? "resumo-cell" : "";
    const resumoTexto = p.resumo_curto || "—";
    const partesTitle = [p.resumo_curto || ""];
    if (temBadges) {
      const resumoSpan = document.createElement("span");
      resumoSpan.className = "resumo-text";
      resumoSpan.textContent = resumoTexto;
      tdResumo.append(resumoSpan);
      const badgesWrap = document.createElement("div");
      badgesWrap.className = "ord-badges";
      if (p.tem_avulso) {
        const textoAvulso = "Avulso — informar preço no Caixa";
        badgesWrap.append(criarBadge(textoAvulso, "pill-warn"));
        partesTitle.push(textoAvulso);
      }
      if (p.anexo_recebido) {
        const textoAnexo = rotuloAnexoTabela(p.anexo_tipo);
        badgesWrap.append(criarBadge(textoAnexo, "pill-info"));
        partesTitle.push(textoAnexo);
      }
      tdResumo.append(badgesWrap);
    } else {
      tdResumo.textContent = resumoTexto;
    }
    tdResumo.title = partesTitle.filter(Boolean).join(" · ");

    const tdPgto = document.createElement("td");
    tdPgto.textContent = p.pagamento || "—";
    tdPgto.title = p.pagamento || "";

    const tdStatus = document.createElement("td");
    const stSpan = document.createElement("span");
    stSpan.className = tipo === "ok" ? "text-ok" : tipo === "danger" ? "text-danger" : "text-muted";
    stSpan.textContent = rotuloStatus(p) + (p.venda_id ? " · V#" + p.venda_id : "");
    tdStatus.title = stSpan.textContent;
    tdStatus.append(stSpan);

    const tdAcao = document.createElement("td");
    tdAcao.className = "text-center";
    const btnApagar = document.createElement("button");
    btnApagar.type = "button";
    btnApagar.className = "btn btn-icon btn-trash";
    btnApagar.setAttribute("aria-label", "Apagar pedido #" + p.id);
    btnApagar.title = "Apagar pedido";
    btnApagar.append(criarIconeLixeira());
    btnApagar.addEventListener("click", ev => {
      ev.stopPropagation();
      void apagarPedido(p, btnApagar);
    });
    btnApagar.addEventListener("keydown", ev => {
      ev.stopPropagation();
    });
    tdAcao.append(btnApagar);

    const abrir = () => { void selecionarPedido(p.id); };
    tr.addEventListener("click", abrir);
    tr.addEventListener("keydown", ev => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        abrir();
      }
    });

    tr.append(tdId, tdHora, tdCliente, tdResumo, tdPgto, tdStatus, tdAcao);
    tbody.append(tr);
  }
}

async function reconhecer(id, botao) {
  botao.disabled = true;
  try {
    await fetchJson("alertas/" + id + "/visto", { method: "PUT", body: {} });
    registrarLog("INFO", "Alerta #" + id + " marcado como visto.");
    await atualizarAlertas();
  } catch {
    botao.disabled = false;
    avisar(aviso, "Não foi possível confirmar a leitura do alerta.", "error");
  }
}

function verPedidoDoAlerta(pedidoId) {
  void selecionarPedido(pedidoId, { modo: "troca", navegar: true });
}

async function atualizarAlertas() {
  const atual = ++consultaAlertas;
  try {
    const dados = await fetchJson("alertas");
    if (atual !== consultaAlertas) return;
    exibirAlertas(faixa, dados, reconhecer, verPedidoDoAlerta);
    const novo = dados.some(a => !conhecidos.has(a.id));
    for (const a of dados) conhecidos.add(a.id);
    if (novo && som && contextoAudio?.state === "running") {
      const nota = contextoAudio.createOscillator();
      const volume = contextoAudio.createGain();
      volume.gain.value = 0.07;
      nota.connect(volume).connect(contextoAudio.destination);
      nota.start();
      nota.stop(contextoAudio.currentTime + 0.18);
    }
  } catch {
    avisar(aviso, "Confira os alertas. Falha ao atualizar.", "error");
    if (atual === consultaAlertas) setTimeout(() => { void atualizarAlertas(); }, 5000);
  }
}

async function atualizarPedidos(opcoes = {}) {
  const atual = ++versaoLista;
  try {
    const dados = await fetchJson("pedidos");
    if (atual !== versaoLista) return;
    if (!cargaInicialPedidos) {
      cargaInicialPedidos = true;
      for (const p of dados) {
        pedidosConhecidos.add(p.id);
        if (p.id > maiorPedidoId) maiorPedidoId = p.id;
      }
    } else {
      const temNovo = dados.some(p => p.id > maiorPedidoId && !pedidosConhecidos.has(p.id));
      for (const p of dados) {
        pedidosConhecidos.add(p.id);
        if (p.id > maiorPedidoId) maiorPedidoId = p.id;
      }
      if (temNovo) tocarBipNovoPedido();
    }
    pedidosCache = dados;
    if (!dados.length) {
      pedidoSelecionadoId = null;
      detalheAtual = null;
      atualizarControlesInspetor(null);
      renderizarTabela();
      return;
    }
    const existe = pedidoSelecionadoId !== null && dados.some(p => p.id === pedidoSelecionadoId);
    if (!existe) {
      renderizarTabela();
      if (!ticketManualSelecionado) await selecionarPedido(dados[0].id, { manterAviso: Boolean(opcoes.manterAviso) });
      return;
    }
    renderizarTabela();
    if (detalheAtual?.id === pedidoSelecionadoId) {
      await selecionarPedido(pedidoSelecionadoId, { silencioso: true, manterAviso: Boolean(opcoes.manterAviso) });
    }
  } catch {
    avisar(aviso, "Falha ao atualizar os pedidos.", "error");
  }
}

async function carregarSom() {
  try {
    som = Boolean((await fetchJson("configuracao")).som_alerta);
  } catch {
    som = false;
  }
}

searchInput.addEventListener("input", renderizarTabela);
for (const btn of document.querySelectorAll("[data-order-filter]")) {
  btn.addEventListener("click", () => {
    filtroAtual = btn.dataset.orderFilter;
    for (const outro of document.querySelectorAll("[data-order-filter]")) {
      outro.classList.toggle("active", outro === btn);
    }
    renderizarTabela();
  });
}

btnModeOriginal.addEventListener("click", () => {
  if (!detalheAtual) return;
  ticketManualId = null;
  modoTicket = "original";
  atualizarControlesInspetor(detalheAtual);
  const { original } = resolverTickets(detalheAtual);
  if (original) void verTicket(original.id, { notificar: false });
});

btnModeTroca.addEventListener("click", () => {
  if (!detalheAtual) return;
  ticketManualId = null;
  modoTicket = "troca";
  atualizarControlesInspetor(detalheAtual);
  const { troca } = resolverTickets(detalheAtual);
  if (troca) void verTicket(troca.id, { notificar: false });
});

btnSendToCaixa.addEventListener("click", async () => {
  if (!detalheAtual) return;
  try {
    const atualizado = await fetchJson("pedidos/" + detalheAtual.id);
    detalheAtual = atualizado;
    await importar(atualizado);
  } catch (erro) {
    avisar(aviso, erro.message || "Não foi possível lançar no Caixa.", "warn");
  }
});

window.addEventListener("balcao:ticket-selecionado", async evento => {
  const ticket = evento.detail;
  if (!ticket?.pedido_id) {
    ticketManualId = null;
    ticketManualSelecionado = true;
    pedidoSelecionadoId = null;
    detalheAtual = null;
    atualizarControlesInspetor(null);
    renderizarTabela();
    return;
  }
  ticketManualSelecionado = false;
  ticketManualId = ticket.id;
  try {
    const pedido = await fetchJson("pedidos/" + ticket.pedido_id);
    pedidoSelecionadoId = pedido.id;
    detalheAtual = pedido;
    modoTicket = ticket.tipo === "alteracao" ? "troca" : "original";
    atualizarControlesInspetor(pedido);
    renderizarTabela();
  } catch {
    // Mantém estado anterior.
  }
});

for (const nome of ["open", "pedido.atualizado", "ticket.atualizado", "venda.criada"]) {
  eventos.addEventListener(nome, () => { void atualizarPedidos(); });
}
for (const nome of ["open", "alerta.aberto", "alerta.visto"]) {
  eventos.addEventListener(nome, () => { void atualizarAlertas(); });
}
eventos.addEventListener("pedidos.limpos", () => {
  void atualizarPedidos();
  void atualizarAlertas();
});
eventos.addEventListener("configuracao.atualizada", () => { void carregarSom(); });
eventos.addEventListener("open", () => { void carregarSom(); });

void carregarSom();
void atualizarPedidos();
void atualizarAlertas();
