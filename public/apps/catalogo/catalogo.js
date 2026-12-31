import { avisar, eventos, fetchJson, parseCentavos, reais } from "/js/api.js";

const titulo = document.querySelector("#stockTitle");
const formulario = document.querySelector("#stockForm");
const editIdInput = document.querySelector("#stkEditId");
const codeInput = document.querySelector("#stkCode");
const nameInput = document.querySelector("#stkName");
const priceInput = document.querySelector("#stkPrice");
const qtyInput = document.querySelector("#stkQty");
const minInput = document.querySelector("#stkMin");
const submitBtn = document.querySelector("#stkSubmitBtn");
const cancelBtn = document.querySelector("#stkCancelEdit");

const busca = document.querySelector("#busca");
const todos = document.querySelector("#todos");
const aviso = document.querySelector("#aviso");
const countLabel = document.querySelector("#stkCount");
const tabela = document.querySelector("#stkTbody");
const btnImportXlsx = document.querySelector("#btnImportXlsx");
const inputImportFile = document.querySelector("#stkImportFile");
const importDetalhes = document.querySelector("#stkImportDetalhes");
const regrasDica = document.querySelector("#stkRegrasDica");
const dicaFechar = document.querySelector("#stkDicaFechar");

const LIMITE_XLSX_BYTES = 5 * 1024 * 1024;
const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const pendentes = new Map();
let edicao = null;
let consulta = 0;
let sseOffline = false;

function limparFormulario() {
  titulo.textContent = "Cadastro de produto";
  edicao = null;
  formulario.reset();
  editIdInput.value = "";
  qtyInput.value = "0";
  minInput.value = "0";
  submitBtn.textContent = "Salvar Item";
  cancelBtn.hidden = true;
}

function carregarEdicao(produto) {
  titulo.textContent = "Editar produto";
  edicao = produto;
  editIdInput.value = String(produto.id);
  codeInput.value = produto.codigo ?? "";
  nameInput.value = produto.nome;
  priceInput.value = (produto.preco_centavos / 100).toFixed(2).replace(".", ",");
  qtyInput.value = String(produto.estoque);
  minInput.value = String(produto.estoque_minimo);
  submitBtn.textContent = "Atualizar";
  cancelBtn.hidden = false;
  nameInput.focus();
}

formulario.addEventListener("submit", async evento => {
  evento.preventDefault();
  const preco_centavos = parseCentavos(priceInput.value);
  if (preco_centavos === null) {
    avisar(aviso, "Informe um preço válido com até duas casas decimais.", "warn");
    priceInput.focus();
    return;
  }
  const dados = {
    nome: nameInput.value.trim(),
    codigo: codeInput.value.trim() || null,
    preco_centavos,
    estoque: qtyInput.valueAsNumber,
    estoque_minimo: minInput.valueAsNumber
  };
  if (!dados.nome || !Number.isSafeInteger(dados.estoque) || dados.estoque < 0 ||
      !Number.isSafeInteger(dados.estoque_minimo) || dados.estoque_minimo < 0) {
    avisar(aviso, "Confira nome, estoque e mínimo do produto.", "warn");
    return;
  }
  if (edicao) {
    for (const chave of Object.keys(dados)) {
      if (dados[chave] === edicao[chave]) delete dados[chave];
    }
    if (!Object.keys(dados).length) {
      limparFormulario();
      return;
    }
  }
  submitBtn.disabled = true;
  try {
    await fetchJson(edicao ? "produtos/" + edicao.id : "produtos", {
      method: edicao ? "PATCH" : "POST",
      body: dados
    });
    limparFormulario();
    avisar(aviso, "Produto salvo.");
    void carregar();
  } catch (falha) {
    avisar(aviso, falha.definitiva ? falha.message : "Confira o cadastro antes de tentar novamente.", "error");
  } finally {
    submitBtn.disabled = false;
  }
});

cancelBtn.addEventListener("click", () => {
  limparFormulario();
  avisar(aviso, "");
});

