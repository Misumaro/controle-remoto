# Controle remoto

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Android](https://img.shields.io/badge/Android-7%20a%2017-3DDC84?style=flat-square&logo=android&logoColor=white)
![WebCodecs](https://img.shields.io/badge/WebCodecs-H.264%20GPU-E86A2C?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-181816?style=flat-square)

Aplicação web local de **baixa latência** para espelhamento e controle total de aparelhos **Android (7 a 17)** diretamente pelo navegador — sem instalar aplicativo no celular e sem depender de internet.

Construída com **Node.js**, **TypeScript**, **WebSockets binários**, **WebCodecs (H.264 por GPU)**, **Web Audio API (PCM 48 kHz estéreo)** e **`scrcpy-server v5.1`**.

---

## Prévia da interface

### Controle ao vivo do aparelho
![Interface de controle ao vivo](docs/preview-controle.jpg)

### Pareamento por QR Code e painel lateral
![Tela de pareamento por QR Code](docs/preview-pareamento.png)

---

## Mapa mental do projeto

```mermaid
mindmap
  root((Controle remoto))
    Conexão
      QR Code Wi-Fi (mDNS)
      Código de 6 dígitos automático
      Cabo USB-C plug-and-play
      100% Offline (LAN / Hotspot / USB)
    Vídeo e Áudio
      H.264 Hardware Encoder
      WebCodecs GPU (120 / 60 fps)
      PCM 48 kHz Estéreo (Web Audio)
      audio_dup (PC + Celular ou só PC)
    Controle
      Mouse, arraste e scroll
      Zoom com pinça (Ctrl + arrastar)
      Teclado físico com acentos
      Modo tela física apagada
    Transferência
      Área de transferência (Ctrl+C / Ctrl+V)
      Upload Drag & Drop (PC -> Download)
      Download de arquivos (Download e Câmera)
    Segurança
      Cookie HttpOnly SameSite=Strict
      PIN de 6 dígitos na rede local
      CSRF + Anti-CSWSH (Origin)
      CSP estrita + Rate Limiting
      Remoção segura e revogação ADB
```

---

## Principais recursos

- **Vídeo em tempo real acelerado por GPU:** captura H.264 por hardware no aparelho e decodificação nativa via `VideoDecoder` (WebCodecs) no navegador, com perfis de **120 fps**, **60 fps** e **Original**.
- **Áudio estéreo sincronizado:** transmissão PCM 16-bit 48 kHz estéreo com controle de volume independente no navegador e opção `audio_dup` para manter ou silenciar o alto-falante físico do aparelho.
- **Pareamento sem cabo de 3 formas:**
  - **QR Code nativo** do Android (*Depuração por Wi-Fi*) com descoberta automática via mDNS (`adb mdns services` + Bonjour).
  - **Detecção automática de código de 6 dígitos** (sem precisar digitar IP ou porta).
  - **Cabo USB-C plug-and-play** com conversão em 1 clique para modo Wi-Fi TCP/IP.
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

## Início rápido no VS Code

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

O servidor foi endurecido para uso seguro tanto em `localhost` quanto em rede local:

- **Sessão segura:** cookies `HttpOnly; SameSite=Strict` (nenhum token salvo em `localStorage`).
- **Acesso remoto protegido por PIN:** conexões em `localhost` entram direto; acessos de outros dispositivos na rede Wi-Fi exigem o **PIN de 6 dígitos** exibido no terminal (ou definido via `ACCESS_PIN`).
- **Proteção CSRF & Anti-CSWSH:** cabeçalho `X-CSRF-Token` verificado com `timingSafeEqual` em todas as rotas de mutação e validação de `Origin` no upgrade do WebSocket.
- **CSP estrita e headers de segurança:** `Content-Security-Policy` sem `'unsafe-inline'` nem `'unsafe-eval'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` e remoção de `X-Powered-By`.
- **Validação por whitelist e Rate Limiting:** validação estrita de seriais ADB, `IP:Porta`, códigos de 6 dígitos, payload de mensagens de controle, nomes de arquivos contra *path traversal* e limite de requisições por IP (`HTTP 429` + `Retry-After`).
- **Remoção segura de aparelho:** o botão **Remover** encerra o espelhamento, remove `/data/local/tmp/scrcpy-server.jar` do celular, desconecta o ADB e oferece a opção de **revogar as chaves ADB deste PC** (`adbkey` / `adbkey.pub`).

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
│   ├── client/              # Frontend TypeScript + Vite (WebCodecs, Web Audio, UI)
│   │   ├── index.html
│   │   └── src/
│   │       ├── audio.ts     # Player PCM 48 kHz estéreo via Web Audio API
│   │       ├── decoder.ts   # Decodificador H.264 Annex-B via WebCodecs
│   │       ├── keycodes.ts  # Mapeamento teclado físico -> Android KeyEvent
│   │       ├── main.ts      # Controlador da interface, WebSocket e transferência
│   │       └── styles.css   # Sistema visual escuro/claro
│   ├── server/              # Backend Node.js + Express + WebSocket
│   │   ├── adb.ts           # Wrapper ADB, mDNS, screenshots e transferência de arquivos
│   │   ├── index.ts         # API REST, servidor estático e upgrade WebSocket
│   │   ├── qr-pairing.ts    # Gerador de QR Code ADB + descoberta mDNS
│   │   ├── scrcpy-protocol.ts # Serialização/parser binário do protocolo scrcpy v5.1
│   │   ├── scrcpy-session.ts  # Gerenciamento da sessão de vídeo, áudio e controle
│   │   └── security.ts      # CSP, CSRF, sessão HttpOnly, PIN LAN, validação e rate limit
│   └── shared/
│       └── protocol.ts      # Contratos de tipos compartilhados cliente/servidor
├── tests/                   # Suíte Vitest (protocolo, API e segurança)
├── scripts/
│   └── setup-tools.mjs      # Download automático de ADB e scrcpy-server v5.1
├── dist/                    # Artefatos compilados (dist/client e dist/server)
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
