import { importarItens } from "./importar-itens.js";
import { avisar, eventos, fetchJson, horaLocal, mostrarTela, normalizar, pad3, parseCentavos, reais, registrarLog } from "./api.js";

const buscar = seletor => document.querySelector(seletor);
const precos = buscar("#precos");
const listaItens = buscar("#itens");
const formulario = buscar("#venda");
const confirmar = buscar("#confirmar");
const resultado = buscar("#resultado");
const chkBaixa = buscar("#chkBaixaEstoque");
const diaInput = buscar("#dia");
const vendasNotice = buscar("#vendasNotice");
const vendasTbody = buscar("#vendasTbody");
const btnFechamentoCaixa = buscar("#btnFechamentoCaixa");
const btnFechamentoVendas = buscar("#btnFechamentoVendas");

const itens = [];
const chavesReimpressao = new Map();
const chavesFechamento = new Map();
let vinculo = null;
let pendente = null;
let enviando = false;
let acompanharHoje = true;
let consultaCatalogo = 0;
let versaoResumo = 0;

function criar(tag, texto = "", classe = "") {
  const el = document.createElement(tag);
  if (texto) el.textContent = texto;
  if (classe) el.className = classe;
  return el;
}

function limparTextoCliente(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto || /@(?:lid|s\.whatsapp\.net|c\.us)\b/i.test(texto)) return "";
  return texto;
}

function clienteResumo(obj) {
  const telefone = limparTextoCliente(obj?.telefone_cliente);
  const nome = limparTextoCliente(obj?.nome_cliente) || limparTextoCliente(obj?.nome_contato);
  const principal = limparTextoCliente(obj?.cliente_principal) || telefone || nome || "";
  const secBruto = limparTextoCliente(obj?.cliente_secundario) ||
    (telefone && nome && normalizar(nome) !== normalizar(telefone) ? nome : "");
  const secundario = normalizar(secBruto) !== normalizar(principal) ? secBruto : "";
  return { principal, secundario };
}

function limparImportacao() {
  vinculo = null;
  buscar("#vinculo").textContent = "";
  buscar("#vinculoWrap").hidden = true;
  itens.length = 0;
  formulario.reset();
  chkBaixa.checked = false;
  chkBaixa.indeterminate = false;
  mostrarItens();
}

buscar("#descartar").addEventListener("click", () => {
  if (pendente) return;
  limparImportacao();
  avisar(resultado, "");
});

buscar("#btnClearComanda").addEventListener("click", () => {
  if (pendente) return;
  limparImportacao();
  avisar(resultado, "");
});

export async function importar(pedido) {
  if (pendente || itens.length || vinculo) {
    throw new Error("Conclua ou limpe a comanda atual antes de importar.");
  }
  if (pedido.venda_id || pedido.estado === "cancelado") {
    throw new Error("Pedido indisponível para venda.");
  }
  const produtos = await fetchJson("produtos?ativos=1");
  if (pendente || itens.length || vinculo) return;
  vinculo = {
    pedido_id: pedido.id,
    versao_pedido: pedido.alteracoes.at(-1)?.id ?? 0,
    produtos
  };
  const cli = clienteResumo(pedido);
  const ident = cli.principal
    ? " · " + cli.principal + (cli.secundario ? " (" + cli.secundario + ")" : "")
    : "";
  buscar("#vinculo").textContent = "Pedido #" + pad3(pedido.id) + ident + " · Confira itens, preços e associações.";
  buscar("#vinculoWrap").hidden = false;
  buscar("#pagamento").value = pedido.atual.pagamento || "";
  buscar("#observacao").value = pedido.atual.observacoes || "";
  avisar(resultado, "");
  itens.push(...importarItens(pedido.atual.itens, produtos));
  mostrarItens();
  mostrarTela("caixa");
  const primeiroPrecoVazio = Array.from(listaItens.querySelectorAll("input.cmd-assoc-price"))
    .find(el => !el.value.trim());
  if (primeiroPrecoVazio) {
    primeiroPrecoVazio.focus();
    primeiroPrecoVazio.select();
  }
}

