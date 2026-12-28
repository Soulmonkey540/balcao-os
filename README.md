<p align="center">
  <img src="public/icone.png" width="76" alt="BalcãoOS" />
</p>
<h1 align="center">BalcãoOS</h1>
<p align="center">
  Do pedido no WhatsApp ao cupom térmico, direto no PC do balcão.<br />
  Caixa, consulta de preços e estoque funcionam mesmo sem internet.
</p>
<p align="center">
  <a href="https://github.com/Soulmonkey540/balcao-os/releases/tag/v1.1.0"><img src="https://img.shields.io/badge/Release-v1.1.0-1F6A52?style=flat-square" alt="Release v1.1.0" /></a>
  <img src="https://img.shields.io/badge/Windows-10%2F11%20x64-3B4440?style=flat-square" alt="Windows 10/11 x64" />
  <img src="https://img.shields.io/badge/Node.js-22%20port%C3%A1til-3B4440?style=flat-square" alt="Node.js 22 portátil" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square" alt="TypeScript" />
  <img src="https://img.shields.io/badge/SQLite-Local--first-1F6A52?style=flat-square" alt="SQLite Local-first" />
  <img src="https://img.shields.io/badge/82%20testes-1F6A52?style=flat-square" alt="82 testes" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/Licen%C3%A7a-MIT-3B4440?style=flat-square" alt="Licença MIT" /></a>
</p>
<p align="center">
  <strong><a href="https://github.com/Soulmonkey540/balcao-os/releases/latest">Baixar a versão mais recente para Windows x64</a></strong>
</p>

## Prévia da interface

Na **Expedição**, confira os pedidos, identifique trocas e aprove a impressão com a prévia do cupom ao lado.

![Expedição com fila de pedidos, troca pendente e prévia do cupom de 58 mm](docs/screenshots/expedicao.png)

| Estoque | Configurações |
| :---: | :---: |
| [![Cadastro de produtos, saldos e planilhas Excel](docs/screenshots/estoque.png)](docs/screenshots/estoque.png) | [![Configuração do Gemini e regras da loja a partir do estoque](docs/screenshots/configuracoes.png)](docs/screenshots/configuracoes.png) |

O tema **Papel & Pinho** acompanha o modo claro ou escuro do sistema. As capturas mostram o modo claro com dados fictícios.

## O que ele faz

- **WhatsApp 100% passivo.** O `@whiskeysockets/baileys` acompanha os dois lados das conversas individuais. O telefone é a identificação principal do cliente. Se o sistema não conseguir resolver um `@lid` com segurança, usa o nome disponível e oculta os IDs internos.
- **Gemini integrado ao Estoque.** A IA interpreta texto e áudio. Com a integração habilitada, o sistema lê automaticamente os produtos ativos do SQLite e os envia como cardápio principal. Em **Configurações → IA (Gemini)**, edite o molde universal pré-preenchido ou use **Preencher com IA usando o Estoque** e revise o rascunho antes de salvar.
- **Alerta fixo de trocas e cancelamentos.** A faixa **ATENÇÃO: TROCA / ALTERAÇÃO DE PEDIDO** mostra as diferenças até o operador selecionar **Marcar como visto**, mesmo após reiniciar. Se o original já saiu, um cupom especial identifica o pedido e detalha a mudança.
- **Caixa e Vendas Hoje.** Registre vendas avulsas ou importe pedidos da Expedição. Consulte preços e totais por forma de pagamento. A baixa de estoque é opcional e só ocorre ao confirmar a venda.
- **Estoque e planilhas Excel (`.xlsx`).** Gerencie produtos offline em `/apps/catalogo`. A importação transacional atualiza produtos pelo nome normalizado para evitar duplicatas e aponta erros por linha. O `exceljs` gera a exportação e a planilha modelo.
- **Impressão térmica ESC/POS (58 mm e 80 mm).** Use uma impressora USB compartilhada pelo spooler RAW do Windows, TCP/IP na porta `9100` ou o simulador integrado. Um filtro automático bloqueia a impressão acidental de CPF e dados de cartão no cupom.
- **Configurações unificadas e diagnóstico em tempo real.** Os atalhos do rodapé levam ao pareamento por QR Code, ao teste da chave Gemini e ao cupom de teste com prévia. **Sistema & Diagnóstico** reúne o log de eventos via SSE e o estado dos backups.
- **Backup automático semanal.** O sistema cria uma cópia consistente do SQLite em modo WAL e mantém as quatro mais recentes em `data/backups/`.

### Decisões intencionais

- **Não responde aos clientes no WhatsApp.** O atendente conduz a conversa. O BalcãoOS não envia mensagens nem confirmações de leitura.
- **Não exige Docker nem servidor na nuvem.** Um único processo local atende o caixa e a impressora. WhatsApp e Gemini são opcionais e dependem de internet.
- **Não exige permissão de administrador.** A instalação usa o perfil do operador e inclui as dependências necessárias.

## Instalação rápida — Windows 10/11 (64-bit)