async function ajustar(produto, delta) {
  const { id } = produto;
  const anterior = pendentes.get(id);
  if (anterior?.enviando) return;
  const movimento = anterior?.dados ?? { delta, chave_operacao: crypto.randomUUID() };
  pendentes.set(id, { dados: movimento, enviando: true });
  try {
    await fetchJson("produtos/" + id + "/movimentos", {
      method: "POST",
      body: movimento,
      signal: AbortSignal.timeout(15000)
    });
    pendentes.delete(id);
    avisar(aviso, "Estoque atualizado.");
  } catch (falha) {
    if (falha.definitiva) {
      pendentes.delete(id);
      avisar(aviso, falha.message, "warn");
    } else {
      pendentes.get(id).enviando = false;
      avisar(aviso, "Resposta indisponível. Repita o ajuste para conferir o saldo.", "error");
    }
  }
  void carregar();
}

async function alterarDisponibilidade(produto, ativo, botaoEl) {
  if (botaoEl) botaoEl.disabled = true;
  try {
    await fetchJson("produtos/" + produto.id + "/disponibilidade", {
      method: "PATCH",
      body: { ativo }
    });
    if (!ativo && edicao?.id === produto.id) limparFormulario();
    avisar(
      aviso,
      ativo
        ? "“" + produto.nome + "” disponível novamente."
        : "“" + produto.nome + "” marcado como esgotado hoje."
    );
    void carregar();
  } catch (falha) {
    avisar(aviso, falha.definitiva ? falha.message : "Não foi possível atualizar a disponibilidade do produto.", "error");
  } finally {
    if (botaoEl) botaoEl.disabled = false;
  }
}

async function desativar(produto, botaoEl) {
  if (!confirm("Desativar o produto “" + produto.nome + "”?")) return;
  if (botaoEl) botaoEl.disabled = true;
  try {
    await fetchJson("produtos/" + produto.id, {
      method: "PATCH",
      body: { ativo: false }
    });
    if (edicao?.id === produto.id) limparFormulario();
    avisar(aviso, "Produto desativado.");
    void carregar();
  } catch (falha) {
    avisar(aviso, falha.definitiva ? falha.message : "Confira a situação do produto.", "error");
  } finally {
    if (botaoEl) botaoEl.disabled = false;
  }
}

function botao(destino, produto, texto, acao, desabilitado = false, classe = "btn btn-xs") {
  const elemento = document.createElement("button");
  elemento.type = "button";
  elemento.className = classe;
  elemento.textContent = texto;
  elemento.setAttribute("aria-label", texto + " · " + produto.nome);
  elemento.id = produto.id + "-" + texto.replaceAll(" ", "-");
  elemento.disabled = desabilitado;
  elemento.addEventListener("click", acao);
  destino.append(elemento);
}

