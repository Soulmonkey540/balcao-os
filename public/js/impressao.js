import { avisar, eventos, fetchJson, mostrarTela, pad3, registrarLog } from "./api.js";

export const estados = {
  sem_teste: "Sem envio registrado",
  fila: "Na fila",
  enviando: "Enviando",
  enviado: "Enviado",
  simulado: "Simulado",
  falhou: "Falhou",
  incerto: "Saída incerta",
  invalidado: "Invalidado",
  aguarda_aprovacao: "Aguarda aprovação"
};

const lista = document.querySelector("#tickets");
const previa = document.querySelector("#previa");
const estadoEl = document.querySelector("#estado-ticket");
const avisoTicket = document.querySelector("#aviso-ticket");
const controles = document.querySelector("#comandos");
const titulo = document.querySelector("#inspectorTitle");
const bobina = document.querySelector("#inspectorBobina");
const botaoTeste = document.querySelector("#teste");
const avisoTeste = document.querySelector("#aviso-teste");
const previaTeste = document.querySelector("#cfgTicketPreview");

const chaves = new Map();
let versao = 0;
let chaveTeste = null;
let ticketAtualId = null;

function limparTextoCliente(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto || /@(?:lid|s\.whatsapp\.net|c\.us)\b/i.test(texto)) return "";
  return texto;
}

function clienteTicket(ticket) {
  const principal = limparTextoCliente(ticket?.cliente_principal) || limparTextoCliente(ticket?.telefone_cliente);
  const secBruto = limparTextoCliente(ticket?.cliente_secundario);
  const secundario = secBruto && secBruto !== principal ? secBruto : "";
  return { principal, secundario };
}

function origemTicket(ticket) {
  if (ticket.tipo === "venda") return "Venda #" + pad3(ticket.venda_id);
  if (ticket.tipo === "teste") return "Teste #" + ticket.id;
  if (ticket.tipo === "fechamento") return "Fechamento #" + ticket.id;
  return "Pedido #" + pad3(ticket.pedido_id);
}

export function renderizarPrevia(destino, ticket) {
  if (!destino) return;
  destino.replaceChildren();
  const linhas = ticket?.previa?.linhas ?? [];
  for (const linha of linhas) {
    const elemento = document.createElement(linha.destaque ? "strong" : "span");
    elemento.textContent = linha.texto + "\n";
    destino.append(elemento);
  }
  destino.classList.toggle("is-change", ticket?.tipo === "alteracao");
  destino.classList.toggle("is-wide", ticket?.previa?.colunas === 48);
}

export function comandos(destino, ticket, mensagem, aoAtualizar) {
  if (!destino || !ticket?.id) return;
  const id = ticket.id;
  function botaoAcao(rotulo, acao, dados = {}, primario = false) {
    const controle = document.createElement("button");
    controle.type = "button";
    controle.className = "btn btn-xs" + (primario ? " btn-primary" : "");
    controle.textContent = rotulo;
    controle.addEventListener("click", async () => {
      controle.disabled = true;
      try {
        const corpo = { ...dados };
        if (acao === "reimprimir") {
          if (ticket.pedido_id) {
            const pedido = await fetchJson("pedidos/" + ticket.pedido_id);
            const ultimaAlt = pedido.alteracoes.at(-1)?.id ?? null;
            const doTicket = pedido.tickets.find(t => t.id === id)?.alteracao_id ?? null;
            if (ultimaAlt !== doTicket &&
                !confirm("Versão superada do pedido. Reimprimir o ticket histórico nº " + id + "?")) {
              return;
            }
          }
          if (!chaves.has(id)) chaves.set(id, crypto.randomUUID());
          corpo.chave_operacao = chaves.get(id);
        }
        const res = await fetch("/api/tickets/" + id + "/" + acao, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(corpo),
          signal: AbortSignal.timeout(15000)
        });
        const resultado = await res.json().catch(() => null);
        if (res.ok || (res.status >= 400 && res.status < 500)) chaves.delete(id);
        if (res.ok && resultado?.ticket_id != null) {
          avisar(mensagem, "Ação registrada no ticket nº " + resultado.ticket_id + ".");
          registrarLog("INFO", "Ticket #" + resultado.ticket_id + ": ação '" + acao + "' registrada.");
          if (typeof aoAtualizar === "function") await aoAtualizar(resultado.ticket_id);
          else await carregarLista(resultado.ticket_id, false);
        } else {
          avisar(mensagem, resultado?.mensagem || "Ação não concluída.", "warn");
        }
      } catch {
        avisar(mensagem, "Sem confirmação. Confira a fila antes de tentar novamente.", "error");
      } finally {
        controle.disabled = false;
      }
    });
    destino.append(controle);
  }
  if (ticket.estado === "aguarda_aprovacao") botaoAcao("Aprovar e imprimir", "aprovar", {}, true);
  if (["falhou", "simulado", "enviado"].includes(ticket.estado)) botaoAcao("Reimprimir", "reimprimir");
  if (ticket.estado === "incerto") {
    botaoAcao("Conferi e saiu", "conferir", { saiu: true }, true);
    botaoAcao("Conferi e não saiu", "conferir", { saiu: false });
  }
}

