import { avisar, eventos, fetchJson, horaLocal, mostrarTela, normalizar, pad3, registrarLog } from "./api.js";
import { exibirAlertas } from "./alertas.js";
import { verTicket } from "./impressao.js";
import { importar } from "./vendas.js";

const aviso = document.querySelector("#aviso-pedidos");
const faixa = document.querySelector("#faixa");
const tbody = document.querySelector("#pedidos");
const searchInput = document.querySelector("#ordersSearch");
const countLabel = document.querySelector("#ordersCount");
const modeWrap = document.querySelector("#ticketModeWrap");
const btnModeOriginal = document.querySelector("#btnModeOriginal");
const btnModeTroca = document.querySelector("#btnModeTroca");
const btnSendToCaixa = document.querySelector("#btnSendToCaixa");
const vendaTag = document.querySelector("#inspectorVendaTag");

let som = false;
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
const conhecidos = new Set();

function habilitarAudio() {
  if (!som || !window.AudioContext) return;
  contextoAudio ??= new AudioContext();
  contextoAudio.resume().catch(() => {});
}

document.addEventListener("click", habilitarAudio);
document.addEventListener("keydown", habilitarAudio);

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

function atualizarControlesInspetor(pedido) {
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
      avisar(aviso, "");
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
    avisar(aviso, "");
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
    td.colSpan = 6;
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
    tdResumo.textContent = p.resumo_curto || "—";
    tdResumo.title = p.resumo_curto || "";

    const tdPgto = document.createElement("td");
    tdPgto.textContent = p.pagamento || "—";
    tdPgto.title = p.pagamento || "";

    const tdStatus = document.createElement("td");
    const stSpan = document.createElement("span");
    stSpan.className = tipo === "ok" ? "text-ok" : tipo === "danger" ? "text-danger" : "text-muted";
    stSpan.textContent = rotuloStatus(p) + (p.venda_id ? " · V#" + p.venda_id : "");
    tdStatus.title = stSpan.textContent;
    tdStatus.append(stSpan);

    const abrir = () => { void selecionarPedido(p.id); };
    tr.addEventListener("click", abrir);
    tr.addEventListener("keydown", ev => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        abrir();
      }
    });

    tr.append(tdId, tdHora, tdCliente, tdResumo, tdPgto, tdStatus);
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

async function atualizarPedidos() {
  const atual = ++versaoLista;
  try {
    const dados = await fetchJson("pedidos");
    if (atual !== versaoLista) return;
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
      if (!ticketManualSelecionado) await selecionarPedido(dados[0].id);
      return;
    }
    renderizarTabela();
    if (detalheAtual?.id === pedidoSelecionadoId) {
      await selecionarPedido(pedidoSelecionadoId, { silencioso: true });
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
