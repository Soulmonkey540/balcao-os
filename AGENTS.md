# BalcãoOS · guia de trabalho

## Missão e escopo

O BalcãoOS atende uma loja por PC Windows, com menos de 100 mensagens por dia. O atendente conduz a conversa. O sistema observa, identifica pedidos com Gemini, avisa sobre mudanças e prepara tickets térmicos. Vendas, consulta de preços e operação local continuam disponíveis sem internet. O catálogo com estoque é um mini-app opcional.

Planeje para um i5-2320, 8 GB de RAM e possível HD mecânico. Meta de instalação em cerca de 15 minutos, manutenção mínima e o mesmo pacote para todas as lojas. Nenhum dado de cliente ou da loja no código.

Leia [o plano técnico](docs/PLANO_MVP.md) antes de alterar o projeto. Ele especifica contratos, migração, estados e verificações. Na etapa documental existem apenas estes dois arquivos. Implemente somente a fase autorizada. Mantenha os documentos coerentes com mudanças aprovadas.

## Plataforma e limites

- Windows nativo. Fixar `engines.node` em `"20.x || 22.x"`. Preferir Node.js 22 LTS para instalações novas. A linha 20 encerrou o suporte. Validar versão, arquitetura e binário pré-compilado do `better-sqlite3` antes da distribuição. Nunca compilar dependências no balcão.
- Um processo Node.js, TypeScript estrito compilado por `tsc` para `dist/`, Express e SQLite local via `better-sqlite3`. Sem virtualização, serviços de banco separados, ORM ou filas externas.
- Servir só em loopback, em `http://localhost:3000`. HTML, CSS e JavaScript nativos, sem frameworks, empacotador ou etapa de compilação do navegador. SSE via `EventSource`. Sem automação de navegador.
- Inicialização pelo Agendador de Tarefas do Windows. Instalador PowerShell idempotente cria o atalho e registra uma única instância com diretório de trabalho e usuário corretos.
- Impressão por buffer ESC/POS em TypeScript puro. Somente spooler RAW do Windows, TCP nativo ou simulador. Zero extensões nativas ou C++ para impressão.

## Diretórios previstos

| Caminho | Responsabilidade |
| --- | --- |
| `src/` | Inicialização, configuração, logs, HTTP e SSE |
| `src/db/`, `migrations/` | Acesso SQLite e versões em SQL puro |
| `src/whatsapp/`, `src/ia/` | Entrada passiva, contexto, chamada e validação do Gemini |
| `src/pedidos/`, `src/impressao/` | Decisões, alertas, tickets e transportes |
| `src/vendas/`, `src/catalogo/` | Venda, preços, cadastro e movimentos |
| `public/`, `public/apps/catalogo/` | Painel e mini-app independentes |
| `scripts/`, `tests/`, `docs/` | Instalação e spooler, testes, plano |
| `dist/` | Saída descartável de compilação |
| `data/` | Todo o estado persistente da loja, privado e fora do Git |

## Regras invioláveis

1. **WhatsApp estritamente passivo.** Usar `@whiskeysockets/baileys` por WebSocket, QR local e reconexão. Nunca originar mensagens para clientes. Descartar grupos, status, listas de transmissão, chamadas e histórico anterior à inicialização. Capturar ambos os lados da conversa individual, distinguindo `CLIENTE` e `ATENDENTE` por `fromMe`.
2. **Contexto por conversa.** Deduplicar por identidade da mensagem. Reiniciar debounce de 12–15 s a cada mensagem aceita. Enviar de 10 a 12 mensagens mais recentes no máximo, ou todas se houver menos. Expirar o contexto após 2–4 h de inatividade. Ler os tempos do SQLite.
3. **Somente Gemini pela API do Google AI Studio.** Chave e modelo Flash ou Flash-Lite configuráveis no SQLite. Texto e áudio nativos, sem conversores externos nem IA local. Ignorar mídia incompatível. Aplicar espera progressiva limitada em falhas transitórias e 429, com status visível. Exigir Structured Outputs, validar estrutura e semântica antes de agir. Nunca extrair, registrar ou imprimir CPF ou dados de cartão.
4. **Pedido comum exige confirmação.** `ignorar` e `em_andamento` jamais geram tickets. Respeitar impressão automática ou aprovação em um clique. Gravar a decisão e a identidade única do ticket antes da saída. Reimpressão só por ação explícita, rastreável. Nunca repetir automaticamente uma saída física incerta.
5. **Mudança exige destaque.** Vincular troca ou cancelamento ao último pedido da sessão ativa. Persistir alerta e marcar o pedido. Após impressão do original, emitir ticket especial com número e diferenças exatas. Nunca tratar mudança como pedido comum. Manter faixa fixa `ATENÇÃO: TROCA / ALTERAÇÃO DE PEDIDO` com detalhes, som opcional e `Marcar como visto` até reconhecimento explícito, inclusive após reinício.
6. **Isolar dados.** Resolver `./data/` a partir da raiz instalada. Preservar `balcao.db`, auxiliares WAL, `auth_baileys/` e `logs/` rotativos. Ignorar toda a pasta no Git. Nunca servir, empacotar, limpar, apagar ou sobrescrever `data/` numa atualização. Migrar com transação, backup consistente e versão. Nunca incluir chave, QR, credenciais ou conversas nos logs, eventos SSE ou arquivos públicos.
7. **Separar interfaces.** O painel `/` funciona sem produtos cadastrados. O seletor discreto `Aplicativos` abre `/apps/catalogo`. Não exigir estoque para vender ou identificar pedidos. Somente a venda confirmada pode dar baixa comercial, uma única vez e quando solicitada.
8. **Estilo de balcão.** Cores planas suaves, temas claro e escuro automáticos por CSS, Segoe UI, bordas finas e alinhamento tabular. Alto contraste reservado à faixa de alteração. Sem efeitos decorativos, transparências de vidro, sombras fortes ou animações distrativas.

## Convenções de implementação

- TypeScript com `strict`, tipos explícitos nas fronteiras, entradas externas como `unknown` até validação. Funções pequenas por domínio. Separar regras de negócio, acesso ao banco, HTTP e integrações de rede ou hardware.
- SQL parametrizado, chaves estrangeiras habilitadas, WAL e transações curtas. Dinheiro em centavos inteiros e horários em UTC. Nunca aguardar rede, IA ou impressora dentro da transação. Publicar eventos após confirmação da gravação.
- HTML semântico com rótulos, foco e teclado. JavaScript em módulos nativos, `fetch` e `textContent` para conteúdo externo. CSS compartilhado por variáveis. Manter a chave do Gemini exclusivamente no servidor após gravação.
- Testar com dados fictícios, relógio controlado, integrações simuladas e SQLite em memória. Não consumir credenciais nem alterar os dados de uma loja em testes. Mudança de contrato exige atualizar os testes e o plano.

## Verificação de cada fase

Quando houver projeto executável, rodar na raiz, nesta ordem, e relatar falhas ou verificações pendentes.

1. `npm run typecheck` — verificação estrita sem emissão.
2. `npm run build` — compilação do backend por `tsc`.
3. `npm test` — testes locais repetíveis, sem rede ou impressora obrigatória.

Conferir também os critérios da fase em [PLANO_MVP.md](docs/PLANO_MVP.md), incluindo os ensaios físicos quando aplicáveis. Antes de entregar, revisar o conjunto de arquivos alterados, a ausência de dados de loja e os efeitos sobre duplicidade, alertas e atualizações. Na etapa exclusivamente documental, revisar os dois arquivos sem instalar pacotes nem criar o projeto executável.
