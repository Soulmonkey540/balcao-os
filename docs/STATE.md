# BalcãoOS · Estado Atual do Projeto

Este documento registra o status consolidado da implementação e verificação dos blocos de trabalho do BalcãoOS.

## Publicação da [v1.3.0](https://github.com/Soulmonkey540/balcao-os/releases/tag/v1.3.0)

A migração `migrations/007_operacao_v13.sql` leva o SQLite a `user_version = 7`. O WhatsApp trata desconexões 401 e 440, detecta quedas silenciosas com um watchdog, filtra mensagens antigas na sincronização offline, evita duplicatas por `message_id` e sinaliza anexos que podem ser comprovantes Pix.

A impressão ESC/POS oferece modo sem acentos, até 12 linhas extras e fechamento de caixa. A exclusão manual de pedidos preserva vendas e itens vendidos. O servidor calcula os preços do catálogo. Avulsos confirmados com preço positivo entram no Estoque, que ganhou o botão “Esgotado hoje”. O diagnóstico aponta desvios do relógio que podem indicar falha da pilha CMOS e mostra a rotação de `balcao.log`.

Novas rotas HTTP

- `DELETE /api/pedidos/:id` e `GET /api/avulsos`
- `PATCH` e `POST /api/produtos/:id/disponibilidade`
- `POST /api/impressora/fechamento`
- `GET /api/diagnostico` e `POST /api/diagnostico/relogio`

Com Node.js 22.24.0 x64, `npm run typecheck` e `npm run build` passaram. A suíte teve 131 testes aprovados, 0 falhos, 0 ignorados e 0 cancelados.

## Publicação da [v1.1.0](https://github.com/Soulmonkey540/balcao-os/releases/tag/v1.1.0)

A v1.1.0 fecha os Blocos 2A e 2B. O novo ícone oficial é um cupom térmico verde e off-white com fundo transparente. Configurações reúne os controles da antiga tela Conexões, com acesso direto pelo rodapé.

O Estoque oferece modelo, exportação e importação de planilhas Excel `.xlsx`. Com o catálogo habilitado, o Gemini lê automaticamente os produtos ativos como cardápio principal do WhatsApp. O operador pode restaurar o molde universal de regras ou gerar um rascunho com IA e revisá-lo antes de salvar.

No fechamento com Node.js 22.24.0 local, `npm run typecheck` e `npm run build` passaram. Os 82 testes passaram sem falhas ou omissões. Os três ícones mantiveram os hashes SHA-256 originais.

A distribuição inclui `BalcaoOS-v1.1.0-win-x64.zip`, checksum SHA-256 e instaladores BAT e PowerShell. As seções 8 e 9 detalham a implementação e a validação.

## Publicação da [v1.0.3](https://github.com/Soulmonkey540/balcao-os/releases/tag/v1.0.3)

A v1.0.3 reúne as 11 correções P1 de estabilidade, segurança e interface da auditoria geral e as entregas do Bloco 1. O ícone oficial aparece nas páginas e nos atalhos do Windows. Configurações permite gerenciar o WhatsApp. A Expedição, o Caixa, Vendas Hoje e o cupom priorizam o telefone do cliente, com resolução segura de `@lid`.

A distribuição win-x64 inclui ZIP, checksum SHA-256 e instaladores BAT e PowerShell. As seções 6 e 7 registram as verificações anteriores ao fechamento da versão.

---

## 1. Status por bloco

