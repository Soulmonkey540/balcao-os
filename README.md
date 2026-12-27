# BalcãoOS

Aplicativo local para atendimento de balcão e delivery: observa o WhatsApp sem interferir na conversa, extrai pedidos com Gemini, imprime cupons térmicos ESC/POS e mantém caixa, vendas e estoque operando mesmo sem internet.

[![Release](https://img.shields.io/github/v/release/Soulmonkey540/balcao-os?style=flat-square&label=release&color=1F6A52)](https://github.com/Soulmonkey540/balcao-os/releases/latest)
![Windows 10/11 x64](https://img.shields.io/badge/Windows-10%2F11%20x64-3B4440?style=flat-square)
![Node.js 22](https://img.shields.io/badge/Node.js-22%20port%C3%A1vel-3B4440?style=flat-square)
![Local-first / SQLite](https://img.shields.io/badge/Local--first-SQLite-1F6A52?style=flat-square)

<!--
<p align="center">
  <img src="docs/prints/painel.png" alt="Painel principal do BalcãoOS" width="900" />
</p>
-->

## O que ele faz (e o que não faz de propósito)

**Recursos incluídos**
- **WhatsApp passivo:** conecta via WebSocket e QR Code local (`@whiskeysockets/baileys`), acompanhando cliente e atendente em conversas individuais.
- **Extração de pedidos com Gemini:** lê texto e áudio via API do Google AI Studio, identifica pedidos confirmados e destaca trocas ou cancelamentos em uma faixa fixa (`ATENÇÃO: TROCA / ALTERAÇÃO DE PEDIDO`) até reconhecimento manual.
- **Impressão térmica ESC/POS:** suporte a bobinas de `58 mm` e `80 mm` por USB compartilhada (spooler RAW do Windows), rede TCP/IP na porta `9100` ou simulador integrado.
- **Caixa, Vendas Hoje e Estoque:** registro de vendas, consulta rápida de preços e mini-app opcional de catálogo e estoque (`/apps/catalogo`), tudo funcional offline.
- **Backup automático:** cópia semanal consistente do banco SQLite com rotação, mantendo as 4 versões mais recentes em `data/backups/`.

**Decisões intencionais**
- **Não responde clientes no WhatsApp:** nunca envia mensagens, confirmações de leitura ou respostas automáticas; a conversa permanece 100% com o atendente.
- **Não exige Docker nem nuvem:** roda em um único processo local, sem banco externo, assinatura ou dependência de internet para vender e imprimir.
- **Não exige permissão de Administrador:** instala no perfil do usuário atual, sem mexer em pastas do sistema nem pedir instalação manual de dependências.

---

## Instalação Rápida — Windows 10/11 (64-bit)

1. Abra a [página da última release](https://github.com/Soulmonkey540/balcao-os/releases/latest) e baixe **`instalar-balcao-os.bat`**.
2. Execute o arquivo com duplo clique na conta do operador do caixa.
3. Abra o atalho **BalcãoOS** na Área de Trabalho e conclua a tela de **Boas-Vindas** (nome da loja, impressora térmica e, quando quiser, chave do Gemini e QR do WhatsApp).

O instalador provisiona tudo de forma isolada em `%LocalAppData%\BalcaoOS` com runtime Node.js 22 portável verificado por SHA-256, cria o atalho em janela limpa (`--app`) e registra a inicialização automática no logon. Atualizações futuras são aplicadas pelo botão **Atualizar Agora** em **Configurações -> Atualização do BalcãoOS**, com backup do banco e rollback automático em caso de falha.

> **Requisito:** Windows 10 ou Windows 11 de 64 bits (x64) e porta local `3000` livre. **Windows 7 e 8/8.1 não são suportados.**

---

## Arquitetura & Dados Locais

O servidor sobe apenas em loopback (`http://localhost:3000`) com **Node.js 22**, **TypeScript**, **Express 5**, **SQLite (`better-sqlite3` em modo WAL)**, **Baileys**, impressão **ESC/POS** em TypeScript puro e interface nativa em **HTML, CSS e JavaScript** (sem bundler e com eventos em tempo real via SSE).

| Diretório (`%LocalAppData%\BalcaoOS\`) | Conteúdo | Comportamento na atualização |
| --- | --- | --- |
| `runtime/` | Binário isolado `node.exe` (Node.js 22 x64) | Mantido entre versões |
| `app/` | Código compilado (`dist/`), `migrations/`, `public/`, `scripts/` e `node_modules/` | Substituído de forma atômica via `atualizar.bat` |
| `data/` | `balcao.db` (+ arquivos WAL), `backups/`, `auth_baileys/` e `logs/` | **Nunca é apagado ou sobrescrito** |

Nenhum dado da loja sai do computador, exceto as chamadas opcionais feitas diretamente à API do Google Gemini com a chave configurada pelo próprio usuário.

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