1. Na [última release](https://github.com/Soulmonkey540/balcao-os/releases/latest), baixe **`instalar-balcao-os.bat`**.
2. Na conta do operador do caixa, execute o arquivo com um duplo clique.
3. Abra o atalho **BalcãoOS** na Área de Trabalho e conclua as **Boas-Vindas**. Informe o nome da loja e configure a impressora. A chave do Gemini e o pareamento do WhatsApp podem ficar para depois.

> **Requisitos** — Windows 10 ou 11 de 64 bits (x64), porta local `3000` livre e internet para baixar os componentes da instalação. **Windows 7 e 8/8.1 não são suportados.**

O instalador verifica o Node.js 22 portátil por SHA-256, cria o atalho em janela dedicada (`--app`) e configura a inicialização automática ao entrar no Windows.

Para atualizar, abra **Configurações → Sistema & Diagnóstico → Verificar Atualizações** e selecione **Atualizar Agora**. O sistema faz backup do banco antes da atualização e restaura a versão anterior do aplicativo em caso de falha.

## Fluxo e arquitetura

```mermaid
flowchart LR
    A["WhatsApp<br/>(Baileys passivo)"] --> B["Debounce"]
    B --> C["Gemini + Estoque<br/>(SQLite)"]
    C --> D["Fila de pedidos<br/>(SSE)"]
    D --> E["Aprovação<br/>no balcão"]
    E --> F["Cupom ESC/POS<br/>58 mm ou 80 mm"]
```

O debounce agrupa mensagens da mesma conversa após 12 a 15 segundos de silêncio. O servidor valida a resposta do Gemini e grava o pedido confirmado e seu cupom em uma única transação. Por padrão, o operador aprova a impressão em um clique. A loja também pode ativar a impressão automática.

- **Servidor local** — Node.js 22, TypeScript estrito e Express 5, com acesso restrito a `http://localhost:3000`.
- **Dados e impressão** — SQLite em modo WAL via `better-sqlite3`, planilhas com `exceljs` e geração de comandos ESC/POS em TypeScript puro.
- **Interface** — HTML, CSS e JavaScript nativos, política de segurança de conteúdo (CSP) estrita e atualizações em tempo real via Server-Sent Events (SSE).
- **Testes** — 82 testes em 9 suítes com `node:test` na v1.1.0.

### Dados locais

| Diretório (`%LocalAppData%\BalcaoOS\`) | Conteúdo | Comportamento na atualização |
| --- | --- | --- |
| `runtime/` | Binário isolado `node.exe` (Node.js 22 x64) | Mantido entre versões |
| `app/` | Código compilado (`dist/`), `migrations/`, `public/`, `scripts/` e `node_modules/` | Substituído de forma atômica via `atualizar.bat` |
| `data/` | `balcao.db` (+ arquivos WAL), `backups/`, `auth_baileys/` e `logs/` | **Nunca é apagado ou sobrescrito** |

**Privacidade** — Com a análise habilitada, a API do Google Gemini recebe textos e áudios recentes da conversa, as regras da loja e, se selecionado, o catálogo ativo. Áudios podem conter informações sensíveis faladas pelo cliente.

---

<details>
<summary><strong>Rodar no Linux</strong></summary>

O servidor Node.js + SQLite roda nativamente em Linux com **Node.js 20 ou 22** (preferencialmente Node 22 LTS).

```bash
git clone https://github.com/Soulmonkey540/balcao-os.git
cd balcao-os
npm ci
npm run build
```

Opcionalmente, defina `BALCAO_DATA_DIR` para guardar o banco e os logs fora da pasta do repositório.

Para manter em segundo plano com `systemd --user`, crie `~/.config/systemd/user/balcao-os.service`:

```ini
[Unit]
Description=BalcãoOS
After=network.target

[Service]
Type=simple
WorkingDirectory=/caminho/para/balcao-os
ExecStart=/usr/bin/node dist/main.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

Ative o serviço e abra o painel em janela dedicada:

```bash
systemctl --user daemon-reload
systemctl --user enable --now balcao-os.service
chromium --app=http://localhost:3000
```

Os modos de impressão **Simulador** e **TCP/IP (porta 9100)** funcionam diretamente no Linux. O modo **USB compartilhada** usa o spooler RAW do Windows (`scripts/imprimir-raw.ps1`) e não se aplica ao Linux.

</details>

<details>
<summary><strong>Desenvolvimento Local &amp; Empacotamento de Release</strong></summary>

O projeto exige **Node.js 20 ou 22** (`engines.node: "20.x || 22.x"`), usando **Node.js 22** (`node-win-x64` `22.24.0`) no Windows para manter alinhamento com o binário pré-compilado do `better-sqlite3`.

No PowerShell, coloque o runtime de desenvolvimento no `PATH` da sessão antes de rodar os scripts do `package.json`:

```powershell
$env:PATH = "$PWD\node_modules\node-win-x64\bin;$env:PATH"

npm run typecheck   # tsc --noEmit
npm run build       # compila src/ para dist/
npm test            # compila (pretest) e executa as 9 suítes locais
npm start           # sobe o servidor em http://localhost:3000
```

Para gerar o pacote de distribuição `win-x64`:

```powershell
$env:PATH = "$PWD\node_modules\node-win-x64\bin;$env:PATH"
npm run build
npm run release     # executa scripts/pacote.mjs
```

A pasta `pacotes/` recebe `BalcaoOS-v<versao>-win-x64.zip`, seu arquivo `.zip.sha256` e os instaladores `instalar-balcao-os.bat` e `instalar-balcao-os.ps1`. O pacote exclui `data/`, sessões do WhatsApp, logs, bancos locais, `.env*`, backups e `node-win-x64/`.

</details>

<details>
<summary><strong>Desinstalação</strong></summary>

Execute o desinstalador criado na pasta da instalação:

```cmd
%LocalAppData%\BalcaoOS\desinstalar.bat
```

O script para e remove a tarefa agendada `BalcaoOS`, exclui os atalhos, `app/`, `runtime/` e scripts auxiliares, e preserva `%LocalAppData%\BalcaoOS\data\` por padrão até confirmação explícita (`S/N`, padrão `N`).

Para desinstalar sem perguntar e garantir a manutenção dos dados:

```cmd
%LocalAppData%\BalcaoOS\desinstalar.bat --manter-dados
```

</details>

## Licença

[MIT](./LICENSE) © 2026 Gabriel Peres Martins.
