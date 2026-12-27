# BalcãoOS · Auditoria Geral de Código e UI

Este relatório consolida a auditoria coordenada realizada após a v1.0.2, com posse exclusiva de arquivos entre duas trilhas:

- **Trilha Técnica (worker Codex via Orca Orchestration):** `src/**`, `migrations/**`, `scripts/**` e `tests/**`.
- **Trilha UI/Design (Coordenador):** `public/**` e `docs/**`.

Foram aplicadas apenas correções cirúrgicas de severidade **P1** (nenhum bug P0 confirmado). A versão em `package.json` permanece `1.0.2`, sem commits, tags ou alterações em `%LocalAppData%\BalcaoOS`.

---

## 1. Bugs P1 corrigidos

| Severidade | Trilha | Arquivo | Causa Raiz | Correção |
| --- | --- | --- | --- | --- |
| P1 | Técnica | `src/ia/interpretacao.ts` | Erros externos de IA e download de mídia podiam ecoar fragmentos de conversa ou URLs privadas no log. | Substituído por mensagens locais fixas por status HTTP (404, 429 e erro geral), preservando etapa e status HTTP. Coberto em `tests/ia.test.mjs`. |
| P1 | Técnica | `src/ia/validar.ts` | Retratação explícita em outra mensagem nova era sobreposta por solicitação anterior de troca/cancelamento, e `"não precisa troco"` gerava falso positivo. | Bloqueada troca/cancelamento diante de retratação explícita (`troc(?!o\b)`) e removida a expressão `"não precisa (de) troco"` antes da checagem em `evidencia()`. Coberto em `tests/ia.test.mjs`. |
| P1 | Técnica | `src/impressao/escpos.ts` | Hífens e dígitos Unicode (como `‑`, `–`, `−`) burlavam o filtro de CPF e cartão em `textoSeguro()`. | Regex atualizada para `\p{Nd}` e `\p{Pd}−` com flag `u`. Coberto em `tests/ia.test.mjs`. |
| P1 | Técnica | `tests/atualizacao.test.mjs` | Limpeza síncrona `rmSync` falhava com `hookFailed EBUSY` no Windows antes do atualizador destacado concluir `finally` e liberar `cwd`. | Teste 8 aguarda a remoção de `temp/update-*` e `instalacaoTemporaria(t)` usa `rm` assíncrono (`maxRetries: 40, retryDelay: 150`). |
| P1 | UI | `public/js/pedidos.js`, `public/js/impressao.js` | SSE `ticket.atualizado` apagava `#aviso-ticket`, tirava o inspetor de cópias reimpressas e `resolverTickets()` selecionava original `invalidado` após pré-alteração. | Atualização silenciosa com `limparAviso: false`, preservação de `ticketManualId` e prioridade para ticket `pedido` não invalidado. |
| P1 | UI | `public/js/configuracoes.js`, `public/index.html` | `#btnCfgSalvar` fora do `<fieldset>` permanecia ativo durante carga/falha, falha inicial destravava formulário vazio e SSE sobrescrevia campos editados. | `#btnCfgSalvar` iniciado `disabled`, controlado junto com `carregada`; SSE ignora recarga quando há qualquer alteração não salva. |
| P1 | UI | `public/estilos.css`, `public/js/impressao.js` | Tabela da Comanda cortava botões `+` (`88px`) e `×` (`34px`), cupom 80mm/48 colunas quebrava linha no inspetor (`340px`) e `.stock-form` não garantia rolagem vertical. | Larguras ajustadas (`col-cmd-qtd: 98px`, `col-cmd-del: 42px`, `caixa-right: 410px`, `orders-right: 368px`, `col-vnd-acao: 104px`, `col-stk-acao: 160px`), classe `.ticket-paper.is-wide` (48 col), `flex: 1; min-height: 0` e tipografia de labels em `.stock-form`, e `word-break: break-word` em `.log-box`. |
| P1 | UI | `public/estilos.css`, `public/index.html` | Banner de alerta truncava diferenças com reticências, foco no banner ficava verde sobre vermelho, `#vendasNotice` exibia erros em verde (`text-ok`) e `--warn` claro (`#A16207`) ficava em 4.10:1 (< WCAG AA). | Quebra limpa em `.alert-item-text`, foco branco `var(--alert-text)` no alerta, `:focus` sem sobrescrever `:focus-visible`, `#vendasNotice` com `.inline-notice` e `--warn: #8C5306` (5.17:1). |
| P1 | UI | `public/js/painel.js` | Falha em `#pausa` na topbar escrevia erro em `#aviso-leitura` oculto; `#sbVersion` e `#updAtual` ignoravam `versao_atual` de `/api/status`. | Erro de `#pausa` exibido também no aviso da tela ativa com log `WARN`; `#sbVersion` e `#updAtual` populados com `versao_atual`. |
| P1 | UI | `public/js/vendas.js`, `public/js/impressao.js` | `await res.json()` sem `.catch` quebrava em resposta não-JSON, chave idempotente de reimpressão só era limpa em `409` e falha no histórico deixava a tabela vazia. | Parsing seguro com `res.json().catch(() => null)`, limpeza de chave em qualquer status `4xx` e linha de erro explícita em `#vendasTbody`. |
| P1 | UI | `public/apps/catalogo/catalogo.js` | Botão `Desativar` permitia duplo clique, ajuste de estoque não tinha timeout e desconexão SSE não dava feedback visual. | Bloqueio do botão `Desativar` durante requisição, `AbortSignal.timeout(15000)` em movimentos e listener SSE `error` com limpeza ao reconectar. |