function sincronizarBaixaGeral() {
  const catalogItems = itens.filter(i => i.produto_id !== null);
  if (!catalogItems.length) {
    chkBaixa.indeterminate = false;
    return;
  }
  const marcadas = catalogItems.filter(i => i.baixar_estoque).length;
  chkBaixa.checked = marcadas === catalogItems.length;
  chkBaixa.indeterminate = marcadas > 0 && marcadas < catalogItems.length;
}

chkBaixa.addEventListener("change", () => {
  chkBaixa.indeterminate = false;
  for (const item of itens) {
    if (item.produto_id !== null) item.baixar_estoque = chkBaixa.checked;
  }
  mostrarItens();
});

function atualizarTotal() {
  const total = itens.reduce((soma, item) => soma + item.quantidade * (item.unitario_centavos ?? 0), 0);
  const valido = Number.isSafeInteger(total) &&
    itens.every(item => item.quantidade > 0 && Number.isSafeInteger(item.unitario_centavos));
  buscar("#total").textContent = valido ? reais(total) : "Confira os valores";
  confirmar.disabled = enviando || !itens.length || !valido;
}

function linhaAssociacao(item, subtotalEl) {
  const trAssoc = document.createElement("tr");
  trAssoc.className = "cmd-assoc-row";
  const td = document.createElement("td");
  td.colSpan = 4;
  const wrap = criar("div", "", "cmd-assoc-controls");

  if (item.importado) {
    const sel = document.createElement("select");
    sel.className = "select cmd-assoc-select";
    sel.disabled = Boolean(pendente);
    sel.setAttribute("aria-label", "Associar produto a " + item.nome);
    sel.add(new Option("Avulso · informe preço", ""));
    for (const p of vinculo.produtos) {
      sel.add(new Option(p.nome + " · " + reais(p.preco_centavos), String(p.id)));
    }
    sel.value = item.produto_id !== null ? String(item.produto_id) : "";
    sel.addEventListener("change", () => {
      const p = vinculo.produtos.find(prod => prod.id === Number(sel.value));
      item.produto_id = p?.id ?? null;
      item.unitario_centavos = p?.preco_centavos ?? null;
      item.baixar_estoque = p ? chkBaixa.checked && !chkBaixa.indeterminate : false;
      mostrarItens();
    });
    wrap.append(sel);

    if (item.produto_id === null) {
      const preco = document.createElement("input");
      preco.type = "text";
      preco.className = "input mono cmd-assoc-price";
      preco.required = true;
      preco.disabled = Boolean(pendente);
      preco.inputMode = "decimal";
      preco.placeholder = "Preço (R$)";
      preco.setAttribute("aria-label", "Preço unitário em reais de " + item.nome);
      if (item.unitario_centavos !== null) {
        preco.value = (item.unitario_centavos / 100).toFixed(2).replace(".", ",");
      }
      preco.addEventListener("input", () => {
        item.unitario_centavos = parseCentavos(preco.value);
        subtotalEl.textContent = item.unitario_centavos === null ? "—" : reais(item.quantidade * item.unitario_centavos);
        atualizarTotal();
      });
      wrap.append(preco);
    }
  }

  if (item.produto_id !== null) {
    const label = criar("label", "", "check-label text-sm");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = item.baixar_estoque;
    chk.disabled = Boolean(pendente);
    chk.addEventListener("change", () => {
      item.baixar_estoque = chk.checked;
      sincronizarBaixaGeral();
    });
    label.append(chk, "Baixar estoque");
    wrap.append(label);
  } else {
    wrap.append(criar(
      "span",
      "Avulso — ao confirmar com preço > R$ 0,00, será salvo automaticamente no Estoque.",
      "cmd-avulso-note"
    ));
  }

  td.append(wrap);
  trAssoc.append(td);
  return trAssoc;
}

