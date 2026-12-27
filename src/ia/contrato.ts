const texto = { type: "string" } as const;
const lista = <T>(items: T) => ({ type: "array", items } as const);
const objeto = <T extends object>(properties: T) => ({
  type: "object", additionalProperties: false, required: Object.keys(properties), properties
} as const);

export const pedido = objeto({
  nome_cliente: texto,
  itens: lista(objeto({
    nome: texto, quantidade: { type: "integer", minimum: 1 } as const, observacao: texto
  })),
  endereco: texto, pagamento: texto, observacoes: texto, horario: texto
});

export const contrato = objeto({
  acao: { type: "string", enum: [
    "ignorar", "em_andamento", "pedido_confirmado", "alteracao_pos_pedido", "cancelamento_pos_pedido"
  ] } as const,
  confianca: { type: "string", enum: ["baixa", "media", "alta"] } as const,
  resumo_curto: texto,
  pedido,
  alteracao: objeto({
    houve_troca: { type: "boolean" } as const, aviso_operador: texto, diferencas: lista(texto)
  })
});

type Valor<T> = T extends { properties: infer P } ? { [K in keyof P]: Valor<P[K]> }
  : T extends { items: infer I } ? Valor<I>[]
  : T extends { enum: readonly (infer E)[] } ? E
  : T extends { type: "integer" } ? number
  : T extends { type: "boolean" } ? boolean : string;

export type RetornoGemini = Valor<typeof contrato>;
export type PedidoExtraido = Valor<typeof pedido>;
export interface UltimoPedido {
  estado: "confirmado" | "alterado" | "cancelado";
  atual: PedidoExtraido;
  diferencas: string[][];
}