function exibir(produtos) {
  const foco = document.activeElement?.id;
  tabela.replaceChildren();
  countLabel.textContent = produtos.length + (produtos.length === 1 ? " item" : " itens");
  if (!produtos.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "cell-empty";
    td.textContent = "Nenhum produto encontrado.";
    tr.append(td);
    tabela.append(tr);
    return;
  }

  for (const p of produtos) {
    const tr = document.createElement("tr");
    if (!p.ativo) tr.className = "row-inactive";

    const tdCod = document.createElement("td");
    tdCod.className = "mono text-muted";
    tdCod.textContent = p.codigo ?? "—";

    const tdNome = document.createElement("td");
    tdNome.title = p.nome;
    const nomeStrong = document.createElement("strong");
    nomeStrong.textContent = p.nome;
    tdNome.append(nomeStrong);

    const tdPreco = document.createElement("td");
    tdPreco.className = "mono";
    tdPreco.textContent = reais(p.preco_centavos);

    const tdSaldo = document.createElement("td");
    const tdMin = document.createElement("td");
    tdMin.className = "mono text-muted";
    tdMin.textContent = String(p.estoque_minimo);

    const tdStatus = document.createElement("td");
    const baixo = p.estoque <= p.estoque_minimo;
    const stSpan = document.createElement("span");
    stSpan.className = !p.ativo ? "text-muted" : baixo ? "text-warn" : "text-ok";
    stSpan.textContent = !p.ativo ? "Desativado" : baixo ? "Estoque baixo" : "Ativo";
    tdStatus.append(stSpan);

    const tdAcoes = document.createElement("td");
    const pendente = pendentes.get(p.id);

    if (!p.ativo || pendente) {
      const saldoVal = document.createElement("span");
      saldoVal.className = "mono";
      saldoVal.textContent = String(p.estoque);
      tdSaldo.append(saldoVal);
      if (pendente) {
        const acoesWrap = document.createElement("div");
        acoesWrap.className = "stk-actions";
        botao(
          acoesWrap,
          p,
          pendente.dados.delta > 0 ? "Repetir +1" : "Repetir −1",
          () => { void ajustar(p, pendente.dados.delta); },
          pendente.enviando
        );
        tdAcoes.append(acoesWrap);
      } else if (!p.ativo) {
        const acoesWrap = document.createElement("div");
        acoesWrap.className = "stk-actions";
        botao(acoesWrap, p, "Disponível hoje", ev => { void alterarDisponibilidade(p, true, ev.currentTarget); });
        tdAcoes.append(acoesWrap);
      }
    } else {
      const qtyCtrl = document.createElement("div");
      qtyCtrl.className = "stk-qty-ctrl";
      botao(qtyCtrl, p, "−", () => { void ajustar(p, -1); }, !p.estoque, "btn btn-icon");
      const qtyVal = document.createElement("span");
      qtyVal.className = "mono stk-qty-val" + (baixo ? " text-warn" : "");
      qtyVal.textContent = String(p.estoque);
      qtyCtrl.append(qtyVal);
      botao(qtyCtrl, p, "+", () => { void ajustar(p, 1); }, false, "btn btn-icon");
      if (baixo) {
        const badge = document.createElement("span");
        badge.className = "text-warn text-xs";
        badge.textContent = "Baixo";
        qtyCtrl.append(badge);
      }
      tdSaldo.append(qtyCtrl);

      const acoesWrap = document.createElement("div");
      acoesWrap.className = "stk-actions";
      botao(acoesWrap, p, "Editar", () => carregarEdicao(p));
      botao(acoesWrap, p, "Esgotado hoje", ev => { void alterarDisponibilidade(p, false, ev.currentTarget); });
      botao(acoesWrap, p, "Desativar", ev => { void desativar(p, ev.currentTarget); });
      tdAcoes.append(acoesWrap);
    }

    tr.append(tdCod, tdNome, tdPreco, tdSaldo, tdMin, tdStatus, tdAcoes);
    tabela.append(tr);
  }

  if (foco) document.getElementById(foco)?.focus({ preventScroll: true });
}

async function carregar() {
  const atual = ++consulta;
  const parametros = new URLSearchParams({
    q: busca.value,
    ativos: todos.checked ? "0" : "1"
  });
  try {
    const produtos = await fetchJson("produtos?" + parametros);
    if (atual === consulta) {
      if (sseOffline) {
        sseOffline = false;
        avisar(aviso, "");
      }
      exibir(produtos);
    }
  } catch {
    if (atual === consulta) avisar(aviso, "Não foi possível atualizar a lista.", "error");
  }
}

function limparDetalhesImportacao() {
  importDetalhes.replaceChildren();
  importDetalhes.hidden = true;
}

function exibirErrosImportacao(erros) {
  limparDetalhesImportacao();
  if (!Array.isArray(erros) || !erros.length) return;
  const cabecalho = document.createElement("div");
  cabecalho.className = "row-between";
  const tituloErros = document.createElement("strong");
  tituloErros.className = "text-xs text-warn";
  tituloErros.textContent = "Linhas com problema (" + erros.length + ")";
  const fechar = document.createElement("button");
  fechar.type = "button";
  fechar.className = "btn btn-xs";
  fechar.textContent = "Fechar";
  fechar.addEventListener("click", limparDetalhesImportacao);
  cabecalho.append(tituloErros, fechar);

  const lista = document.createElement("ul");
  lista.className = "stk-import-lista";
  for (const item of erros) {
    const li = document.createElement("li");
    const linha = item?.linha ?? "?";
    const motivo = item?.motivo ?? "Dados inválidos.";
    li.textContent = "Linha " + linha + ": " + motivo;
    lista.append(li);
  }
  importDetalhes.append(cabecalho, lista);
  importDetalhes.hidden = false;
}

