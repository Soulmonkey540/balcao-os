import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { abrirBanco } from "../dist/db/conexao.js";
import { atualizarConfiguracao } from "../dist/config.js";
import { criarServidor } from "../dist/http/servidor.js";
import { renderizar } from "../dist/impressao/escpos.js";
import { tcp, usb, transportar } from "../dist/impressao/transportes.js";
import { Fila } from "../dist/impressao/fila.js";
import { teste, consultar } from "../dist/impressao/tickets.js";
import { ambiente, confirmar } from "./ambiente.mjs";

const formato = { largura_mm: 58, codificacao: "CP860", corte: 1, nome_loja: "", cabecalho: "", rodape: "" };
const cupom = renderizar(formato, { tipo: "teste" });
const texto = previa => previa.linhas.map(l => l.texto.trim()).join(" ");

for (const [largura_mm, colunas] of [[58, 32], [80, 48]]) {
  test(largura_mm + " mm, troca e cancelamento preservam destaque, número e diferenças", () => {
    for (const cancelamento of [false, true]) {
      const diferencas = cancelamento ? ["Cancelar todos os itens"] :
        ["- Retirar 1 refrigerante de cola", "+ Incluir 1 guaraná sem açúcar de 2 litros"];
      const { previa, escpos } = renderizar({ ...formato, largura_mm }, {
        tipo: "alteracao", pedido_id: 42, cancelamento, diferencas
      });
      assert.equal(previa.colunas, colunas);
      assert.equal(previa.linhas[0].texto, "=".repeat(colunas));
      for (const l of previa.linhas) assert.ok(l.texto.length <= colunas / (l.destaque ? 2 : 1));
      const destaque = previa.linhas.filter(l => l.destaque).map(l => l.texto.trim()).join(" ");
      assert.equal(destaque, "*** ATENCAO: TROCA / ALTERACAO *** PEDIDO 42" +
        (cancelamento ? " CANCELAMENTO INTEGRAL" : ""));
      assert.ok(texto(previa).endsWith(diferencas.join(" ")));
      assert.ok(escpos.includes(Buffer.from([27, 69, 1, 29, 33, 17])));
      assert.ok(escpos.includes(Buffer.from([29, 33, 0, 27, 69, 0])));
    }
  });
}

test("tabelas de caracteres, avanço, corte opcional, texto longo e controles", () => {
  assert.equal(cupom.escpos.subarray(0, 5).toString("hex"), "1b401b7403");
  assert.ok(cupom.escpos.includes(Buffer.from("6187846f2c2070846f2c206187a36361722c2063616682", "hex")));
  assert.equal(cupom.escpos.subarray(-6).toString("hex"), "1b64041d5601");
  const outro = renderizar({ ...formato, codificacao: "CP850", corte: 0 }, { tipo: "teste" });
  assert.equal(outro.escpos[4], 2);
  assert.ok(outro.escpos.includes(Buffer.from([97, 135, 198, 111])));
  assert.equal(outro.escpos.subarray(-3).toString("hex"), "1b6404");
  const ascii = renderizar({ ...formato, codificacao: "ASCII", cabecalho: "Olá\x1b@", rodape: "Fim" },
    { tipo: "pedido", id: 42, horario: "13h", nome_cliente: "José", endereco: "Retirada",
      itens: [{ nome: "á".repeat(75), quantidade: 2, observacao: "sem sal" }],
      observacoes: "Teste", pagamento: "Pix" });
  assert.ok(ascii.escpos.every(b => b < 128));
  assert.equal(ascii.escpos.lastIndexOf(Buffer.from([27, 64])), 0);
  assert.equal(texto(ascii.previa).replaceAll(" ", ""), "Ola@PEDIDO4213hJose2x" + "a".repeat(75) +
    "semsalTesteRetiradaPagamento:PixFim");
  assert.throws(() => renderizar({ ...formato, rodape: "CPF 123.456.789-00" }, { tipo: "teste" }));
});

test("TCP local recebe o buffer integral e distingue recusa antes da escrita", async t => {
  const partes = [];
  const servidor = createServer(socket => socket.on("data", dados => partes.push(dados)));
  servidor.listen(0, "127.0.0.1");
  await once(servidor, "listening");
  t.after(() => servidor.close());
  const porta = servidor.address().port;
  assert.equal(await tcp("127.0.0.1", cupom.escpos, porta), "enviado");
  await new Promise(resolve => servidor.close(resolve));
  assert.deepEqual(Buffer.concat(partes), cupom.escpos);
  assert.equal(await tcp("127.0.0.1", cupom.escpos, porta), "falhou");
  assert.equal(await transportar({ transporte: "tcp", destino: "8.8.8.8", escpos: cupom.escpos }), "falhou");
});

