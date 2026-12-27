# BalcãoOS

Sistema local para atendimento de balcão e delivery em uma loja por computador. O atendente conduz a conversa no WhatsApp normalmente; o BalcãoOS observa de forma estritamente passiva, identifica pedidos com Google Gemini, destaca alterações e cancelamentos, prepara cupons térmicos ESC/POS e mantém vendas, consulta de preços, catálogo opcional e impressão funcionando mesmo sem internet.

- **Painel principal:** `http://localhost:3000/` (somente loopback `127.0.0.1`)
- **Mini-app de catálogo e estoque (opcional):** `http://localhost:3000/apps/catalogo`

---

## Requisitos

### Produção (Windows)

- **Sistema operacional:** **Windows 10 ou Windows 11 de 64 bits (x64)**.
  - **Windows 7 e Windows 8/8.1 não são suportados.**
- **Hardware recomendado:** CPU x64 básica (ex.: Intel Core i5-2320 ou equivalente), 8 GB de RAM, porta local `3000` livre.
- **Não requer instalação manual de Node.js, banco de dados ou compiladores na máquina da loja.** O instalador baixa e valida o runtime oficial Node.js 22 x64 por SHA-256.

---

## Instalação comercial no Windows (~15 minutos)

A instalação usa um único script (`instalar-balcao-os.bat`), disponível nos **GitHub Releases** do projeto.

### 1. Instalar o BalcãoOS (~4 minutos)

1. Entre no Windows com a conta do operador do caixa.
2. Baixe o arquivo **`instalar-balcao-os.bat`** da última release no GitHub e execute-o com duplo clique.
3. O script baixa automaticamente `scripts/instalar-balcao-os.ps1` e o pacote `BalcaoOS-v*-win-x64.zip`, além de provisionar o runtime Node.js 22 x64 com verificação SHA-256.

Tudo é instalado de forma isolada em **`%LocalAppData%\BalcaoOS`**, sem sujar pastas do sistema:

```text
%LocalAppData%\BalcaoOS\
├── app\            # Aplicação compilada e dependências de produção
├── runtime\        # Runtime Node.js 22 x64 isolado
├── data\           # Dados privados da loja (balcao.db, WAL, backups/, auth_baileys/, logs/)
├── abrir-painel.ps1
├── iniciar-oculto.vbs
├── atualizar.bat
└── desinstalar.bat
```

O instalador também:
- Cria os atalhos **BalcãoOS** na Área de Trabalho e no Menu Iniciar;
- Registra a tarefa agendada **BalcaoOS** para iniciar o servidor em segundo plano no logon do usuário;
- Valida a resposta local em `http://localhost:3000/api/status`.

> Para desinstalar posteriormente, execute `%LocalAppData%\BalcaoOS\desinstalar.bat` (o script pergunta antes de apagar `data\`, ou preserva tudo com `--manter-dados`).

### 2. Configuração inicial pela tela de Boas-Vindas (~4 minutos)

Ao abrir `http://localhost:3000/` pela primeira vez, o BalcãoOS exibe a tela de **Boas-Vindas** (`Configuração inicial`):

1. **Nome da loja:** identificação exibida no topo do painel e nos cupons.
2. **IA Gemini (opcional):** informe a chave do Google AI Studio e um modelo Flash ou Flash-Lite, depois clique em **Testar Chave Agora**. Pode ser deixado para depois.
3. **Impressora térmica:** escolha **Simulador**, **USB compartilhada** (`\\localhost\NomeCompartilhado`) ou **TCP/IP · 9100** (IPv4 privado), selecione a bobina (`58 mm` ou `80 mm`) e clique em **Imprimir Cupom de Teste**.
4. **WhatsApp passivo (opcional):** conecte via QR Code quando desejar iniciar a observação das conversas.

### 3. Atualização com 1 clique pelo painel

Quando houver nova versão publicada no GitHub Releases:

1. Acesse **Configurações -> Atualização do BalcãoOS**.
2. Clique em **Verificar Atualizações** e depois em **Atualizar Agora**.
3. O sistema cria um backup consistente do SQLite, troca a pasta `app\` de forma atômica via `atualizar.bat` (com rollback automático em caso de falha), aplica migrações pendentes e preserva integralmente `%LocalAppData%\BalcaoOS\data\`.

### 4. Regras de operação no balcão

- **WhatsApp estritamente passivo:** o sistema nunca envia mensagens, confirmações de leitura ou respostas automáticas aos clientes.
- **Pedidos e mudanças:** pedidos novos aguardam aprovação (ou seguem para impressão conforme configuração). Alterações e cancelamentos ficam em destaque na faixa fixa **`ATENÇÃO: TROCA / ALTERAÇÃO DE PEDIDO`** até reconhecimento manual com **Marcar como visto**.
- **Privacidade:** nunca informe CPF ou dados de cartão nas mensagens ou observações analisadas pela IA.

---

## Uso no Linux (avançado)

Embora o pacote de release seja voltado ao Windows x64, o servidor Node.js + SQLite roda diretamente em Linux com **Node.js 20 ou 22** (preferencialmente Node 22 LTS).

1. **Instalar e compilar:**
   ```bash
   git clone https://github.com/Soulmonkey540/balcao-os.git
   cd balcao-os
   npm ci
   npm run build
   ```
   *(Opcional: defina `BALCAO_DATA_DIR` para armazenar o banco em um diretório dedicado.)*

2. **Serviço em segundo plano com `systemd --user`:**
   Crie `~/.config/systemd/user/balcao-os.service`:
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
   Ative e inicie o serviço:
   ```bash
   systemctl --user daemon-reload
   systemctl --user enable --now balcao-os.service
   ```

3. **Abrir como aplicativo:**
   ```bash
   chromium --app=http://localhost:3000
   # ou:
   xdg-open http://localhost:3000
   ```

> **Nota sobre impressão no Linux:** os modos **Simulador** e **TCP/IP (porta 9100)** funcionam nativamente. O transporte **USB compartilhada** usa o spooler RAW do Windows (`scripts/imprimir-raw.ps1`) e não se aplica ao Linux.

---

## Desenvolvimento local e geração de release `win-x64`

O projeto exige **Node.js 20 ou 22** (`engines.node: "20.x || 22.x"`). No Windows de desenvolvimento, a dependência `node-win-x64` (`v22.24.0`) garante o runtime exato compatível com o binário pré-compilado do `better-sqlite3`.

### Rodar verificações no Windows (PowerShell)

```powershell
$env:PATH = "$PWD\node_modules\node-win-x64\bin;$env:PATH"
npm run typecheck
npm run build
npm test
```

### Gerar o pacote `.zip` de release (`win-x64`)

```powershell
$env:PATH = "$PWD\node_modules\node-win-x64\bin;$env:PATH"
npm run build
npm run release
```

O comando `npm run release` (`node scripts/pacote.mjs`) monta o staging limpo, valida `better_sqlite3.node` e os imports principais em memória e gera em `pacotes/`:
- `BalcaoOS-v<versao>-win-x64.zip`
- `instalar-balcao-os.bat`

Pastas privadas (`data/`, `node-win-x64/`, `.env*`, `*.db`, `*.bak`) são automaticamente excluídas do pacote e ignoradas pelo Git.
