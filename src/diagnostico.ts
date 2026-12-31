import { resumoLogs, rotacionarLogSeNecessario, type Log } from "./logs.js";

export const LIMITE_DESVIO_RELOGIO_MS = 2 * 60 * 1000;

export interface DiagnosticoRelogio {
  estado: "ok" | "desajustado" | "indisponivel";
  alerta_cmos: boolean;
  diferenca_ms: number | null;
  diferenca_minutos: number | null;
  local_iso: string;
  remoto_iso: string | null;
  verificado_em: number;
  mensagem: string;
}

interface Opcoes {
  enviar?: typeof fetch;
  agora?: () => number;
  urls?: string[];
  timeoutMs?: number;
}

// O HTTP permite conferir a hora mesmo quando o relógio impede a validação TLS.
const padrao = ["https://www.google.com/generate_204", "http://clients3.google.com/generate_204"];

export async function verificarRelogioSistema(opcoes: Opcoes & { log?: Log } = {}): Promise<DiagnosticoRelogio> {
  const agora = opcoes.agora ?? Date.now;
  const enviar = opcoes.enviar ?? fetch;
  for (const url of opcoes.urls ?? padrao) {
    let remoto: number;
    try {
      const resposta = await enviar(url, {
        method: "HEAD", redirect: "manual", cache: "no-store",
        signal: AbortSignal.timeout(opcoes.timeoutMs ?? 4000)
      });
      remoto = Date.parse(resposta.headers.get("date") ?? "");
      if (!Number.isFinite(remoto)) continue;
    } catch {
      continue;
    }
    const local = agora();
    const diferenca_ms = local - remoto;
    const diferenca_minutos = Math.round(diferenca_ms / 60000);
    const alerta_cmos = Math.abs(diferenca_ms) > LIMITE_DESVIO_RELOGIO_MS;
    if (alerta_cmos) opcoes.log?.("relogio_desajustado");
    return {
      estado: alerta_cmos ? "desajustado" : "ok", alerta_cmos, diferenca_ms, diferenca_minutos,
      local_iso: new Date(local).toISOString(), remoto_iso: new Date(remoto).toISOString(), verificado_em: local,
      mensagem: alerta_cmos
        ? "Relógio local desajustado em " + Math.abs(diferenca_minutos) + " min. Verifique a data/hora do Windows e a pilha CMOS."
        : "Relógio sincronizado com a internet."
    };
  }
  const local = agora();
  return {
    estado: "indisponivel", alerta_cmos: false, diferenca_ms: null, diferenca_minutos: null,
    local_iso: new Date(local).toISOString(), remoto_iso: null, verificado_em: local,
    mensagem: "Sem internet para conferir o relógio (operação local mantida)."
  };
}

export function criarDiagnostico(dados: string, log?: Log, opcoes: Opcoes & { cacheMs?: number } = {}) {
  const agora = opcoes.agora ?? Date.now;
  const cacheMs = opcoes.cacheMs ?? 5 * 60 * 1000;
  let ultimo: DiagnosticoRelogio | null = null;
  return {
    async consultar(opts: { forcar?: boolean } = {}) {
      rotacionarLogSeNecessario(dados);
      const idade = ultimo ? agora() - ultimo.verificado_em : 0;
      if (!ultimo || opts.forcar || idade < 0 || idade >= cacheMs) {
        ultimo = await verificarRelogioSistema({ ...opcoes, log });
      }
      return { relogio: ultimo, logs: resumoLogs(dados) };
    },
    ultimoRelogio(): DiagnosticoRelogio | null { return ultimo; }
  };
}