function mostrarItens() {
  listaItens.replaceChildren();
  if (!itens.length) {
    const tr = document.createElement("tr");
    const td = criar("td", "Nenhum item na comanda", "cell-empty");
    td.colSpan = 4;
    tr.append(td);
    listaItens.append(tr);
    sincronizarBaixaGeral();
    atualizarTotal();
    return;
  }

  itens.forEach((item, idx) => {
    const tr = document.createElement("tr");

    const tdNome = criar("td", item.nome);
    tdNome.title = item.nome + (item.unitario_centavos !== null ? " · " + reais(item.unitario_centavos) + " un." : "");

    const tdQtd = document.createElement("td");
    const ctrl = criar("div", "", "comanda-qty-ctrl");
    const menos = criar("button", "−", "btn btn-icon");
    menos.type = "button";
    menos.disabled = Boolean(pendente);
    menos.setAttribute("aria-label", "Diminuir quantidade de " + item.nome);
    menos.addEventListener("click", () => {
      if (item.quantidade <= 1) itens.splice(idx, 1);
      else item.quantidade -= 1;
      mostrarItens();
    });
    const qtdSpan = criar("span", String(item.quantidade), "mono comanda-qty-val");
    const mais = criar("button", "+", "btn btn-icon");
    mais.type = "button";
    mais.disabled = Boolean(pendente);
    mais.setAttribute("aria-label", "Aumentar quantidade de " + item.nome);
    mais.addEventListener("click", () => {
      item.quantidade += 1;
      mostrarItens();
    });
    ctrl.append(menos, qtdSpan, mais);
    tdQtd.append(ctrl);

    const tdSub = criar("td", item.unitario_centavos === null ? "—" : reais(item.quantidade * item.unitario_centavos), "mono");

    const tdDel = document.createElement("td");
    const del = criar("button", "×", "btn btn-icon");
    del.type = "button";
    del.disabled = Boolean(pendente);
    del.setAttribute("aria-label", "Remover " + item.nome);
    del.addEventListener("click", () => {
      itens.splice(idx, 1);
      mostrarItens();
    });
    tdDel.append(del);

    tr.append(tdNome, tdQtd, tdSub, tdDel);
    listaItens.append(tr);

    listaItens.append(linhaAssociacao(item, tdSub));
  });

  sincronizarBaixaGeral();
  atualizarTotal();
}

function adicionar(produto_id, nome, unitario_centavos) {
  if (pendente) return;
  avisar(resultado, "");
  const existente = produto_id !== null
    ? itens.find(i => !i.importado && i.produto_id === produto_id && i.unitario_centavos === unitario_centavos)
    : null;
  if (existente) {
    existente.quantidade += 1;
  } else {
    itens.push({
      produto_id,
      nome,
      unitario_centavos,
      quantidade: 1,
      baixar_estoque: produto_id !== null && chkBaixa.checked && !chkBaixa.indeterminate
    });
  }
  mostrarItens();
}

buscar("#avulso").addEventListener("submit", evento => {
  evento.preventDefault();
  if (pendente) return;
  const nome = buscar("#descricao").value.trim();
  const centavos = parseCentavos(buscar("#preco").value);
  if (!nome || centavos === null) {
    avisar(resultado, "Confira o nome e o preço do item avulso.", "warn");
    return;
  }
  adicionar(null, nome, centavos);
  evento.target.reset();
  buscar("#descricao").focus();
});

