function chave(nome) {
  return nome.normalize("NFD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function importarItens(itens, produtos) {
  const porNome = new Map();
  for (const produto of produtos) {
    const nome = chave(produto.nome);
    if (!produto.ativo || !nome) continue;
    // Nomes ambíguos ficam para associação manual no Caixa.
    porNome.set(nome, porNome.has(nome) ? null : produto);
  }
  return itens.map(item => {
    const produto = porNome.get(chave(item.nome));
    return {
      nome: [item.nome, item.observacao].filter(Boolean).join(" · "),
      quantidade: item.quantidade,
      produto_id: produto?.id ?? null,
      unitario_centavos: produto?.preco_centavos ?? null,
      baixar_estoque: false,
      importado: true
    };
  });
}