| Bloco | Escopo | Status | Observações |
| --- | --- | --- | --- |
| **Bloco 1** | Backend (dados, IA, vendas, backup, auto-update) | **Concluído e verificado** | Migração `migrations/003_onboarding.sql` (`user_version = 3`), backup semanal com rotação mantendo 4 cópias (`src/db/backup.ts`), correção de `sanitizar()` em `src/whatsapp/entrada.ts`, projeção `nome_cliente`/`pagamento` em `GET /api/pedidos`, `GET /api/vendas/historico`, `POST /api/gemini/teste`, `GET /api/atualizacao` e `POST /api/atualizacao/aplicar` (`src/atualizacao.ts`), `resolverPastaDados()` suportando `./data/`, `app/` + `data/` e `BALCAO_DATA_DIR`. |
| **Bloco 2** | Frontend Papel & Pinho + Boas-Vindas + Atualizar | **Concluído e verificado** | CSP estrita (`default-src 'self'; frame-ancestors 'none'; base-uri 'none'`), zero `style=` inline, zero `.style.`, zero `innerHTML`/`outerHTML`, `public/js/api.js` centralizando `EventSource` e `fetchJson`, tela de Boas-Vindas no primeiro acesso (`onboarding_concluido === false`), seção de atualização em `Configurações` e 5 contratos HTML preservados. |
| **Bloco 3** | Limpeza `/simplify`, `pretest`, BOM PS1 e auditoria `AGENTS.md` | **Concluído e verificado** | CSS legados `public/vendas.css` e `public/apps/catalogo/catalogo.css` removidos; `"pretest": "npm run build"` adicionado em `package.json`; UTF-8 com BOM (`EF BB BF`) e `ParseErrors=0` confirmados em todos os `scripts/*.ps1`; limpeza cirúrgica em `public/js/`; auditoria integral do `AGENTS.md` aprovada. |
| **Bloco 4** | Instalador Win 10/11 x64, `atualizar.bat`, `desinstalar.bat`, `npm run release` | **Concluído e verificado** | Validado em ensaio isolado com `-DestinoTeste` (`instalar-balcao-os.bat`, `scripts/instalar-balcao-os.ps1`, `scripts/iniciar-oculto.vbs`, `scripts/abrir-painel.ps1`, `scripts/atualizar.bat`, `scripts/desinstalar.bat`, `scripts/pacote.mjs`). |
| **Bloco 5** | Preparo final para GitHub público (`.gitignore`, `README.md`, `git init`, validação) | **Concluído e verificado** | `docs/referencia-ui.html` removido, `AGENTS.md` atualizado, varredura de segredos e dados pessoais limpa, `.gitignore` blindado, `README.md` atualizado, repositório Git inicializado e suítes validadas com `node-win-x64` (`v22.24.0`). |

---

## 2. Alterações realizadas no Bloco 5

- **Remoção de protótipo:** `docs/referencia-ui.html` excluído e regra 9 removida de `AGENTS.md`.
- **Varredura de segredos e dados pessoais:** busca em `src/`, `public/`, `docs/`, `scripts/`, `tests/`, `migrations/` e raiz confirmou zero chaves de API reais, tokens, credenciais ou dados pessoais; referência de caminho local de usuário removida deste arquivo.
- **Blindagem de `.gitignore` antes do `git init`:** adicionados `data/`, `/data/`, `node-win-x64/`, `node_modules/`, `dist/`, `pacotes/`, `release/`, `releases/`, `*.zip`, `.env`, `.env.*`, `*.db`, `*.db-wal`, `*.db-shm`, `*.bak` e `*.log`.
- **Atualização do `README.md`:** documentados requisitos Windows 10/11 64-bit, instalação comercial em `%LocalAppData%\BalcaoOS` via `instalar-balcao-os.bat`, tela de Boas-Vindas, atualização pelo painel, seção para Linux (`systemd --user`, `chromium --app`/`xdg-open`) e geração de release `win-x64`.
- **Inicialização do Git:** `git init` executado com verificação de `git status` confirmando que `node-win-x64/`, `data/`, `node_modules/`, `dist/` e `pacotes/` não estão rastreados.
- **Alinhamento de publicação (`v1.0.0`):** referências do repositório atualizadas para `Soulmonkey540/balcao-os` em `instalar-balcao-os.bat`, `scripts/instalar-balcao-os.ps1`, `src/atualizacao.ts` e `README.md`; versão alinhada para `1.0.0` em `package.json` e `package-lock.json` para coerência entre o pacote `BalcaoOS-v1.0.0-win-x64.zip` e a Release `v1.0.0`.

---

## 3. Checklist do Bloco 5

> **Nota sobre o runtime local:** todos os comandos `node`/`npm` abaixo utilizam `node_modules\node-win-x64\bin` (`v22.24.0`) no início do `PATH`, conforme `engines.node` (`"20.x || 22.x"`).

- [x] **Protótipo removido:** `docs/referencia-ui.html` ausente e sem menção em `AGENTS.md`.
- [x] **Varredura de segredos:** zero chaves reais (`AIzaSy`, tokens, credenciais ou dados pessoais) em `src/`, `public/`, `docs/`, `scripts/` e `tests/`.
- [x] **`.gitignore` blindado e `git status` limpo:** `data/`, `node-win-x64/`, `node_modules/`, `dist/` e `pacotes/` ignorados após `git init`.
- [x] **`npm run typecheck`:** verificação estrita TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) sem erros.
- [x] **`npm run build`:** compilação para `dist/` sem erros.
- [x] **`npm test`:** 9 suítes (`atualizacao`, `catalogo`, `db`, `http`, `ia`, `impressao`, `pedidos`, `vendas`, `whatsapp`) executadas e aprovadas (`54/54`).
- [ ] **Homologação física na loja (pós-entrega):** validar manualmente em máquina de produção Windows 10/11 x64 a tarefa agendada na porta `3000`, cupom em impressora térmica física e pareamento real do WhatsApp.