async function listarPrecos() {
  const atual = ++consultaCatalogo;
  const termo = buscar("#busca").value.trim();
  try {
    const produtos = await fetchJson("produtos?ativos=1&q=" + encodeURIComponent(termo));
    if (atual !== consultaCatalogo) return;
    precos.replaceChildren();
    if (!produtos.length) {
      const tr = document.createElement("tr");
      const td = criar("td", termo ? "Nenhum produto encontrado." : "Nenhum produto cadastrado (o caixa funciona com itens avulsos).", "cell-empty");
      td.colSpan = 5;
      tr.append(td);
      precos.append(tr);
      return;
    }
    for (const produto of produtos) {
      const tr = document.createElement("tr");
      tr.className = "clickable";
      tr.tabIndex = 0;

      const tdCod = criar("td", produto.codigo || "—", "mono text-muted");
      const tdNome = document.createElement("td");
      tdNome.title = produto.nome;
      tdNome.append(criar("strong", produto.nome));
      const tdPreco = criar("td", reais(produto.preco_centavos), "mono");
      const baixo = produto.estoque <= produto.estoque_minimo;
      const tdEst = criar("td", String(produto.estoque), "mono" + (baixo ? " text-warn" : ""));
      const tdAcao = document.createElement("td");
      const btn = criar("button", "+ Add", "btn btn-xs");
      btn.type = "button";
      btn.disabled = Boolean(pendente);
      btn.setAttribute("aria-label", "Adicionar " + produto.nome);
      btn.addEventListener("click", ev => {
        ev.stopPropagation();
        adicionar(produto.id, produto.nome, produto.preco_centavos);
      });
      tdAcao.append(btn);

      tr.addEventListener("click", () => adicionar(produto.id, produto.nome, produto.preco_centavos));
      tr.addEventListener("keydown", ev => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          adicionar(produto.id, produto.nome, produto.preco_centavos);
        }
      });

      tr.append(tdCod, tdNome, tdPreco, tdEst, tdAcao);
      precos.append(tr);
    }
  } catch {
    if (atual !== consultaCatalogo) return;
    precos.replaceChildren();
    const tr = document.createElement("tr");
    const td = criar("td", "Não foi possível consultar a lista de preços.", "cell-empty");
    td.colSpan = 5;
    tr.append(td);
    precos.append(tr);
  }
}

function bloquear(edicaoBloqueada) {
  for (const el of document.querySelectorAll("#screen-caixa #precos button, #screen-caixa #avulso input, #screen-caixa #avulso button, #descartar, #btnClearComanda, #pagamento, #observacao, #chkBaixaEstoque, #imprimir")) {
    el.disabled = edicaoBloqueada;
  }
  confirmar.textContent = enviando ? "Registrando…" : edicaoBloqueada ? "Tentar novamente" : "Registrar Venda";
  mostrarItens();
}

formulario.addEventListener("submit", async evento => {
  evento.preventDefault();
  if (confirmar.disabled) return;
  const pagamento = buscar("#pagamento").value.trim();
  if (!pagamento) {
    avisar(resultado, "Informe a forma de pagamento.", "warn");
    buscar("#pagamento").focus();
    return;
  }
  pendente ??= JSON.stringify({
    chave_operacao: crypto.randomUUID(),
    pedido_id: vinculo?.pedido_id ?? null,
    versao_pedido: vinculo?.versao_pedido,
    imprimir: buscar("#imprimir").checked,
    pagamento,
    observacao: buscar("#observacao").value.trim(),
    itens: itens.map(({ nome, importado, ...item }) => item.produto_id === null ? { ...item, nome } : item)
  });
  enviando = true;
  bloquear(true);
  avisar(resultado, "Registrando venda…");
  try {
    const res = await fetch("/api/vendas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: pendente,
      signal: AbortSignal.timeout(15000)
    });
    const dados = await res.json().catch(() => null);
    if (res.ok && dados) {
      let msg = "Venda nº " + dados.id + " registrada por " + reais(dados.total_centavos) + ".";
      if (dados.ticket_id) msg += " Comprovante #" + dados.ticket_id + " na fila.";
      avisar(resultado, msg);
      registrarLog("INFO", "Venda #" + dados.id + " registrada (" + reais(dados.total_centavos) + ").");
      limparImportacao();
      void atualizarResumo();
    } else if ([400, 404, 409, 413].includes(res.status)) {
      avisar(resultado, dados?.mensagem || "Confira os dados da venda.", "warn");
    } else {
      throw new Error();
    }
    pendente = null;
    void listarPrecos();
  } catch {
    avisar(resultado, "Sem confirmação do servidor. Tente novamente para conferir a mesma venda.", "error");
  } finally {
    enviando = false;
    bloquear(Boolean(pendente));
  }
});