async function verificarDicaRegras() {
  try {
    const cfg = await fetchJson("configuracao");
    const atual = String(cfg?.cardapio_regras ?? "").trim();
    const molde = String(cfg?.molde_regras_padrao ?? "").trim();
    if (!atual || (molde && atual === molde)) {
      regrasDica.hidden = false;
    }
  } catch {
    // Dica opcional; falha silenciosa.
  }
}

btnImportXlsx.addEventListener("click", () => {
  if (btnImportXlsx.disabled) return;
  inputImportFile.value = "";
  inputImportFile.click();
});

dicaFechar.addEventListener("click", () => {
  regrasDica.hidden = true;
});

inputImportFile.addEventListener("change", async () => {
  const arquivo = inputImportFile.files?.[0];
  if (!arquivo) return;
  limparDetalhesImportacao();
  if (!/\.xlsx$/i.test(arquivo.name)) {
    avisar(aviso, "Selecione um arquivo Excel com extensão .xlsx.", "warn");
    inputImportFile.value = "";
    return;
  }
  if (arquivo.size > LIMITE_XLSX_BYTES) {
    avisar(aviso, "O arquivo excede o limite de 5 MB.", "warn");
    inputImportFile.value = "";
    return;
  }
  btnImportXlsx.disabled = true;
  const textoOriginal = btnImportXlsx.textContent;
  btnImportXlsx.textContent = "Importando…";
  avisar(aviso, "Importando planilha Excel…");
  try {
    const resposta = await fetch("/api/produtos/importar.xlsx", {
      method: "POST",
      headers: { "Content-Type": MIME_XLSX },
      body: arquivo,
      signal: AbortSignal.timeout(30000)
    });
    const dados = await resposta.json().catch(() => null);
    if (!resposta.ok || !dados) {
      avisar(aviso, dados?.mensagem || "Não foi possível importar a planilha.", "error");
      return;
    }
    const criados = Number(dados.criados ?? 0);
    const atualizados = Number(dados.atualizados ?? 0);
    const ignorados = Number(dados.ignorados ?? 0);
    const totalLidos = Number(dados.total_lidos ?? 0);
    if (!totalLidos) {
      avisar(aviso, "Nenhum produto encontrado na planilha.", "warn");
    } else {
      const resumo = criados + " criados, " + atualizados + " atualizados, " +
        ignorados + " ignorados (" + totalLidos + " lidos).";
      avisar(aviso, resumo, ignorados > 0 ? "warn" : "");
    }
    exibirErrosImportacao(dados.erros);
    await carregar();
    if (criados > 0 || atualizados > 0) void verificarDicaRegras();
  } catch {
    avisar(aviso, "Falha ao enviar a planilha. Confira o arquivo e tente novamente.", "error");
  } finally {
    btnImportXlsx.disabled = false;
    btnImportXlsx.textContent = textoOriginal;
    inputImportFile.value = "";
  }
});

busca.addEventListener("input", () => { void carregar(); });
todos.addEventListener("change", () => { void carregar(); });

let atualizacaoTimer;
function agendarConsulta() {
  clearTimeout(atualizacaoTimer);
  atualizacaoTimer = setTimeout(() => { void carregar(); }, 60);
}

eventos.addEventListener("open", agendarConsulta);
eventos.addEventListener("error", () => {
  sseOffline = true;
  avisar(aviso, "Sem conexão com o servidor local.", "error");
});
eventos.addEventListener("produto.atualizado", agendarConsulta);
eventos.addEventListener("estoque.atualizado", agendarConsulta);

void carregar();
