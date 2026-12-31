import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

type Evento = "pedidos_antigos_removidos" | "falha_limpeza_pedidos" | "iniciado" | "encerrado" | "falha_inicializacao" | "falha_http" | "falha_impressao" | "configuracao_atualizada" | "backup_criado" | "falha_backup" | "atualizacao_iniciada" | "falha_atualizacao"
  | "pedido_removido" | "produto_avulso_cadastrado" | "produto_disponibilidade_alterada" | "fechamento_impresso"
  | "relogio_desajustado" | "whatsapp_sessao_invalida" | "whatsapp_watchdog_reconexao";

export const LIMITE_LOG_BYTES = 1024 * 1024;
export interface ResumoLogs {
  arquivo: string;
  tamanho_bytes: number;
  limite_bytes: number;
  arquivos_rotacionados: number;
}

function rotacionar(arquivo: string, limite: number): boolean {
  if (!existsSync(arquivo) || statSync(arquivo).size <= limite) return false;
  for (let i = 2; i >= 0; i--) {
    const anterior = i ? arquivo + "." + i : arquivo;
    if (!existsSync(anterior)) continue;
    const destino = arquivo + "." + (i + 1);
    rmSync(destino, { force: true });
    renameSync(anterior, destino);
  }
  return true;
}

export function rotacionarLogSeNecessario(dados: string, limiteBytes = LIMITE_LOG_BYTES): boolean {
  const pasta = join(dados, "logs");
  mkdirSync(pasta, { recursive: true });
  return rotacionar(join(pasta, "balcao.log"), limiteBytes);
}

export function resumoLogs(dados: string): ResumoLogs {
  const arquivo = join(dados, "logs", "balcao.log");
  return {
    arquivo: "balcao.log",
    tamanho_bytes: statSync(arquivo, { throwIfNoEntry: false })?.size ?? 0,
    limite_bytes: LIMITE_LOG_BYTES,
    arquivos_rotacionados: [1, 2, 3].filter(i => existsSync(arquivo + "." + i)).length
  };
}

export function criarLog(dados: string) {
  const pasta = join(dados, "logs");
  mkdirSync(pasta, { recursive: true });
  const arquivo = join(pasta, "balcao.log");
  return (evento: Evento): void => {
    const linha = new Date().toISOString() + " " + evento + "\n";
    try {
      rotacionar(arquivo, LIMITE_LOG_BYTES - Buffer.byteLength(linha));
      appendFileSync(arquivo, linha);
    } catch {
      console.error("Não foi possível gravar o log local.");
    }
  };
}

export type Log = ReturnType<typeof criarLog>;