async function imprimirFechamento(origem, dia, avisoDestino, botao) {
  if (!botao || botao.disabled) return;
  botao.disabled = true;
  const chaveMapa = origem + ":" + (dia || "hoje");
  if (!chavesFechamento.has(chaveMapa)) {
    chavesFechamento.set(chaveMapa, crypto.randomUUID());
  }
  const corpo = { chave_operacao: chavesFechamento.get(chaveMapa) };
  if (dia) corpo.dia = dia;
  avisar(avisoDestino, "Enviando fechamento de caixa para impressão…");
  try {
    const res = await fetch("/api/impressora/fechamento", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(15000)
    });
    const dados = await res.json().catch(() => null);
    if (res.ok || (res.status >= 400 && res.status < 500)) {
      chavesFechamento.delete(chaveMapa);
    }
    if (res.ok && dados) {
      avisar(avisoDestino, "Fechamento de caixa #" + dados.ticket_id + " enviado para impressão.");
      registrarLog(
        "INFO",
        "Fechamento de caixa #" + dados.ticket_id + (dia ? " (" + dia + ")" : "") + " enviado para impressão."
      );
    } else if (res.status >= 400 && res.status < 500) {
      avisar(avisoDestino, dados?.mensagem || "Não foi possível imprimir o fechamento de caixa.", "warn");
    } else {
      throw new Error();
    }
  } catch {
    avisar(avisoDestino, "Sem confirmação do servidor. Clique novamente para repetir o fechamento.", "error");
  } finally {
    botao.disabled = false;
  }
}

btnFechamentoCaixa?.addEventListener("click", () => {
  void imprimirFechamento("caixa", undefined, resultado, btnFechamentoCaixa);
});

btnFechamentoVendas?.addEventListener("click", () => {
  const dia = diaInput.value || undefined;
  void imprimirFechamento("vendas", dia, vendasNotice, btnFechamentoVendas);
});

async function reimprimirComprovante(ticketId, botao) {
  botao.disabled = true;
  if (!chavesReimpressao.has(ticketId)) chavesReimpressao.set(ticketId, crypto.randomUUID());
  try {
    const res = await fetch("/api/tickets/" + ticketId + "/reimprimir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chave_operacao: chavesReimpressao.get(ticketId) }),
      signal: AbortSignal.timeout(15000)
    });
    const dados = await res.json().catch(() => null);
    if (res.ok || (res.status >= 400 && res.status < 500)) chavesReimpressao.delete(ticketId);
    if (res.ok && dados) {
      avisar(vendasNotice, "Comprovante #" + dados.ticket_id + " enviado para impressão.");
      registrarLog("INFO", "Reimpressão do comprovante #" + dados.ticket_id + " solicitada.");
    } else {
      avisar(vendasNotice, dados?.mensagem || "Não foi possível reimprimir.", "warn");
    }
  } catch {
    avisar(vendasNotice, "Sem confirmação. Clique novamente para repetir.", "error");
  } finally {
    botao.disabled = false;
  }
}