test("interrupção TCP durante escrita deixa a saída incerta e não repete o envio", async t => {
  const db = await abrirBanco(":memory:");
  t.after(() => db.close());
  let conexoes = 0;
  const servidor = createServer(socket => {
    conexoes++;
    socket.once("data", () => socket.resetAndDestroy());
    socket.on("error", () => {});
  });
  servidor.listen(0, "127.0.0.1");
  await once(servidor, "listening");
  t.after(() => servidor.close());
  teste(db, "interromper");
  // Um buffer maior que a janela TCP mantém a escrita em andamento durante a desconexão.
  db.exec("UPDATE tickets SET escpos = zeroblob(16777216)");
  const fila = new Fila(db, () => {}, trabalho => tcp("127.0.0.1", trabalho.escpos, servidor.address().port));
  await fila.processar();
  await fila.processar();
  assert.equal(consultar(db, 1).estado, "incerto");
  assert.equal(conexoes, 1);
});

test("spooler simulado recebe bytes por stdin e argumentos separados", async () => {
  const destino = "\\\\localhost\\Caixa teste";
  for (const [codigo, esperado] of [[0, "enviado"], [10, "falhou"], [20, "incerto"], [null, "incerto"]]) {
    let recebido;
    const resultado = await usb(destino, cupom.escpos, (programa, args, opcoes) => {
      assert.equal(programa, "powershell.exe");
      assert.equal(opcoes.windowsHide, true);
      assert.deepEqual(args.slice(-4), ["-Nome", destino, "-Tamanho", String(cupom.escpos.length)]);
      const processo = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough()
      });
      processo.stdin.once("data", b => { recebido = b; });
      processo.stdin.once("finish", () => processo.emit("close", codigo));
      return processo;
    });
    assert.deepEqual(recebido, cupom.escpos);
    assert.equal(resultado, esperado);
  }
});

test("PowerShell entrega bytes RAW intactos e detecta escrita parcial no spooler simulado", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "teste spool-"));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  const arquivo = join(pasta, "simulado.ps1");
  const script = readFileSync(new URL("../scripts/imprimir-raw.ps1", import.meta.url), "utf8");
  const simulado = script.replace(/    \[DllImport[\s\S]*?\n}/, `
    public static bool OpenPrinter(string nome, out IntPtr h, IntPtr defaults) {
        h = new IntPtr(1); return true;
    }
    public static int StartDocPrinter(IntPtr h, int nivel, ref Doc doc) { return doc.tipo == "RAW" ? 1 : 0; }
    public static bool StartPagePrinter(IntPtr h) { return true; }
    public static bool WritePrinter(IntPtr h, byte[] dados, int tamanho, out int escritos) {
        System.IO.File.WriteAllBytes("recebido.bin", dados);
        escritos = tamanho - int.Parse(Environment.GetEnvironmentVariable("PARCIAL"));
        return true;
    }
    public static bool EndPagePrinter(IntPtr h) { return true; }
    public static bool EndDocPrinter(IntPtr h) { return true; }
    public static bool ClosePrinter(IntPtr h) { return true; }
}`);
  assert.doesNotMatch(simulado, /DllImport|winspool/i);
  writeFileSync(arquivo, simulado);
  for (const parcial of ["0", "1"]) {
    const resultado = await usb("\\\\localhost\\Teste fictício", cupom.escpos, (programa, args, opcoes) => {
      args[args.indexOf("-File") + 1] = arquivo;
      return spawn(programa, args, { ...opcoes, cwd: pasta, env: { ...process.env, PARCIAL: parcial } });
    });
    assert.equal(resultado, parcial === "0" ? "enviado" : "incerto");
    assert.deepEqual(readFileSync(join(pasta, "recebido.bin")), cupom.escpos);
  }
});

