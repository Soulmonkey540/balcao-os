export function exibirAlertas(faixa, alertas, reconhecer, verPedido) {
  const lista = faixa.querySelector("ul");
  const linhas = alertas.map(a => {
    const linha = document.createElement("li");
    linha.className = "alert-item";
    const texto = document.createElement("span");
    texto.className = "alert-item-text";
    texto.textContent = ["Pedido nº " + a.pedido_id, a.aviso_operador, ...a.diferencas].join(" · ");
    const visto = document.createElement("button");
    visto.type = "button";
    visto.className = "btn-alert-outline";
    visto.textContent = "Marcar como visto";
    visto.addEventListener("click", () => reconhecer(a.id, visto));
    if (typeof verPedido === "function") {
      const ver = document.createElement("button");
      ver.type = "button";
      ver.className = "btn-alert-solid";
      ver.textContent = "Ver Ticket";
      ver.addEventListener("click", () => verPedido(a.pedido_id));
      linha.append(texto, visto, ver);
    } else {
      linha.append(texto, visto);
    }
    return linha;
  });
  lista.replaceChildren(...linhas);
  faixa.hidden = !linhas.length;
}
