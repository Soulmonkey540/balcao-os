# BalcãoOS · Estado Atual do Projeto

Este documento registra o status consolidado da implementação e verificação dos blocos de trabalho do BalcãoOS.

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
