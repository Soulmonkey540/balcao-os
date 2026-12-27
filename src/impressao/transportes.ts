import { spawn } from "node:child_process";
import { Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { destinoLocal } from "../config.js";

export interface Trabalho {
  id: number;
  transporte: "tcp" | "usb" | "simulador";
  destino: string;
  escpos: Buffer;
}
type Resultado = "falhou" | "incerto" | "enviado" | "simulado";

export function tcp(host: string, dados: Buffer, port = 9100): Promise<Resultado> {
  return new Promise(resolve => {
    const socket = new Socket();
    let escrita = false;
    function falha() {
      socket.destroy();
      resolve(escrita ? "incerto" : "falhou");
    }
    socket.setTimeout(10000, falha);
    socket.once("error", falha);
    // O fim da escrita local pode preceder uma interrupção pelo destino.
    socket.resume();
    socket.once("close", comErro => {
      if (!comErro && escrita && socket.writableFinished && socket.readableEnded) resolve("enviado");
      else falha();
    });
    socket.connect({ host, port }, () => {
      escrita = true;
      socket.end(dados);
    });
  });
}

const arquivo = fileURLToPath(new URL("../../scripts/imprimir-raw.ps1", import.meta.url));

export function usb(destino: string, dados: Buffer, executar = spawn): Promise<Resultado> {
  return new Promise(resolve => {
    const processo = executar("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", arquivo,
      "-Nome", destino, "-Tamanho", String(dados.length)
    ], { windowsHide: true, timeout: 30000 });
    processo.stdout.resume();
    processo.stderr.resume();
    processo.once("error", () => resolve(processo.pid ? "incerto" : "falhou"));
    processo.stdin.once("error", () => resolve("incerto"));
    // Apenas o script pode confirmar que a falha ocorreu antes de WritePrinter.
    processo.once("close", codigo => resolve(codigo === 0 ? "enviado" : codigo === 10 ? "falhou" : "incerto"));
    processo.stdin.end(dados);
  });
}

export async function transportar(t: Trabalho): Promise<Resultado> {
  if (!destinoLocal(t.transporte, t.destino)) return "falhou";
  if (t.transporte === "simulador") return "simulado";
  return t.transporte === "tcp" ? tcp(t.destino, t.escpos) : usb(t.destino, t.escpos);
}
