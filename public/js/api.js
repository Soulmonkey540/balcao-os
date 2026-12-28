export const eventos = new EventSource("/api/eventos");
export const chaveTema = "balcao-tema";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const telas = ["pedidos", "caixa", "vendas", "config", "boas-vindas"];

export function pad3(num) {
  return String(num).padStart(3, "0");
}

export function normalizar(texto) {
  return String(texto ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function reais(centavos) {
  return moeda.format(centavos / 100);
}

export function horaLocal(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

function horaComSegundos() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map(n => String(n).padStart(2, "0"))
    .join(":");
}

export function parseCentavos(texto) {
  const limpo = String(texto ?? "").trim();
  if (!/^\d+([.,]\d{1,2})?$/.test(limpo)) return null;
  const [inteiro, fracao = ""] = limpo.split(/[.,]/);
  const valor = Number(inteiro + fracao.padEnd(2, "0"));
  return Number.isSafeInteger(valor) ? valor : null;
}

export function lerTema() {
  try {
    const salvo = window.localStorage.getItem(chaveTema);
    return salvo === "light" || salvo === "dark" || salvo === "auto" ? salvo : "auto";
  } catch {
    return "auto";
  }
}

export function aplicarTema(tema) {
  const valido = tema === "light" || tema === "dark" || tema === "auto" ? tema : "auto";
  document.documentElement.dataset.theme = valido;
  try {
    window.localStorage.setItem(chaveTema, valido);
  } catch {
    // Sem acesso a localStorage; mantém modo em memória.
  }
  return valido;
}

export function mostrarTela(nome) {
  if (!telas.includes(nome)) return;
  const emBoasVindas = nome === "boas-vindas";
  const topbar = document.getElementById("mainTopbar");
  const statusbar = document.getElementById("mainStatusbar");
  if (topbar) topbar.hidden = emBoasVindas;
  if (statusbar) statusbar.hidden = emBoasVindas;
  for (const id of telas) {
    const sec = document.getElementById("screen-" + id);
    if (sec) sec.hidden = id !== nome;
  }
  for (const btn of document.querySelectorAll(".nav-tab[data-tab]")) {
    btn.classList.toggle("active", btn.dataset.tab === nome);
  }
}

export function registrarLog(nivel, mensagem) {
  const box = document.getElementById("diagLogBox");
  if (!box) return;
  const linha = document.createElement("div");
  linha.textContent = "[" + horaComSegundos() + "] " + String(nivel).padEnd(5, " ") + " " + mensagem;
  box.append(linha);
  while (box.childElementCount > 120) box.firstElementChild?.remove();
  box.scrollTop = box.scrollHeight;
}

export function limparLog() {
  document.getElementById("diagLogBox")?.replaceChildren();
}

export function avisar(elemento, texto, tipo = "") {
  if (!elemento) return;
  elemento.textContent = texto;
  elemento.classList.remove("is-error", "is-warn");
  if (tipo === "error") elemento.classList.add("is-error");
  if (tipo === "warn") elemento.classList.add("is-warn");
}

export async function fetchJson(rota, opcoes = {}) {
  const url = rota.startsWith("/") ? rota : "/api/" + rota;
  const headers = new Headers(opcoes.headers ?? {});
  const init = { ...opcoes, headers };
  if (init.body !== undefined && typeof init.body !== "string") {
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(init.body);
  }
  const resposta = await fetch(url, init);
  let dados = null;
  try {
    dados = await resposta.json();
  } catch {
    dados = null;
  }
  if (!resposta.ok) {
    const erro = new Error(dados?.mensagem || "Falha ao consultar o servidor local.");
    erro.status = resposta.status;
    erro.definitiva = resposta.status >= 400 && resposta.status < 500;
    throw erro;
  }
  return dados;
}

aplicarTema(lerTema());
window.addEventListener("storage", evento => {
  if (evento.key === chaveTema) aplicarTema(lerTema());
});