---

## 4. Publicação da [v1.0.1](https://github.com/Soulmonkey540/balcao-os/releases/tag/v1.0.1)

O pacote `BalcaoOS-v1.0.1-win-x64.zip` e os instaladores BAT e PowerShell foram publicados no GitHub.

- O WhatsApp reconhece `@lid` e `ephemeralMessage` e distingue cliente e atendente.
- Novas instalações usam `gemini-3.5-flash-lite` e incluem os nomes dos produtos ativos no contexto. As escolhas salvas permanecem intactas. Para testar uma instalação antiga com o novo modelo, selecione o modelo em Configurações, teste a chave e salve.
- O teste de chave faz uma geração curta. A análise registra o status HTTP e o motivo da falha com proteção da chave. A leitura do JSON reúne partes de texto, ignora pensamentos e aceita cercas Markdown.
- Pedidos diretos podem incluir troco e endereços em várias linhas. Uma confirmação incerta fica em andamento, sem impressão. Trocas e cancelamentos continuam sujeitos à validação específica.
- Ao importar da Expedição, o Caixa associa o produto ativo de nome equivalente e usa o preço cadastrado. Em caso de ambiguidade, o operador escolhe o produto. A baixa continua opcional.
- No Estoque, a busca e os filtros ficam no cabeçalho. A lateral identifica cadastro e edição. A tabela tem largura fixa por coluna e rolagem vertical independente.

Com Node.js 22.24.0 local, `npm run typecheck` e `npm run build` passaram. Os 65 testes locais passaram, incluindo o fluxo de dúvida seguido de compra com um único ticket. Os botões de teste, pareamento, conclusão e atualização responderam em simulação com DOM e APIs locais fictícias.

Falta conferir os dois temas, o ajuste da tabela e o console no navegador real. A homologação em loja inclui geração com chave autorizada, pareamento, pedido de ponta a ponta, impressão física e atualização com preservação dos dados.

---

## 5. Publicação da [v1.0.2](https://github.com/Soulmonkey540/balcao-os/releases/tag/v1.0.2)