---

## 2. Itens P2 identificados (não aplicados)

1. `src/whatsapp/sessoes.ts`: aliases de sessão permanecem retidos após expiração.
2. `scripts/instalar-balcao-os.ps1`: rollback silencia erros de `Move-Item`.
3. `public/js/importar-itens.js`: normalização remove pontuação e pode equiparar `"1,5 L"` a `"15 L"` quando apenas um existe no catálogo ativo.
4. `public/index.html` e `public/js/api.js`: atributos `aria-selected`/`role="tab"` ausentes na barra de abas e ausência de helper centralizado de feedback vazio para foco de leitor de tela.
5. `public/js/configuracoes.js`: `aguardarReinicio` mantém intervalo fixo de `1500 ms` mesmo quando a aba está oculta.
6. `public/js/vendas.js`: `agendarVirada()` não limpa o timer anterior em cenários hipotéticos de recarga de módulo e mantém dependência do relógio local.
7. `public/js/painel.js`: `registrarLog()` não oferece botão explícito para limpar o log visual da tela de conexões.
8. `public/apps/catalogo/catalogo.js`: edição de preço aceita digitação livre antes da validação de submit, sem normalização visual ao sair do campo.

---

## 3. Verificação e notas operacionais

- **Runtime local:** Node.js `v22.24.0` (`node-win-x64` no início do `PATH`).
- **Validação final:** `npm run typecheck`, `npm run build` e `npm test` executados no gate final após a consolidação das duas trilhas (resultados registrados em `docs/STATE.md`).
- **CSP e segurança:** varredura estática em `public/` e no `git diff public/` confirmou zero `style=`, zero `.style.`, zero `on*=` inline em HTML e zero `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`/`javascript:`. Nenhuma chave real ou arquivo em `data/` rastreado no Git.
- **Porta `3000`:** ocupada por `PID 9664` (instância instalada em `%LocalAppData%\BalcaoOS`), preservada intocada conforme regra. Os testes automatizados usam exclusivamente porta efêmera `0`.
- **Pendências fora do escopo:** inspeção visual nos dois temas no navegador real e ensaios físicos em máquina de loja (WhatsApp real, chave Gemini autorizada e impressora térmica).
