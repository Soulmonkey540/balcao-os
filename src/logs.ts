import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

type Evento = "pedidos_antigos_removidos" | "falha_limpeza_pedidos" | "iniciado" | "encerrado" | "falha_inicializacao" | "falha_http" | "falha_impressao" | "configuracao_atualizada" | "backup_criado" | "falha_backup" | "atualizacao_iniciada" | "falha_atualizacao";

export function criarLog(dados: string) {
  const pasta = join(dados, "logs");
  mkdirSync(pasta, { recursive: true });
  const arquivo = join(pasta, "balcao.log");
  return (evento: Evento): void => {
    const linha = new Date().toISOString() + " " + evento + "\n";
    try {
      if (existsSync(arquivo) && statSync(arquivo).size + linha.length > 1024 * 1024) {
        for (let i = 2; i >= 1; i--) {
          const anterior = arquivo + "." + i;
          if (existsSync(anterior)) renameSync(anterior, arquivo + "." + (i + 1));
        }
        renameSync(arquivo, arquivo + ".1");
      }
      appendFileSync(arquivo, linha);
    } catch {
      console.error("Não foi possível gravar o log local.");
    }
  };
}

export type Log = ReturnType<typeof criarLog>;