- O atalho `abrir-painel.ps1` inicia o servidor em segundo plano se estiver parado e espera a porta 3000 responder antes de abrir o painel.
- No Windows, o atualizador parte da raiz da instalação, aguarda o encerramento do PID e substitui a aplicação e os scripts da raiz com rollback em caso de falha. O diagnóstico fica em `data\logs\atualizacao.log`.
- Na v1.0.0, execute uma vez o instalador da v1.0.2 na mesma instalação para receber o atualizador corrigido. A pasta `data\` é preservada.

---

## 6. Auditoria geral de código e UI (pós-v1.0.2)

Auditoria coordenada via Orca Orchestration (worker Codex na trilha técnica e coordenador na trilha UI/design), registrada em [AUDITORIA_GERAL.md](AUDITORIA_GERAL.md). A versão em `package.json` permanece `1.0.2`.

- **Trilha Técnica (`src/**`, `tests/**`):** 4 correções P1 — mensagens de erro locais fixas em `src/ia/interpretacao.ts`, bloqueio de troca/cancelamento diante de retratação explícita sem falso positivo em `"não precisa troco"` em `src/ia/validar.ts`, detecção Unicode de CPF/cartão em `src/impressao/escpos.ts` e espera pela limpeza de `temp/update-*` com retries em `tests/atualizacao.test.mjs`.
- **Trilha UI (`public/**`):** 7 frentes P1 — preservação de aviso/cópia no SSE e prioridade de ticket não invalidado (`pedidos.js`, `impressao.js`), guarda de carregamento e edição suja (`configuracoes.js`, `index.html`), larguras da Comanda/80mm e scroll/labels de estoque (`estilos.css`, `impressao.js`), alerta sem truncamento/foco visível/contraste `--warn` WCAG AA/`#vendasNotice` (`estilos.css`, `index.html`), erro visível de `#pausa` e versão em `#sbVersion`/`#updAtual` (`painel.js`), parsing JSON seguro/limpeza de chave `4xx`/erro na tabela (`vendas.js`, `impressao.js`) e bloqueio de `Desativar`/timeout/SSE offline (`catalogo.js`).
- **Verificação:** com Node.js `v22.24.0` local, `npm run typecheck`, `npm run build` e `npm test` (`72/72` aprovados no gate final do worker) passaram sem erros. Varredura CSP/segurança limpa (`public/` sem `style=`, `.style.`, `on*=` HTML, `innerHTML` ou dados sensíveis).
- **Porta `3000`:** mantida com `PID 9664` (`%LocalAppData%\BalcaoOS`), sem intervenção; testes rodam em porta efêmera `0`.

---

## 7. Bloco 1 — Visual, WhatsApp nas Configurações e Identificação por Número (pós-auditoria)

Implementação coordenada via Orca Orchestration (worker Codex na trilha técnica e coordenador na trilha de UI), preservando todas as alterações locais da auditoria anterior. A versão em `package.json` permanece `1.0.2`, sem novas dependências.

- **Ícone oficial e atalhos:** `scripts/gerar-icone.mjs` gera `scripts/balcao.ico` (16/24/32/48/256 px, `60.118` bytes) a partir de `public/icone.png` (`512×512`). O servidor expõe `GET /favicon.ico`; `public/index.html` e `public/apps/catalogo/index.html` carregam `/icone.png` e `/favicon.ico`. `scripts/pacote.mjs` inclui `scripts/balcao.ico` no `.zip`; `scripts/instalar-balcao-os.ps1` e `scripts/atualizar.ps1` copiam `balcao.ico` para a raiz da instalação com rollback seguro e aplicam `IconLocation = "$raiz\balcao.ico,0"` aos atalhos `.lnk`; `scripts/desinstalar.bat` remove `balcao.ico`. Nota operacional: a primeira atualização iniciada por um atualizador anterior (<= `1.0.2`) pode precisar de reinstalação única para aplicar o ícone aos atalhos existentes.
- **WhatsApp nas Configurações:** nova categoria **WhatsApp** (`public/index.html`, `public/js/configuracoes.js`, `public/js/painel.js`, `public/estilos.css`) com card dedicado fora do `<fieldset>`, exibindo status em tempo real via SSE, número/conta conectada (`whatsapp.numero`, `whatsapp.conta` em `GET /api/status`), QR Code, pausa/retomada e botão **Desconectar** (`POST /api/whatsapp/desconectar`, rotacionando `auth_baileys` sem apagar `balcao.db`). O indicador de WhatsApp no rodapé (`#sbWaBtn`) agora é clicável/acessível e navega direto para Configurações → WhatsApp.
- **Identificação do cliente por telefone:** migração `migrations/004_cliente_telefone.sql` (`user_version = 4`) adiciona `cliente_telefone` e `cliente_nome` em `sessoes`, e `cliente_telefone` e `cliente_nome_contato` em `pedidos`. Novo módulo `src/whatsapp/telefone.ts` formata números BR (`55` + 10/11 dígitos) como `(DD) XXXX-XXXX` / `(DD) 9XXXX-XXXX` e mantém dígitos limpos para outros formatos. Entradas `@lid` são resolvidas via `remoteJidAlt`, `senderPn`, `lid-mapping.update`, `contacts.upsert`/`contacts.update` e `getPNForLID`, com fallback seguro para nome/`pushName` sem exibir `@lid`, `@s.whatsapp.net` ou ID bruto. As respostas de `/api/pedidos`, `/api/pedidos/:id`, `/api/vendas/historico`, `/api/tickets` e `/api/tickets/:id` incluem `telefone_cliente`, `cliente_principal` e `cliente_secundario` (`nome_contato` também em pedidos). Expedição, Caixa, Vendas Hoje, Inspetor e cupom ESC/POS priorizam o telefone sem corromper `(DD) 9XXXX-XXXX` nem enfraquecer o bloqueio de CPF/cartão em texto livre.
- **Verificação:** com Node.js `v22.24.0` local, `npm run typecheck`, `npm run build` e `npm test` (`77/77` aprovados), além da validação BOM UTF-8 (`EF BB BF`) e `ParseErrors=0` em `scripts/*.ps1`, varredura CSP de `public/` e checagem de porta `3000` livre. Restam ensaios físicos de pareamento WhatsApp e impressão térmica fora deste ambiente.

---

## 8. Bloco 2A — Ícone PNG e Unificação de Conexões em Configurações

Execução coordenada via Orca Orchestration (worker Codex na trilha técnica e Neon na trilha de UI), sobre a base `v1.0.3`, sem novas dependências e com `package.json` intacto em `1.0.3`.

- **Ícone definitivo** — O pacote inclui o original `public/icone.svg`, o PNG RGBA de 2000×2000 pixels e o ICO de 16 camadas. Os três arquivos aprovados são distribuídos sem regeneração.
- **Unificação de Conexões em Configurações:** a tela redundante `#screen-conexoes`, o botão `← Voltar para Pedidos`, o link `QR Code / Conexões` e o CSS/JS mortos foram removidos de `public/index.html`, `public/estilos.css`, `public/js/api.js`, `public/js/impressao.js`, `public/js/configuracoes.js` e `public/js/painel.js`. Os controles foram absorvidos em **Configurações** preservando o gate dirty/salvar do formulário: **WhatsApp** (status SSE, número/conta, QR, pausa e desconexão), **IA (Gemini)** (status SSE, resumo de modelo/debounce e `Testar Chave Gemini` no card da chave), **Impressora** (status SSE, `Imprimir Cupom de Teste` e prévia `#cfgTicketPreview`) e **Sistema & Diagnóstico** (atualizações, resumo de backup e log SSE `#diagLogBox` com `Limpar log`). Os 3 indicadores do rodapé (`#sbWaBtn`, `#sbGeminiBtn`, `#sbPrinterBtn`) abrem diretamente as categorias correspondentes.
- **Verificação** — Os testes conferem a estrutura dos três ícones e comparam seus bytes após a instalação isolada do ZIP de teste.

---

## 9. Bloco 2B — Excel no Estoque, Estoque Ativo na IA e Molde Universal de Regras

Execução coordenada via Orca Orchestration (worker Codex na trilha técnica e Neon na trilha de UI), com `package.json` mantido em `1.0.3`, apenas `exceljs` (`4.4.0`) adicionada em `dependencies` e os três ícones congelados preservados (`public/icone.svg`, `public/icone.png` e `scripts/balcao.ico`). Sem migração nova de banco (`user_version = 4`).

- **Excel `.xlsx` no Estoque:** novo módulo `src/catalogo/planilha.ts` com `exceljs` e rotas `GET /api/produtos/modelo.xlsx`, `GET /api/produtos/exportar.xlsx` e `POST /api/produtos/importar.xlsx` (validação de `Origin`, corpo binário até 5 MB e 5.000 linhas, `400` para arquivo inválido e `413 arquivo_grande`, sinônimos de cabeçalhos, normalização de preços e booleanos, upsert transacional por nome normalizado com movimentação de estoque e evento SSE `produto.atualizado` `{ lote: true, criados, atualizados }` após commit). Na tela `/apps/catalogo`, foram adicionados controles para importar, exportar e baixar modelo `.xlsx`, feedback estruturado com lista de erros por linha e dica discreta para gerar regras com IA em **Configurações**. `scripts/pacote.mjs` inclui `exceljs` em produção (com smoke test de importação no staging) e valida a presença dos três ícones no pacote.
- **IA lendo Estoque ativo:** `formatarCatalogoAtivo()` em `src/ia/prompt.ts` injeta produtos ativos no prompt em formato compacto (`Nome | R$ XX,XX [| Código]`, teto de 300 itens e 12.000 caracteres), respeitando `incluir_catalogo` e orientando a IA a usar o estoque como cardápio principal.
- **Molde Universal + Sugestão de Regras por IA:** `MOLDE_REGRAS_PADRAO` em `src/config.ts` é exposto em `GET /api/configuracao` (`molde_regras_padrao`) e retornado como fallback quando `cardapio_regras` está vazio no banco (sem sobrescrever textos salvos). `src/ia/regras.ts`, `Interpretacao.sugerirRegras()` e `POST /api/configuracoes/sugerir-regras` (com alias `/api/configuracao/sugerir-regras`) geram rascunho em texto plano lendo estoque ativo e `nome_loja`, sem persistência automática e com erros locais limpos (sem vazar chave nem URL). Em **Configurações → IA (Gemini)**, a seção foi renomeada para **Regras da Loja, Adicionais e Avulsos** com os botões **Preencher com IA usando o Estoque** e **Restaurar molde padrão** integrados ao fluxo dirty/salvar.
- **Verificação:** com Node.js `v22.24.0` local (`node-win-x64`), `npm run typecheck`, `npm run build` e `npm test` (`82/82` aprovados, 0 falhas, 0 pulados) passaram sem erros, incluindo staging com `import 'exceljs'` e os três ícones congelados preservados. Auditoria CSP em `public/` retornou zero ocorrências, `package.json` manteve versão `1.0.3` com apenas `exceljs` (`4.4.0`) adicionada e a porta `3000` permaneceu livre.