export async function carregarLista(selecionado, notificar = false) {
  const atual = ++versao;
  try {
    const tickets = await fetchJson("tickets");
    if (atual !== versao) return null;
    const alvo = selecionado ?? ticketAtualId ?? tickets[0]?.id ?? null;
    let ticketDetalhe = null;
    if (alvo && !tickets.some(t => t.id === Number(alvo))) {
      try {
        ticketDetalhe = await fetchJson("tickets/" + alvo);
        if (atual !== versao) return null;
        tickets.push(ticketDetalhe);
      } catch {
        // Ticket não encontrado; mantém lista recente.
      }
    }
    lista.replaceChildren();
    lista.disabled = !tickets.length;
    if (!tickets.length) {
      ticketAtualId = null;
      controles.replaceChildren();
      previa.replaceChildren();
      previa.classList.remove("is-change", "is-wide");
      titulo.textContent = "Ticket";
      titulo.removeAttribute("title");
      avisar(estadoEl, "Nenhum ticket emitido.");
      if (previaTeste) previaTeste.replaceChildren();
      return null;
    }
    for (const ticket of tickets) {
      const cli = clienteTicket(ticket);
      const rotulo = "Nº " + ticket.id + " · " + origemTicket(ticket) +
        (cli.principal ? " · " + cli.principal : "") +
        " · " + (estados[ticket.estado] ?? ticket.estado);
      lista.add(new Option(rotulo, String(ticket.id)));
    }
    const escolhido = tickets.some(t => t.id === Number(alvo)) ? Number(alvo) : tickets[0].id;
    lista.value = String(escolhido);
    ticketAtualId = escolhido;
    const ticket = ticketDetalhe && ticketDetalhe.id === escolhido ? ticketDetalhe : await fetchJson("tickets/" + escolhido);
    if (atual !== versao) return null;
    exibirDetalhe(ticket, notificar);
    const ultimoTeste = tickets.find(t => t.tipo === "teste");
    if (previaTeste) {
      if (ultimoTeste) {
        const detTeste = ultimoTeste.id === ticket.id ? ticket : await fetchJson("tickets/" + ultimoTeste.id);
        if (atual === versao) renderizarPrevia(previaTeste, detTeste);
      } else {
        previaTeste.replaceChildren();
      }
    }
    return ticket;
  } catch {
    if (atual === versao) avisar(estadoEl, "Não foi possível consultar a impressão.", "error");
    return null;
  }
}

function exibirDetalhe(ticket, notificar) {
  controles.replaceChildren();
  const cli = clienteTicket(ticket);
  titulo.textContent = origemTicket(ticket) +
    (cli.principal ? " · " + cli.principal : "") +
    " · Ticket #" + ticket.id;
  titulo.title = cli.secundario
    ? origemTicket(ticket) + " · " + cli.principal + " (" + cli.secundario + ") · Ticket #" + ticket.id
    : titulo.textContent;
  bobina.textContent = ticket.previa?.colunas === 48 ? "80mm · 48 col" : "58mm · 32 col";
  const tipoErro = ticket.estado === "falhou" || ticket.estado === "incerto" ? "error"
    : ticket.estado === "aguarda_aprovacao" ? "warn" : "";
  avisar(estadoEl, [
    ticket.copia_de ? "Cópia de nº " + ticket.copia_de : "",
    ticket.transporte.toUpperCase(),
    estados[ticket.estado] ?? ticket.estado,
    ticket.erro
  ].filter(Boolean).join(" · "), tipoErro);
  comandos(controles, ticket, avisoTicket, async novoId => {
    await carregarLista(novoId, true);
  });
  renderizarPrevia(previa, ticket);
  if (notificar) {
    window.dispatchEvent(new CustomEvent("balcao:ticket-selecionado", { detail: ticket }));
  }
}

export async function verTicket(id, opcoes = {}) {
  if (!id) return null;
  if (opcoes.navegar) mostrarTela("pedidos");
  if (opcoes.limparAviso !== false) avisar(avisoTicket, "");
  return carregarLista(Number(id), opcoes.notificar ?? false);
}

botaoTeste?.addEventListener("click", async () => {
  botaoTeste.disabled = true;
  chaveTeste ??= crypto.randomUUID();
  avisar(avisoTeste, "Registrando cupom de teste…");
  try {
    const { ticket_id } = await fetchJson("impressora/teste", {
      method: "POST",
      body: { chave_operacao: chaveTeste },
      signal: AbortSignal.timeout(15000)
    });
    chaveTeste = null;
    avisar(avisoTeste, "Teste nº " + ticket_id + " registrado com a configuração salva.");
    registrarLog("INFO", "Cupom de teste #" + ticket_id + " enviado à fila.");
    const ticket = await carregarLista(ticket_id, false);
    if (ticket && previaTeste) renderizarPrevia(previaTeste, ticket);
  } catch {
    avisar(avisoTeste, "Sem confirmação. Clique novamente para consultar o mesmo teste.", "error");
  } finally {
    botaoTeste.disabled = false;
  }
});

lista?.addEventListener("change", () => {
  avisar(avisoTicket, "");
  void carregarLista(Number(lista.value), true);
});

eventos.addEventListener("open", () => { void carregarLista(ticketAtualId, false); });
eventos.addEventListener("ticket.atualizado", () => { void carregarLista(ticketAtualId, false); });
eventos.addEventListener("pedidos.limpos", () => { void carregarLista(null, false); });
void carregarLista(null, false);