test("migração preserva a versão anterior e reinício nunca repete envio interrompido", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "teste-fila-"));
  let db, volta;
  t.after(() => {
    if (db?.open) db.close();
    if (volta?.open) volta.close();
    rmSync(pasta, { recursive: true, force: true });
  });
  const antigo = new Database(join(pasta, "balcao.db"));
  antigo.exec(readFileSync(new URL("../migrations/001_inicial.sql", import.meta.url), "utf8"));
  antigo.exec("UPDATE configuracao SET cabecalho = 'Exemplo'");
  antigo.close();
  db = await abrirBanco(pasta);
  assert.equal(readdirSync(pasta).filter(n => n.endsWith(".bak")).length, 1);
  assert.deepEqual(db.prepare("SELECT cabecalho, corte FROM configuracao").get(), { cabecalho: "Exemplo", corte: 1 });
  teste(db, "primeiro");
  teste(db, "segundo");
  const saidas = [];
  const fila = new Fila(db, () => {}, async trabalho => {
    saidas.push(trabalho.id);
    db.close();
    throw new Error("Interrupção");
  });
  await fila.iniciar();
  volta = await abrirBanco(pasta);
  const retomada = new Fila(volta, () => {}, async trabalho => {
    saidas.push(trabalho.id);
    return "simulado";
  });
  await retomada.iniciar();
  await retomada.processar();
  assert.equal(consultar(volta, 1).estado, "incerto");
  assert.equal(consultar(volta, 2).estado, "simulado");
  assert.deepEqual(saidas, [1, 2]);
});

test("fila serial, reserva confirmada, erro seguro e nenhuma repetição após falha", async t => {
  const db = await abrirBanco(":memory:");
  t.after(() => db.close());
  teste(db, "a");
  teste(db, "b");
  const estados = [];
  const fila = new Fila(db, (id, estado) => estados.push([id, estado]), async trabalho => {
    await fila.processar();
    if (trabalho.id === 1) throw new Error("detalhe privado");
    return "falhou";
  });
  await fila.processar();
  await fila.processar();
  assert.deepEqual(estados, [[1, "enviando"], [1, "incerto"], [2, "enviando"], [2, "falhou"]]);
  assert.doesNotMatch(consultar(db, 1).erro, /privado/);
  assert.equal(db.inTransaction, false);
});

test("teste HTTP idempotente, configuração congelada e prévia sem bytes ou destino", async t => {
  const db = await abrirBanco(":memory:");
  const servidor = criarServidor(db, () => {}).listen(0, "127.0.0.1");
  await once(servidor, "listening");
  t.after(async () => {
    await new Promise(resolve => servidor.close(resolve));
    db.close();
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const post = dados => fetch(origin + "/api/impressora/teste", {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(dados)
  });
  assert.equal((await post({ chave_operacao: "a", destino: "outro" })).status, 400);
  assert.equal(atualizarConfiguracao(db, { cabecalho: "CVV 123" }), false);
  for (const largura_mm of [80, 58]) {
    assert.ok(atualizarConfiguracao(db, { largura_mm, cabecalho: "Ação", rodape: "Fim" }));
    const res = await post({ chave_operacao: "unico" });
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), { ticket_id: 1 });
  }
  const url = origin + "/api/tickets";
  const ticket = await (await fetch(url + "/1")).json();
  assert.equal(ticket.estado, "simulado");
  assert.equal(ticket.previa.colunas, 48);
  assert.match(texto(ticket.previa), /^Ação CUPOM DE TESTE .* Fim$/);
  assert.ok(!("escpos" in ticket || "destino" in ticket));
  assert.equal((await (await fetch(url)).json()).length, 1);
  assert.equal((await fetch(url + "/2")).status, 404);
  assert.equal(db.prepare("SELECT count(*) FROM vendas").pluck().get(), 0);
});

test("telefone em campo próprio no pedido e proteção de texto livre", async () => {
  const { renderizar, textoSeguro, telefoneSeguroParaCupom } = await import("../dist/impressao/escpos.js");
  for (const valor of ["(38) 99999-9999", "Cliente: (38) 99999-9999", "(38) 3222-1234"]) {
    assert.equal(textoSeguro(valor), true);
  }
  for (const valor of ["123.456.789-10", "123.456.789‑10", "4111 1111 1111 1111", "1111–2222–3333–4444", "CVV 123"]) {
    assert.equal(textoSeguro(valor), false);
    assert.equal(telefoneSeguroParaCupom(valor), false);
  }
  for (const largura_mm of [58, 80]) for (const telefone_cliente of ["(38) 99999-9999", "14155550123"]) {
    const { escpos } = renderizar({ largura_mm, codificacao: "ASCII", nome_loja: "", cabecalho: "", rodape: "" },
      { tipo: "pedido", id: 1, horario: "", nome_cliente: "Maria", telefone_cliente, observacoes: "",
        endereco: "", pagamento: "", itens: [] });
    assert.ok(escpos.includes("Cliente: " + telefone_cliente + "\nNome: Maria\n"));
  }
});