async function atualizarResumo() {
  const atual = ++versaoResumo;
  const query = acompanharHoje ? "" : "?dia=" + encodeURIComponent(diaInput.value);
  try {
    const [resumo, historico] = await Promise.all([
      fetchJson("vendas/resumo" + query),
      fetchJson("vendas/historico" + query)
    ]);
    if (atual !== versaoResumo) return;
    diaInput.value = resumo.dia;

    let pix = 0;
    let dinheiro = 0;
    let cartao = 0;
    const outros = [];
    for (const grupo of resumo.por_pagamento) {
      const chave = normalizar(grupo.pagamento);
      if (chave === "pix") pix += grupo.total_centavos;
      else if (chave === "dinheiro") dinheiro += grupo.total_centavos;
      else if (chave.includes("cartao") || chave.includes("debito") || chave.includes("credito")) {
        cartao += grupo.total_centavos;
      } else {
        outros.push(grupo.pagamento + ": " + reais(grupo.total_centavos));
      }
    }

    buscar("#kpiTotal").textContent = reais(resumo.total_centavos);
    buscar("#kpiCount").textContent = String(resumo.quantidade);
    buscar("#kpiPix").textContent = reais(pix);
    buscar("#kpiDinheiro").textContent = reais(dinheiro);
    buscar("#kpiCartao").textContent = reais(cartao);

    const textoResumo = resumo.quantidade + (resumo.quantidade === 1 ? " venda registrada" : " vendas registradas") +
      (outros.length ? " · Outros: " + outros.join(", ") : "");
    buscar("#resumo").textContent = textoResumo;

    vendasTbody.replaceChildren();
    if (!historico.vendas.length) {
      const tr = document.createElement("tr");
      const td = criar("td", "Nenhuma venda registrada nesta data.", "cell-empty");
      td.colSpan = 6;
      tr.append(td);
      vendasTbody.append(tr);
      return;
    }

    for (const v of historico.vendas) {
      const tr = document.createElement("tr");
      const tdHora = criar("td", horaLocal(v.criada_em), "mono");
      const tdOrig = document.createElement("td");
      if (v.pedido_id) {
        const cli = clienteResumo(v);
        tdOrig.className = "cli-cell";
        tdOrig.append(criar("span", "WhatsApp #" + pad3(v.pedido_id), "cli-main"));
        if (cli.principal) {
          tdOrig.append(criar("span", cli.principal, "cli-sub mono text-muted"));
          tdOrig.title = "WhatsApp #" + pad3(v.pedido_id) + " · " + cli.principal +
            (cli.secundario ? " (" + cli.secundario + ")" : "");
        } else {
          tdOrig.title = "WhatsApp #" + pad3(v.pedido_id);
        }
      } else {
        tdOrig.textContent = "Caixa Manual";
      }
      const desc = v.itens.map(i => i.quantidade + "x " + i.nome).join(", ");
      const tdItens = criar("td", desc);
      tdItens.title = v.observacao ? desc + " · Obs: " + v.observacao : desc;
      const tdPgto = criar("td", v.pagamento);
      const tdTotal = document.createElement("td");
      tdTotal.className = "mono";
      tdTotal.append(criar("strong", reais(v.total_centavos)));
      const tdAcao = document.createElement("td");
      if (v.ticket_id !== null) {
        const btn = criar("button", "Reimprimir", "btn btn-xs");
        btn.type = "button";
        btn.addEventListener("click", () => { void reimprimirComprovante(v.ticket_id, btn); });
        tdAcao.append(btn);
      } else {
        tdAcao.append(criar("span", "—", "text-muted"));
      }
      tr.append(tdHora, tdOrig, tdItens, tdPgto, tdTotal, tdAcao);
      vendasTbody.append(tr);
    }
  } catch {
    if (atual !== versaoResumo) return;
    buscar("#resumo").textContent = "Não foi possível consultar o resumo.";
    vendasTbody.replaceChildren();
    const tr = document.createElement("tr");
    const td = criar("td", "Não foi possível carregar o histórico de vendas.", "cell-empty");
    td.colSpan = 6;
    tr.append(td);
    vendasTbody.append(tr);
  }
}

function agendarVirada() {
  const amanha = new Date();
  amanha.setHours(24, 0, 0, 0);
  setTimeout(() => {
    if (acompanharHoje) void atualizarResumo();
    agendarVirada();
  }, Math.max(1000, amanha.getTime() - Date.now()));
}

buscar("#busca").addEventListener("input", () => { void listarPrecos(); });
diaInput.addEventListener("change", () => {
  acompanharHoje = !diaInput.value;
  void atualizarResumo();
});
buscar("#hoje").addEventListener("click", () => {
  acompanharHoje = true;
  void atualizarResumo();
});

mostrarItens();
agendarVirada();
void listarPrecos();
void atualizarResumo();

eventos.addEventListener("open", () => { void listarPrecos(); void atualizarResumo(); });
eventos.addEventListener("produto.atualizado", () => { void listarPrecos(); });
eventos.addEventListener("estoque.atualizado", () => { void listarPrecos(); });
eventos.addEventListener("venda.criada", () => { void atualizarResumo(); });
