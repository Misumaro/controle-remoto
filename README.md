# Controle remoto

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Android](https://img.shields.io/badge/Android-7%20a%2017-3DDC84?style=flat-square&logo=android&logoColor=white)
![WebCodecs](https://img.shields.io/badge/WebCodecs-H.264%20GPU-E86A2C?style=flat-square)
![WebUSB](https://img.shields.io/badge/WebUSB-Direto%20no%20Navegador-E86A2C?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-181816?style=flat-square)

Aplicação web de **baixa latência** para espelhamento e controle total de aparelhos **Android (7 a 17)** diretamente pelo navegador — funcionando **na nuvem via WebUSB (sem instalar nada)** ou **localmente via Wi-Fi / USB-C**.

> **Acesse online (USB direto no Chrome/Edge):** https://controle-remoto-mu.vercel.app/

Construída com **Node.js**, **TypeScript**, **WebUSB (`@yume-chan/adb`)**, **WebSockets binários**, **WebCodecs (H.264 por GPU)**, **Web Audio API (PCM 48 kHz estéreo)** e **`scrcpy-server v5.1`**.

---

## Prévia da interface

### Controle ao vivo do aparelho
![Interface de controle ao vivo](docs/preview-controle.jpg)

### Pareamento por QR Code e painel lateral
![Tela de pareamento por QR Code](docs/preview-pareamento.png)

---

## Mapa mental do projeto

![Mapa mental do projeto Controle remoto](docs/mapa-mental.svg)

---

## Principais recursos

- **Vídeo em tempo real acelerado por GPU:** captura H.264 por hardware no aparelho e decodificação nativa via `VideoDecoder` (WebCodecs) no navegador, com perfis de **120 fps**, **60 fps** e **Original**.
- **Áudio estéreo sincronizado:** transmissão PCM 16-bit 48 kHz estéreo com controle de volume independente no navegador e opção `audio_dup` para manter ou silenciar o alto-falante físico do aparelho.
- **Modo híbrido (WebUSB na nuvem + servidor local):**
  - **USB direto no navegador (WebUSB):** funciona direto na URL hospedada (Chrome/Edge) sem instalar Node.js nem ADB no PC.
  - **QR Code Wi-Fi (mDNS) e código de 6 dígitos automático:** pareamento sem cabo usando o servidor local.
  - **Cabo USB-C plug-and-play:** conversão em 1 clique para modo Wi-Fi TCP/IP.
- **Controle completo de entrada:** clique, arraste, scroll, zoom com pinça (`Ctrl + arrastar`), teclado físico com acentuação em português, área de transferência bidirecional (`Ctrl+C` / `Ctrl+V`) e modo **tela física apagada**.
- **Transferência bidirecional de arquivos (PC ↔ Celular):** envio por seleção ou *Drag & Drop* direto para `/sdcard/Download/` (com atualização automática da Galeria) e download de arquivos recentes de `Download` e `Câmera`.
- **100% offline:** depois do setup inicial, nenhum recurso externo ou acesso à internet é utilizado.

---

## Arquitetura

```mermaid
flowchart LR
  subgraph Browser["Navegador (Chrome / Edge / Brave)"]
    UI["Interface Industrial\n(HTML + CSS + TS)"]
    DEC["WebCodecs VideoDecoder\n(H.264 via GPU)"]
    AUD["Web Audio API\n(PCM 48 kHz Estéreo)"]
  end

  subgraph Server["Servidor Local (Node.js + Express)"]
    SEC["Camada de Segurança\n(CSP, CSRF, PIN, Rate Limit)"]
    MDNS["Pareamento QR + mDNS\n(adb mdns + Bonjour)"]
    BRIDGE["Bridge scrcpy v5.1\n(Video + Audio + Control)"]
  end

  subgraph Phone["Aparelho Android (7 a 17)"]
    SCRCPY["scrcpy-server v5.1\n(H.264 HW + Audio + Input)"]
  end

  UI <-->|"REST API (HttpOnly + CSRF)"| SEC
  DEC <-->|"WebSocket Binário"| BRIDGE
  AUD <-->|"WebSocket Binário"| BRIDGE
  UI -->|"Toque / Teclado / Arquivos"| BRIDGE
  SEC --- MDNS
  SEC --- BRIDGE
  MDNS <-->|"ADB TLS Pairing"| Phone
  BRIDGE <-->|"ADB Wi-Fi TLS ou USB-C"| SCRCPY
```

---

## Requisitos

- **Computador:** Windows 10/11 (ou Linux/macOS) com **Node.js 20+** e navegador baseado em Chromium (**Chrome**, **Edge** ou **Brave** — necessário para WebCodecs e saída de áudio do sistema).
- **Celular:** Android 7–17 (Android 11+ para *Depuração por Wi-Fi* sem cabo).

---

## Como usar

### Opção A — Direto no navegador via WebUSB (sem instalar nada)
1. Abra **https://controle-remoto-mu.vercel.app/** no **Chrome** ou **Edge**.
2. No Android, ative **Depuração USB** (*Configurações → Opções do desenvolvedor*).
3. Conecte o cabo **USB-C**, clique em **Conectar por USB-C**, escolha o aparelho e toque em **Permitir** na tela do celular.

*(No Windows, garanta que nenhum `adb.exe` local esteja aberto ocupando a porta USB.)*

### Opção B — Servidor local no VS Code (Wi-Fi QR Code + 6 dígitos + USB)

1. Abra a pasta do projeto no **VS Code** (`File → Open Folder`).
2. Pressione **`F5`** (configuração *Iniciar Controle remoto (Produção)*) — o VS Code compila, inicia o servidor e abre **http://localhost:3000** automaticamente no navegador.
3. Ou rode pelo terminal integrado do VS Code (`Ctrl + '`):

```powershell
npm install
npm run setup
npm run build
npm start
```

> **Tasks integradas:** use `Ctrl + Shift + B` para compilar, ou `Ctrl + Shift + P → Tasks: Run Task` para executar `setup`, `dev`, `test` ou `check`.

---

## Como conectar o celular

### 1. Ativar o Modo Desenvolvedor (apenas na primeira vez)
1. No Android, abra **Configurações → Sobre o telefone → Informações do software**.
2. Toque **7 vezes** em **Número de compilação** para ativar as **Opções do desenvolvedor**.

### 2. Conectar por Wi-Fi (sem cabo)
1. Abra **Configurações → Opções do desenvolvedor** e ative **Depuração por Wi-Fi**.
2. Toque **em cima do texto "Depuração por Wi-Fi"** para abrir a tela interna.
3. Escolha uma das duas opções:
   - **Parear dispositivo com código QR:** aponte o leitor interno do Android para o QR Code em `http://localhost:3000` *(não use a câmera comum do celular, pois ela interpreta o QR como rede Wi-Fi)*.
   - **Parear dispositivo com código de pareamento:** assim que abrir o código de 6 dígitos no celular, uma barra de pareamento aparece automaticamente no navegador — digite apenas os 6 dígitos.

> Após o primeiro pareamento, o aparelho reconhece este computador automaticamente nas próximas conexões.

### 3. Uso 100% sem internet
- **Via cabo USB-C:** ative **Depuração USB** em *Opções do desenvolvedor* e plugue o cabo. Funciona até em Modo Avião.
- **Via Wi-Fi sem internet:** funciona normalmente no roteador local ou usando o **Roteador Wi-Fi (Hotspot)** do próprio celular com os dados móveis desligados.

---

## Atalhos de controle

| Ação | Comando |
| --- | --- |
| Toque / arrastar | Clique esquerdo / arrastar |
| Voltar | Botão direito do mouse |
| Tela inicial (Home) | Botão do meio do mouse |
| Rolar tela | Rodinha do mouse |
| Zoom com pinça (2 dedos) | `Ctrl` + arrastar na tela |
| Colar texto do PC no celular | `Ctrl + V` |
| Copiar texto do celular | `Ctrl + C` |
| Enviar arquivo para `Download` | Arrastar e soltar na tela ou na aba **Arquivos** |

---

## Segurança

O servidor local e o deploy na Vercel foram endurecidos com proteção em múltiplas camadas:

- **Sessão com expiração real (TTL):** cookies `HttpOnly; SameSite=Strict` (com flag `Secure` automática em HTTPS) e expiração server-side de **12 horas** (nenhum token salvo em `localStorage`).
- **Acesso remoto protegido por PIN com lockout:** conexões em `localhost` entram direto; acessos de outros dispositivos na rede Wi-Fi exigem o **PIN de 6 dígitos** exibido no terminal (ou definido via `ACCESS_PIN`), com bloqueio anti força-bruta (`HTTP 429` após **5 tentativas em 5 minutos**).
- **Proteção CSRF & Anti-CSWSH:** cabeçalho `X-CSRF-Token` verificado com `timingSafeEqual` em todas as rotas de mutação e validação de `Origin` no upgrade do WebSocket.
- **CSP estrita e headers de segurança (local e Vercel):** `Content-Security-Policy` sem `'unsafe-inline'` nem `'unsafe-eval'`, `Strict-Transport-Security` (HSTS), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy` restritiva (`usb=(self)`) e remoção de `X-Powered-By`.
- **Validação por whitelist, sanitização e Rate Limiting:** validação estrita de seriais ADB, `IP:Porta`, códigos de 6 dígitos, payload de mensagens de controle, limites numéricos no WebUSB, sanitização de nomes de arquivos contra *path traversal* e *word-splitting*, além de limite de requisições por IP (`HTTP 429` + `Retry-After`).
- **Remoção segura de aparelho:** o botão **Remover** encerra o espelhamento, remove `/data/local/tmp/scrcpy-server.jar` do celular, desconecta o ADB e oferece a opção de **revogar as chaves ADB deste PC** (`adbkey` / `adbkey.pub`).
- **Dependências e testes:** `npm audit --omit=dev` com **0 vulnerabilidades** e **18 testes automatizados** cobrindo protocolo, API e segurança.

---

## Variáveis de ambiente opcionais

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP/WebSocket do servidor |
| `ACCESS_PIN` | *aleatório (6 dígitos)* | PIN fixo para desbloqueio de acessos vindos da rede local |

---

## Estrutura do projeto

```text
controle-remoto/
├── .vscode/                 # Configurações de execução (F5), tasks e editor no VS Code
│   ├── extensions.json
│   ├── launch.json
│   ├── settings.json
│   └── tasks.json
├── src/
│   ├── client/              # Frontend TypeScript + Vite (WebCodecs, Web Audio, WebUSB, UI)
│   │   ├── index.html
│   │   ├── public/
│   │   │   └── scrcpy-server.bin # Binário scrcpy v5.1 enviado via WebUSB
│   │   └── src/
│   │       ├── audio.ts     # Player PCM 48 kHz estéreo via Web Audio API
│   │       ├── decoder.ts   # Decodificador H.264 Annex-B via WebCodecs
│   │       ├── keycodes.ts  # Mapeamento teclado físico -> Android KeyEvent
│   │       ├── main.ts      # Controlador da interface, WebSocket, WebUSB e arquivos
│   │       ├── styles.css   # Sistema visual escuro/claro
│   │       └── webusb-scrcpy.ts # Motor ADB + scrcpy v5.1 direto no navegador
│   ├── server/              # Backend Node.js + Express + WebSocket
│   │   ├── adb.ts           # Wrapper ADB, mDNS, screenshots e transferência de arquivos
│   │   ├── index.ts         # API REST, servidor estático e upgrade WebSocket
│   │   ├── qr-pairing.ts    # Gerador de QR Code ADB + descoberta mDNS
│   │   ├── scrcpy-protocol.ts # Serialização/parser binário do protocolo scrcpy v5.1
│   │   ├── scrcpy-session.ts  # Gerenciamento da sessão de vídeo, áudio e controle
│   │   └── security.ts      # CSP, CSRF, sessão HttpOnly, PIN LAN, validação e rate limit
│   └── shared/
│       └── protocol.ts      # Contratos de tipos compartilhados cliente/servidor
├── docs/                    # Imagens de prévia e mapa mental vetorial SVG
├── tests/                   # Suíte Vitest (protocolo, API e segurança)
├── scripts/
│   └── setup-tools.mjs      # Download automático de ADB e scrcpy-server v5.1
├── dist/                    # Artefatos compilados (dist/client e dist/server)
├── vercel.json              # Configuração de deploy estático na Vercel
├── .editorconfig            # Padrão de indentação e encoding
├── .env.example             # Modelo de variáveis de ambiente
├── .prettierrc              # Formatação padronizada
├── LICENSE                  # Licença MIT
└── package.json             # Scripts e dependências
```

---

## Scripts disponíveis

| Comando | Descrição |
| --- | --- |
| `npm run setup` | Baixa e valida `adb` e `scrcpy-server v5.1` em `bin/` |
| `npm run dev` | Inicia o servidor backend em modo watch (`tsx`) |
| `npm run build` | Compila frontend (`dist-client/`) e backend (`dist-server/`) |
| `npm start` | Inicia o servidor de produção em `http://localhost:3000` |
| `npm run typecheck` | Executa checagem estrita de tipos (cliente e servidor) |
| `npm test` | Executa todos os testes automatizados (`Vitest`) |
| `npm run check` | Executa a validação completa (`typecheck` + `test` + `build`) |