test("remover_acentos força ASCII 7-bit sem ESC t mesmo em CP860 e CP850", () => {
  for (const codificacao of ["CP860", "CP850"]) for (const remover_acentos of [true, 1]) {
    const { escpos, previa } = renderizar({ ...formato, codificacao, remover_acentos,
      cabecalho: "1ª via · café nº 2" }, { tipo: "teste" });
    assert.ok(escpos.every(byte => byte < 128));
    assert.equal(escpos.includes(Buffer.from([27, 116])), false);
    assert.ok(escpos.includes(Buffer.from("acao, pao, acucar, cafe")));
    assert.match(texto(previa), /1a via .*cafe no 2/);
  }
});

test("0 a 12 linhas LF antes do corte ou fim conservam os demais bytes da v1.2.0", () => {
  const legado = Buffer.from("1b401b74031b45011d2111204355504f4d2044452054455354450a1d21001b4500" +
    "6187846f2c2070846f2c206187a36361722c20636166820a3132333435363738397c" +
    "3132333435363738397c3132333435363738397c31320a1b64041d5601", "hex");
  assert.deepEqual(cupom.escpos, legado);
  for (const corte of [0, 1]) for (let linhas_extras = 0; linhas_extras <= 12; linhas_extras++) {
    const { escpos } = renderizar({ ...formato, corte, linhas_extras }, { tipo: "teste" });
    assert.deepEqual(escpos, Buffer.concat([legado.subarray(0, -3), Buffer.alloc(linhas_extras, 10),
      corte ? legado.subarray(-3) : Buffer.alloc(0)]));
  }
});

test("fechamento diário separa pagamentos, é idempotente e mantém o tipo ao reimprimir cópias", async t => {
  const { api, receber, db, pasta } = await ambiente(t);
  await receber(confirmar, "Confirmado");
  const rota = "impressora/fechamento";
  const dados = { chave_operacao: "fechar", dia: "2026-02-28" };
  for (const dia of ["2026-02-29", "28/02/2026", "2026-13-01", 1]) await api(rota, { ...dados, dia }, 400);
  const inicio = new Date(dados.dia + "T00:00:00").getTime();
  db.prepare("UPDATE pedidos SET criado_em=?").run(inicio);
  const pagamentos = ["Pix", "Dinheiro", "Cartão", "Crédito", "Vale", "Pix"];
  for (const [i, pagamento] of pagamentos.entries()) {
    const venda = await api("vendas", { chave_operacao: "v" + i, pagamento,
      itens: [{ nome: "Item", quantidade: i + 1, produto_id: null, unitario_centavos: 100, baixar_estoque: false }]
    }, 201);
    db.prepare("UPDATE vendas SET criada_em=? WHERE id=?").run(i === 5 ? inicio - 1 : inicio + i, venda.id);
  }
  const original = await api(rota, dados, 202);
  assert.deepEqual(await api(rota, dados, 202), original);
  const ticket = await api("tickets/" + original.ticket_id);
  assert.equal(ticket.estado, "simulado");
  const impresso = texto(ticket.previa);
  for (const trecho of ["FECHAMENTO DE CAIXA", dados.dia, "Pedidos no dia: 1", "Vendas: 5", "Pix: R$ 1,00",
    "Dinheiro: R$ 2,00", "Cartão: R$ 7,00", "Outros: R$ 5,00", "Vale: R$ 5,00", "TOTAL R$ 15,00"]) {
    assert.ok(impresso.includes(trecho), impresso);
  }
  const ids = [original.ticket_id];
  for (const chave_operacao of ["copia1", "copia2"]) {
    const copia = await api("tickets/" + ids.at(-1) + "/reimprimir", { chave_operacao }, 202);
    ids.push(copia.ticket_id);
  }
  const lista = await api("tickets");
  assert.equal(lista.length, 4);
  for (const id of ids) {
    const detalhe = await api("tickets/" + id);
    assert.equal(detalhe.tipo, "fechamento");
    assert.deepEqual(detalhe.previa, ticket.previa);
    assert.equal(lista.find(linha => linha.id === id).tipo, "fechamento");
  }
  const log = readFileSync(join(pasta, "logs", "balcao.log"), "utf8");
  assert.equal(log.match(/fechamento_impresso/g)?.length, 1);
});
