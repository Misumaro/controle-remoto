import {
  ControlMessage,
  DeviceInfo,
  QrPairingSession,
  VIDEO_FRAME_FLAG,
  VideoMeta,
  WS_PACKET_TYPE,
} from '../../shared/protocol';
import { PcmAudioPlayer } from './audio';
import { H264WebCodecsPlayer } from './decoder';
import { ANDROID_KEYCODE, ANDROID_META, buildMetaState, mapSpecialKeyToAndroid } from './keycodes';
import { WebUsbScrcpyClient } from './webusb-scrcpy';

const $ = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;

const brandSlash = $<HTMLSpanElement>('brandSlash');
const brandContext = $<HTMLSpanElement>('brandContext');
const healthBadge = $<HTMLSpanElement>('healthBadge');
const healthWarnText = $<HTMLSpanElement>('healthWarnText');
const streamTelemetry = $<HTMLDivElement>('streamTelemetry');
const telemetryText = $<HTMLSpanElement>('telemetryText');
const btnShortcuts = $<HTMLButtonElement>('btnShortcuts');
const btnThemeToggle = $<HTMLButtonElement>('btnThemeToggle');
const iconMoon = $<SVGElement>('iconMoon');
const iconSun = $<SVGElement>('iconSun');
const btnToggleSidebar = $<HTMLButtonElement>('btnToggleSidebar');
const btnDisconnect = $<HTMLButtonElement>('btnDisconnect');
const workspace = $<HTMLElement>('workspace');
const connectView = $<HTMLDivElement>('connectView');
const btnShowQr = $<HTMLButtonElement>('btnShowQr');
const shortcutsDialog = $<HTMLDialogElement>('shortcutsDialog');
const btnCloseShortcuts = $<HTMLButtonElement>('btnCloseShortcuts');
const playerView = $<HTMLDivElement>('playerView');
const phoneFrame = $<HTMLDivElement>('phoneFrame');
const screenCanvas = $<HTMLCanvasElement>('screenCanvas');
const dropOverlay = $<HTMLDivElement>('dropOverlay');
const uploadToast = $<HTMLDivElement>('uploadToast');
const playerOverlay = $<HTMLDivElement>('playerOverlay');
const playerOverlayText = $<HTMLParagraphElement>('playerOverlayText');
const qrImage = $<HTMLImageElement>('qrImage');
const qrLoading = $<HTMLDivElement>('qrLoading');
const qrStatus = $<HTMLDivElement>('qrStatus');
const btnRefreshQr = $<HTMLButtonElement>('btnRefreshQr');
const deviceList = $<HTMLDivElement>('deviceList');
const deviceActionError = $<HTMLParagraphElement>('deviceActionError');
const btnRefreshDevices = $<HTMLButtonElement>('btnRefreshDevices');
const selectMaxSize = $<HTMLSelectElement>('selectMaxSize');
const selectMaxFps = $<HTMLSelectElement>('selectMaxFps');
const selectBitRate = $<HTMLSelectElement>('selectBitRate');
const chkEnableAudio = $<HTMLInputElement>('chkEnableAudio');
const chkAudioDup = $<HTMLInputElement>('chkAudioDup');
const chkTurnScreenOff = $<HTMLInputElement>('chkTurnScreenOff');
const clipboardInput = $<HTMLTextAreaElement>('clipboardInput');
const btnSendClipboard = $<HTMLButtonElement>('btnSendClipboard');
const btnPasteClipboard = $<HTMLButtonElement>('btnPasteClipboard');
const filePickerInput = $<HTMLInputElement>('filePickerInput');
const sidebarDropzone = $<HTMLDivElement>('sidebarDropzone');
const fileTransferStatus = $<HTMLParagraphElement>('fileTransferStatus');
const btnRefreshFiles = $<HTMLButtonElement>('btnRefreshFiles');
const phoneFilesList = $<HTMLDivElement>('phoneFilesList');
const btnToggleAudio = $<HTMLButtonElement>('btnToggleAudio');
const volumeSlider = $<HTMLInputElement>('volumeSlider');
const btnToggleScreen = $<HTMLButtonElement>('btnToggleScreen');
const inputPairHost = $<HTMLInputElement>('inputPairHost');
const inputPairCode = $<HTMLInputElement>('inputPairCode');
const btnManualPair = $<HTMLButtonElement>('btnManualPair');
const inputConnectHost = $<HTMLInputElement>('inputConnectHost');
const btnManualConnect = $<HTMLButtonElement>('btnManualConnect');
const manualStatus = $<HTMLDivElement>('manualStatus');
const btnConnectWebUsb = $<HTMLButtonElement>('btnConnectWebUsb');
const webUsbStatus = $<HTMLDivElement>('webUsbStatus');
const instantPairBanner = $<HTMLDivElement>('instantPairBanner');
const instantPairHost = $<HTMLParagraphElement>('instantPairHost');
const inputInstantCode = $<HTMLInputElement>('inputInstantCode');
const btnInstantPair = $<HTMLButtonElement>('btnInstantPair');
const instantPairError = $<HTMLParagraphElement>('instantPairError');
const pinDialog = $<HTMLDialogElement>('pinDialog');
const pinForm = $<HTMLFormElement>('pinForm');
const inputLanPin = $<HTMLInputElement>('inputLanPin');
const pinError = $<HTMLParagraphElement>('pinError');
const removeDialog = $<HTMLDialogElement>('removeDialog');
const removeDeviceSummary = $<HTMLParagraphElement>('removeDeviceSummary');
const chkRevokeKeys = $<HTMLInputElement>('chkRevokeKeys');
const removeError = $<HTMLParagraphElement>('removeError');
const btnCancelRemove = $<HTMLButtonElement>('btnCancelRemove');
const btnConfirmRemove = $<HTMLButtonElement>('btnConfirmRemove');

let pendingRemoveDevice: DeviceInfo | null = null;

interface DiscoveredDevice {
  name: string;
  hostPort: string;
  ip: string;
  port: number;
}

let csrfToken = '';
let activeQrId: string | null = null;
let detectedPairingHostPort: string | null = null;
let qrPollTimer: number | null = null;
let activeSerial: string | null = null;
let activeWs: WebSocket | null = null;
let activeMode: 'ws' | 'webusb' | null = null;
let webUsbClient: WebUsbScrcpyClient | null = null;
let localBackendAvailable = true;
let player: H264WebCodecsPlayer | null = null;
let audioPlayer: PcmAudioPlayer | null = null;
let audioMuted = false;
let videoWidth = 498;
let videoHeight = 1080;
let physicalScreenOff = false;
let pointerDown = false;
let activePointerId = 1;
let pinchActive = false;
let pinchCenter = { x: 0, y: 0 };
let lastDevicesSignature = '';
let uploadToastTimer: number | null = null;
let primaryConnectedSerial: string | null = null;
let selectedPhoneDir: 'Download' | 'Camera' = 'Download';

// --- Sidebar Collapse, QR Shortcut & Shortcuts Modal ---

btnToggleSidebar.addEventListener('click', () => {
  const collapsed = workspace.classList.toggle('sidebar-collapsed');
  btnToggleSidebar.setAttribute('aria-expanded', String(!collapsed));
});

btnShortcuts.addEventListener('click', () => {
  if (typeof shortcutsDialog.showModal === 'function') {
    shortcutsDialog.showModal();
  }
});

btnCloseShortcuts.addEventListener('click', () => {
  shortcutsDialog.close();
});

btnShowQr.addEventListener('click', () => {
  if (activeSerial) {
    stopStream(true);
  } else {
    void startQrSession();
  }
  const qrTabBtn = document.querySelector<HTMLButtonElement>('.seg-btn[data-tab="qr"]');
  qrTabBtn?.click();
});

// --- Theme (Editorial Light / Graphite Dark) ---

function syncThemeIcons(): void {
  const isDark = document.documentElement.dataset.theme === 'dark';
  iconSun.classList.toggle('hidden', !isDark);
  iconMoon.classList.toggle('hidden', isDark);
}

function initTheme(): void {
  const saved = window.localStorage.getItem('cr_theme');
  if (saved === 'light') {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = 'dark';
  }
  syncThemeIcons();
}

btnThemeToggle.addEventListener('click', () => {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  const isDark = root.dataset.theme === 'dark';
  if (isDark) {
    delete root.dataset.theme;
    window.localStorage.setItem('cr_theme', 'light');
  } else {
    root.dataset.theme = 'dark';
    window.localStorage.setItem('cr_theme', 'dark');
  }
  syncThemeIcons();
  void root.offsetHeight;
  requestAnimationFrame(() => root.classList.remove('theme-switching'));
});

// --- Authenticated Fetch with CSRF ---

async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && csrfToken) {
    headers.set('X-CSRF-Token', csrfToken);
  }
  return fetch(input, { ...init, headers, credentials: 'same-origin' });
}

async function ensureSession(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return false;
    const data = (await res.json()) as { authenticated: boolean; csrfToken?: string; requiresPin?: boolean };
    if (data.authenticated && data.csrfToken) {
      csrfToken = data.csrfToken;
      return true;
    }
    if (data.requiresPin && typeof pinDialog.showModal === 'function') {
      pinDialog.showModal();
      inputLanPin.focus();
    }
    return false;
  } catch {
    return false;
  }
}

pinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  pinError.classList.add('hidden');
  const pin = inputLanPin.value.trim();
  const res = await fetch('/api/auth/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ pin }),
  });
  const data = (await res.json()) as { authenticated?: boolean; csrfToken?: string; error?: string };
  if (!res.ok || !data.authenticated || !data.csrfToken) {
    pinError.textContent = data.error ?? 'PIN inválido.';
    pinError.classList.remove('hidden');
    return;
  }
  csrfToken = data.csrfToken;
  inputLanPin.value = '';
  pinDialog.close();
  void refreshDevices();
  void startQrSession();
});

// --- Health & Devices ---

async function checkHealth(): Promise<void> {
  try {
    const res = await fetch('/api/health');
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok || !ct.includes('application/json')) {
      throw new Error('Backend local ausente');
    }
    const data = await res.json();
    if (data.adbReady && data.serverReady) {
      localBackendAvailable = true;
      healthBadge.title = `ADB + scrcpy v${data.scrcpyVersion} prontos`;
      healthBadge.className = 'health-dot ok';
      healthWarnText.classList.add('hidden');
      healthWarnText.textContent = '';
    } else {
      localBackendAvailable = false;
      healthBadge.title = 'Execute npm run setup';
      healthBadge.className = 'health-dot warn';
      healthWarnText.textContent = 'ADB pendente';
      healthWarnText.classList.remove('hidden');
    }
  } catch {
    localBackendAvailable = false;
    const isRemoteHost = location.hostname !== 'localhost' && location.hostname !== '127.0.0.1';
    if (isRemoteHost && WebUsbScrcpyClient.isSupported()) {
      healthBadge.title = 'Modo WebUSB pronto (conecte seu Android via cabo USB-C direto no navegador)';
      healthBadge.className = 'health-dot ok';
      healthWarnText.classList.add('hidden');
      healthWarnText.textContent = '';
      switchConnectTab('webusb');
    } else {
      healthBadge.title = isRemoteHost
        ? 'Use Chrome ou Edge para conectar via WebUSB, ou rode localmente (npm start).'
        : 'Servidor local offline';
      healthBadge.className = 'health-dot warn';
      healthWarnText.textContent = isRemoteHost ? 'WebUSB (Chrome/Edge)' : 'Offline';
      healthWarnText.classList.remove('hidden');
    }
    if (isRemoteHost) {
      qrLoading.textContent = 'Disponível no modo local (npm start)';
      setQrStatus(
        'O pareamento Wi-Fi por QR Code exige o servidor local (npm start). Na nuvem, use a aba "USB direto" para conectar pelo cabo USB-C.',
        ''
      );
    }
  }
}

async function refreshDevices(force = false): Promise<void> {
  if (!csrfToken) return;
  if (!force && document.hidden) return;
  try {
    const res = await apiFetch('/api/devices');
    if (res.status === 401) {
      await ensureSession();
      return;
    }
    // Nunca limpa a lista de dispositivos em caso de 429 ou erro temporário
    if (!res.ok) return;

    const data = (await res.json()) as {
      devices?: DeviceInfo[];
      discovered?: DiscoveredDevice[];
      pairingServices?: DiscoveredDevice[];
    };
    const devices = data.devices ?? [];
    const discovered = data.discovered ?? [];
    const pairingServices = data.pairingServices ?? [];

    if (discovered.length > 0 && !inputConnectHost.value) {
      inputConnectHost.value = discovered[0].hostPort;
    }

    if (pairingServices.length > 0) {
      const p = pairingServices[0];
      detectedPairingHostPort = p.hostPort;
      instantPairHost.textContent = `Endereço detectado: ${p.hostPort}`;
      instantPairBanner.classList.remove('hidden');
      if (!inputPairHost.value) inputPairHost.value = p.hostPort;
    } else {
      detectedPairingHostPort = null;
      instantPairBanner.classList.add('hidden');
    }

    const signature = JSON.stringify({ devices, discovered, activeSerial });
    if (force || signature !== lastDevicesSignature) {
      lastDevicesSignature = signature;
      renderDevices(devices, discovered);
    }
  } catch {
    // Mantém estado atual em falha momentânea de rede
  }
}

function showDeviceError(msg: string): void {
  if (!msg) {
    deviceActionError.classList.add('hidden');
    deviceActionError.textContent = '';
    return;
  }
  deviceActionError.textContent = msg;
  deviceActionError.classList.remove('hidden');
}

function renderDevices(devices: DeviceInfo[], discovered: DiscoveredDevice[] = []): void {
  primaryConnectedSerial = devices.find((d) => d.state === 'device')?.serial ?? null;

  if (devices.length === 0 && discovered.length === 0) {
    deviceList.innerHTML = '<p class="empty-copy">Nenhum aparelho conectado.</p>';
    return;
  }

  deviceList.innerHTML = '';

  for (const dev of devices) {
    const block = document.createElement('div');
    block.className = 'device-block';

    const metaParts = [
      dev.transport === 'wifi' ? 'Wi-Fi' : 'USB',
      dev.androidVersion ? `Android ${dev.androidVersion}` : null,
      dev.state !== 'device' ? dev.state : null,
    ].filter(Boolean);

    const batteryHtml =
      dev.battery != null
        ? `<span class="battery-pill">· ${dev.battery}% <svg class="battery-icon" width="16" height="10" viewBox="0 0 20 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1" y="1.5" width="15" height="9" rx="2"></rect><rect x="3" y="3.5" width="${Math.max(1, Math.round((dev.battery / 100) * 11))}" height="5" rx="0.8" fill="currentColor" stroke="none"></rect><line x1="18.5" y1="4" x2="18.5" y2="8"></line></svg></span>`
        : '';

    block.innerHTML = `
      <div class="device-title">${escapeHtml(dev.model.replace(/\s+/g, '-'))}</div>
      <div class="device-sub"><span>${escapeHtml(metaParts.join(' · '))}</span>${batteryHtml}</div>
      <div class="btn-pair"></div>
    `;

    const actions = block.querySelector('.btn-pair')!;
    const btnControl = document.createElement('button');
    btnControl.type = 'button';
    btnControl.className = 'btn btn-primary btn-md';
    btnControl.textContent = activeSerial === dev.serial ? 'Conectado' : 'Controlar';
    btnControl.disabled = dev.state !== 'device';
    btnControl.onclick = () => {
      showDeviceError('');
      startStream(dev.serial);
    };
    actions.appendChild(btnControl);

    const btnRemove = document.createElement('button');
    btnRemove.type = 'button';
    btnRemove.className = 'btn btn-outline btn-md';
    btnRemove.textContent = 'Remover';
    btnRemove.onclick = () => openRemoveDialog(dev);
    actions.appendChild(btnRemove);

    if (dev.transport === 'usb' && dev.state === 'device') {
      const btnWifi = document.createElement('button');
      btnWifi.type = 'button';
      btnWifi.className = 'link-action';
      btnWifi.textContent = 'Ativar modo Wi-Fi →';
      btnWifi.onclick = async () => {
        showDeviceError('');
        btnWifi.disabled = true;
        btnWifi.textContent = 'Ativando Wi-Fi...';
        try {
          const r = await apiFetch('/api/tcpip', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serial: dev.serial }),
          });
          const d = await r.json();
          if (!r.ok) throw new Error(d.error);
          await refreshDevices(true);
          startStream(d.address);
        } catch (err) {
          showDeviceError(err instanceof Error ? err.message : 'Erro ao ativar Wi-Fi.');
          btnWifi.disabled = false;
          btnWifi.textContent = 'Ativar modo Wi-Fi →';
        }
      };
      block.appendChild(btnWifi);
    }

    deviceList.appendChild(block);
  }

  for (const disc of discovered) {
    if (devices.some((d) => d.state === 'device' && d.transport === 'wifi')) continue;

    const block = document.createElement('div');
    block.className = 'device-block';
    block.innerHTML = `
      <div class="device-title">Android na rede</div>
      <div class="device-sub"><span>${escapeHtml(disc.hostPort)}</span></div>
      <div class="btn-pair"></div>
    `;
    const actions = block.querySelector('.btn-pair')!;
    const btnTryConnect = document.createElement('button');
    btnTryConnect.type = 'button';
    btnTryConnect.className = 'btn btn-outline btn-md';
    btnTryConnect.textContent = 'Conectar';
    btnTryConnect.onclick = async () => {
      showDeviceError('');
      btnTryConnect.disabled = true;
      btnTryConnect.textContent = 'Conectando...';
      try {
        const r = await apiFetch('/api/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostPort: disc.hostPort }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        await refreshDevices(true);
        startStream(disc.hostPort);
      } catch {
        showDeviceError('Aparelho ainda não pareado. Use o QR Code ou código de 6 dígitos.');
        btnTryConnect.disabled = false;
        btnTryConnect.textContent = 'Conectar';
      }
    };
    actions.appendChild(btnTryConnect);
    deviceList.appendChild(block);
  }
}

// --- Remove / Disconnect Device AlertDialog ---

function openRemoveDialog(dev: DeviceInfo): void {
  pendingRemoveDevice = dev;
  removeDeviceSummary.textContent = `${dev.model} (${dev.serial})`;
  chkRevokeKeys.checked = false;
  removeError.classList.add('hidden');
  removeError.textContent = '';
  if (typeof removeDialog.showModal === 'function') {
    removeDialog.showModal();
  }
}

btnCancelRemove.addEventListener('click', () => {
  pendingRemoveDevice = null;
  removeDialog.close();
});

btnConfirmRemove.addEventListener('click', async () => {
  if (!pendingRemoveDevice) return;
  const target = pendingRemoveDevice;
  const revokeKeys = chkRevokeKeys.checked;

  btnConfirmRemove.disabled = true;
  btnConfirmRemove.textContent = 'Removendo...';
  removeError.classList.add('hidden');

  try {
    if (activeSerial === target.serial) {
      stopStream(true);
    }
    const res = await apiFetch('/api/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serial: target.serial, revokeKeys }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'Falha ao remover dispositivo.');
    pendingRemoveDevice = null;
    removeDialog.close();
    await refreshDevices();
  } catch (err) {
    removeError.textContent = err instanceof Error ? err.message : 'Erro ao remover dispositivo.';
    removeError.classList.remove('hidden');
  } finally {
    btnConfirmRemove.disabled = false;
    btnConfirmRemove.textContent = 'Remover agora';
  }
});

// --- Instant 6-Digit Pairing ---

btnInstantPair.onclick = async () => {
  instantPairError.classList.add('hidden');
  const code = inputInstantCode.value.trim();
  if (!detectedPairingHostPort || !/^\d{6}$/.test(code)) {
    instantPairError.textContent = 'Informe os 6 dígitos numéricos exibidos na tela do celular.';
    instantPairError.classList.remove('hidden');
    inputInstantCode.focus();
    return;
  }
  btnInstantPair.disabled = true;
  btnInstantPair.textContent = 'Pareando...';
  try {
    const res = await apiFetch('/api/pair-and-connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostPort: detectedPairingHostPort, code }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'Falha ao parear');
    inputInstantCode.value = '';
    instantPairBanner.classList.add('hidden');
    await refreshDevices();
    if (data.serial) {
      startStream(data.serial);
    }
  } catch (err) {
    instantPairError.textContent = err instanceof Error ? err.message : 'Erro no pareamento.';
    instantPairError.classList.remove('hidden');
  } finally {
    btnInstantPair.disabled = false;
    btnInstantPair.textContent = 'Parear e abrir';
  }
};

// --- QR Code Pairing ---

async function startQrSession(): Promise<void> {
  if (!csrfToken) return;
  stopQrPolling();
  if (activeQrId) {
    void apiFetch(`/api/qr/${activeQrId}`, { method: 'DELETE' });
    activeQrId = null;
  }

  qrLoading.classList.remove('hidden');
  setQrStatus('Gerando sessão de QR Code...', '');

  try {
    const res = await apiFetch('/api/qr/start', { method: 'POST' });
    const data = (await res.json()) as { session: QrPairingSession; error?: string };
    if (!res.ok) throw new Error(data.error ?? 'Falha ao iniciar QR');

    activeQrId = data.session.id;
    qrImage.src = data.session.qrDataUrl;
    qrLoading.classList.add('hidden');
    setQrStatus(data.session.message, '');

    qrPollTimer = window.setInterval(pollQrSession, 1000);
  } catch (err) {
    qrLoading.classList.add('hidden');
    setQrStatus(err instanceof Error ? err.message : 'Erro ao gerar QR Code.', 'error');
  }
}

async function pollQrSession(): Promise<void> {
  if (!activeQrId || document.hidden) return;
  try {
    const res = await apiFetch(`/api/qr/${activeQrId}`);
    if (!res.ok) return;
    const { session } = (await res.json()) as { session: QrPairingSession };

    if (session.status === 'connected' && session.serial) {
      setQrStatus(session.message, 'success');
      stopQrPolling();
      await refreshDevices();
      startStream(session.serial);
    } else if (session.status === 'error') {
      setQrStatus(session.message, 'error');
      stopQrPolling();
    } else {
      setQrStatus(session.message, '');
    }
  } catch {
    // Ignora falha pontual
  }
}

function stopQrPolling(): void {
  if (qrPollTimer !== null) {
    clearInterval(qrPollTimer);
    qrPollTimer = null;
  }
}

function setQrStatus(msg: string, variant: '' | 'error' | 'success'): void {
  qrStatus.textContent = msg;
  qrStatus.className = `status-line ${variant}`.trim();
}

// --- Manual Pair & Connect ---

btnManualPair.onclick = async () => {
  const hostPort = inputPairHost.value.trim();
  const code = inputPairCode.value.trim();
  if (!hostPort || !/^\d{6}$/.test(code)) {
    showManualStatus('Preencha IP:Porta e o código numérico de 6 dígitos.', 'error');
    return;
  }
  showManualStatus('Pareando e conectando ao aparelho...', '');
  try {
    const res = await apiFetch('/api/pair-and-connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostPort, code }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    await refreshDevices();
    if (data.serial) {
      showManualStatus('Pareado e conectado! Abrindo tela...', 'success');
      startStream(data.serial);
    } else {
      showManualStatus('Pareado com sucesso! Clique em Conectar na lista ao lado.', 'success');
    }
  } catch (err) {
    showManualStatus(err instanceof Error ? err.message : 'Falha no pareamento.', 'error');
  }
};

btnManualConnect.onclick = async () => {
  const hostPort = inputConnectHost.value.trim();
  if (!hostPort) {
    showManualStatus('Informe o IP:Porta de conexão.', 'error');
    return;
  }
  showManualStatus('Conectando...', '');
  try {
    const res = await apiFetch('/api/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostPort }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    showManualStatus('Conectado! Abrindo tela do aparelho...', 'success');
    await refreshDevices();
    startStream(hostPort);
  } catch (err) {
    showManualStatus(err instanceof Error ? err.message : 'Erro ao conectar.', 'error');
  }
};

function showManualStatus(msg: string, variant: '' | 'error' | 'success'): void {
  manualStatus.textContent = msg;
  manualStatus.className = `status-line ${variant}`.trim();
  manualStatus.classList.remove('hidden');
}

function setWebUsbStatus(msg: string, variant: '' | 'error' | 'success'): void {
  webUsbStatus.textContent = msg;
  webUsbStatus.className = `status-line ${variant}`.trim();
}

btnConnectWebUsb.addEventListener('click', async () => {
  if (!WebUsbScrcpyClient.isSupported()) {
    setWebUsbStatus('WebUSB não é suportado neste navegador. Abra no Chrome ou Edge.', 'error');
    return;
  }
  btnConnectWebUsb.disabled = true;
  btnConnectWebUsb.textContent = 'Conectando...';
  try {
    if (!webUsbClient) {
      webUsbClient = new WebUsbScrcpyClient();
    } else {
      await webUsbClient.disconnect();
    }
    const dev = await webUsbClient.connectDevice((status) => setWebUsbStatus(status, ''));
    setWebUsbStatus(`Conectado: ${dev.model}. Iniciando tela...`, 'success');
    renderWebUsbDevice(dev);
    await startWebUsbStream();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Não foi possível conectar via WebUSB.';
    setWebUsbStatus(msg, 'error');
  } finally {
    btnConnectWebUsb.disabled = false;
    btnConnectWebUsb.textContent = 'Conectar por USB-C';
  }
});

function renderWebUsbDevice(dev: { serial: string; model: string; androidVersion?: string }): void {
  deviceList.innerHTML = '';
  const block = document.createElement('div');
  block.className = 'device-block';
  const meta = ['WebUSB', dev.androidVersion ? `Android ${dev.androidVersion}` : null].filter(Boolean).join(' · ');
  block.innerHTML = `
    <div class="device-title">${escapeHtml(dev.model)}</div>
    <div class="device-sub"><span>${escapeHtml(meta)}</span></div>
    <div class="btn-pair"></div>
  `;
  const actions = block.querySelector('.btn-pair')!;
  const btnCtrl = document.createElement('button');
  btnCtrl.type = 'button';
  btnCtrl.className = 'btn btn-primary btn-md';
  btnCtrl.textContent = activeMode === 'webusb' ? 'Conectado' : 'Controlar';
  btnCtrl.onclick = () => void startWebUsbStream();
  actions.appendChild(btnCtrl);

  const btnDisc = document.createElement('button');
  btnDisc.type = 'button';
  btnDisc.className = 'btn btn-outline btn-md';
  btnDisc.textContent = 'Desconectar';
  btnDisc.onclick = async () => {
    stopStream(true);
    await webUsbClient?.disconnect();
    webUsbClient = null;
    deviceList.innerHTML = '<p class="empty-copy">Nenhum aparelho conectado.</p>';
  };
  actions.appendChild(btnDisc);
  deviceList.appendChild(block);
}

async function startWebUsbStream(): Promise<void> {
  if (!webUsbClient || !webUsbClient.getDevice()) return;
  stopStream(false);
  stopQrPolling();

  const dev = webUsbClient.getDevice()!;
  activeSerial = dev.serial;
  activeMode = 'webusb';
  physicalScreenOff = chkTurnScreenOff.checked;
  audioMuted = false;
  updateScreenToggleBtn();
  updateAudioToggleBtn();

  if (chkEnableAudio.checked) {
    audioPlayer = new PcmAudioPlayer(() => updateAudioToggleBtn());
    audioPlayer.setVolume(Number(volumeSlider.value) / 100);
    audioPlayer.start();
  }

  connectView.classList.add('hidden');
  playerView.classList.remove('hidden');
  btnDisconnect.classList.remove('hidden');
  streamTelemetry.classList.remove('hidden');
  telemetryText.textContent = 'Conectando via WebUSB...';
  showOverlay(`Conectando em ${dev.model} via WebUSB...`);

  player = new H264WebCodecsPlayer(
    screenCanvas,
    (w, h) => {
      videoWidth = w;
      videoHeight = h;
    },
    (fps) => {
      const audioTag = chkEnableAudio.checked && !audioMuted ? ' · 48 kHz' : '';
      telemetryText.textContent = `${fps} fps · ${videoHeight}p${audioTag} · USB`;
    },
    (errMsg) => console.warn('[decoder]', errMsg)
  );

  try {
    await webUsbClient.startStream(
      {
        maxSize: Number(selectMaxSize.value),
        maxFps: Number(selectMaxFps.value),
        bitRate: Number(selectBitRate.value),
        stayAwake: true,
        turnScreenOff: chkTurnScreenOff.checked,
        audio: chkEnableAudio.checked,
        audioDup: chkAudioDup.checked,
      },
      {
        onStatus: (msg) => showOverlay(msg),
        onVideoMeta: (meta) => {
          videoWidth = meta.width;
          videoHeight = meta.height;
          player?.setDimensions(meta.width, meta.height);
          hideOverlay();
          screenCanvas.focus();
          brandSlash.classList.remove('hidden');
          brandContext.classList.remove('hidden');
          brandContext.textContent = meta.deviceName;
          telemetryText.textContent = `${meta.width}×${meta.height} · USB`;
        },
        onVideoFrame: (data, pts, isConfig, isKeyFrame) => {
          player?.feedPacket(data, pts, isConfig, isKeyFrame);
        },
        onAudioPcm: (pcm) => audioPlayer?.feedPcmS16Le(pcm),
        onClipboard: (text) => {
          clipboardInput.value = text;
          navigator.clipboard?.writeText(text).catch(() => {});
        },
        onClosed: () => showOverlay('Conexão WebUSB encerrada.'),
      }
    );
  } catch (err) {
    showOverlay(err instanceof Error ? err.message : 'Erro ao iniciar espelhamento WebUSB.');
  }
}

// --- Streaming & WebCodecs ---

function startStream(serial: string): void {
  stopStream(false);
  stopQrPolling();

  activeSerial = serial;
  activeMode = 'ws';
  physicalScreenOff = chkTurnScreenOff.checked;
  audioMuted = false;
  updateScreenToggleBtn();
  updateAudioToggleBtn();

  if (chkEnableAudio.checked) {
    audioPlayer = new PcmAudioPlayer(() => updateAudioToggleBtn());
    audioPlayer.setVolume(Number(volumeSlider.value) / 100);
    audioPlayer.start();
  }

  connectView.classList.add('hidden');
  playerView.classList.remove('hidden');
  btnDisconnect.classList.remove('hidden');
  streamTelemetry.classList.remove('hidden');
  telemetryText.textContent = 'Conectando...';
  showOverlay(`Conectando em ${serial}...`);

  player = new H264WebCodecsPlayer(
    screenCanvas,
    (w, h) => {
      videoWidth = w;
      videoHeight = h;
    },
    (fps) => {
      const audioTag = chkEnableAudio.checked && !audioMuted ? ' · 48 kHz' : '';
      telemetryText.textContent = `${fps} fps · ${videoHeight}p${audioTag}`;
    },
    (errMsg) => {
      console.warn('[decoder]', errMsg);
    }
  );

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({
    serial,
    maxSize: selectMaxSize.value,
    maxFps: selectMaxFps.value,
    bitRate: selectBitRate.value,
    stayAwake: 'true',
    turnScreenOff: String(chkTurnScreenOff.checked),
    audio: String(chkEnableAudio.checked),
    audioDup: String(chkAudioDup.checked),
  });

  const ws = new WebSocket(`${proto}//${location.host}/ws/stream?${params.toString()}`);
  ws.binaryType = 'arraybuffer';
  activeWs = ws;

  ws.onmessage = (ev) => {
    if (!(ev.data instanceof ArrayBuffer)) return;
    const view = new DataView(ev.data);
    const bytes = new Uint8Array(ev.data);
    const packetType = view.getUint8(0);

    if (packetType === WS_PACKET_TYPE.VIDEO_META) {
      const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(1))) as VideoMeta;
      videoWidth = meta.width;
      videoHeight = meta.height;
      player?.setDimensions(meta.width, meta.height);
      hideOverlay();
      screenCanvas.focus();
      brandSlash.classList.remove('hidden');
      brandContext.classList.remove('hidden');
      brandContext.textContent = meta.deviceName;
      telemetryText.textContent = `${meta.width}×${meta.height}`;
    } else if (packetType === WS_PACKET_TYPE.VIDEO_FRAME) {
      const flags = view.getUint8(1);
      const pts = Number(view.getBigUint64(2, false));
      const isConfig = (flags & VIDEO_FRAME_FLAG.CONFIG) !== 0;
      const isKeyFrame = (flags & VIDEO_FRAME_FLAG.KEY_FRAME) !== 0;
      player?.feedPacket(bytes.subarray(10), pts, isConfig, isKeyFrame);
    } else if (packetType === WS_PACKET_TYPE.AUDIO_FRAME) {
      audioPlayer?.feedPcmS16Le(bytes.subarray(1));
    } else if (packetType === WS_PACKET_TYPE.CLIPBOARD) {
      const text = new TextDecoder().decode(bytes.subarray(1));
      clipboardInput.value = text;
      navigator.clipboard?.writeText(text).catch(() => {});
    } else if (packetType === WS_PACKET_TYPE.STATUS) {
      const status = JSON.parse(new TextDecoder().decode(bytes.subarray(1))) as {
        message: string;
        isError?: boolean;
      };
      showOverlay(status.message);
    }
  };

  ws.onclose = () => {
    if (activeWs === ws) {
      activeWs = null;
      showOverlay('Conexão encerrada.');
    }
  };
}

function stopStream(showConnect = true): void {
  if (activeWs) {
    activeWs.close();
    activeWs = null;
  }
  if (activeMode === 'webusb') {
    webUsbClient?.stopStream();
  }
  activeMode = null;
  if (player) {
    player.dispose();
    player = null;
  }
  if (audioPlayer) {
    audioPlayer.dispose();
    audioPlayer = null;
  }
  activeSerial = null;
  pointerDown = false;

  if (showConnect) {
    brandSlash.classList.add('hidden');
    brandContext.classList.add('hidden');
    brandContext.textContent = '';
    playerView.classList.add('hidden');
    btnDisconnect.classList.add('hidden');
    streamTelemetry.classList.add('hidden');
    connectView.classList.remove('hidden');
    if (localBackendAvailable) {
      void refreshDevices();
      void startQrSession();
    } else if (webUsbClient?.getDevice()) {
      renderWebUsbDevice(webUsbClient.getDevice()!);
    }
  }
}

function sendControl(msg: ControlMessage): void {
  if (activeMode === 'webusb') {
    webUsbClient?.sendControl(msg);
    return;
  }
  if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
  activeWs.send(JSON.stringify(msg));
}

function showOverlay(text: string): void {
  playerOverlayText.textContent = text;
  playerOverlay.classList.remove('hidden');
}

function hideOverlay(): void {
  playerOverlay.classList.add('hidden');
}

// --- Pointer & Wheel Events ---

function mapPointerToDevice(e: PointerEvent | WheelEvent): { x: number; y: number } {
  const rect = screenCanvas.getBoundingClientRect();
  const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  return {
    x: Math.round(normX * videoWidth),
    y: Math.round(normY * videoHeight),
  };
}

screenCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

screenCanvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  screenCanvas.focus();
  audioPlayer?.start();

  if (e.button === 2) {
    sendControl({ type: 'backOrScreenOn', action: 'down' });
    sendControl({ type: 'backOrScreenOn', action: 'up' });
    return;
  }
  if (e.button === 1) {
    sendKeyTap(ANDROID_KEYCODE.HOME);
    return;
  }

  screenCanvas.setPointerCapture(e.pointerId);
  pointerDown = true;
  activePointerId = e.pointerId;
  const pos = mapPointerToDevice(e);

  // Ctrl + arrastar = gesto de pinça (zoom com 2 dedos)
  if (e.ctrlKey) {
    pinchActive = true;
    pinchCenter = { x: Math.round(videoWidth / 2), y: Math.round(videoHeight / 2) };
    const p2 = mirrorPoint(pos, pinchCenter);
    sendTouch('down', 1, pos.x, pos.y, 1, 1);
    sendTouch('down', 2, p2.x, p2.y, 1, 1);
    return;
  }

  pinchActive = false;
  sendTouch('down', activePointerId, pos.x, pos.y, 1, 1);
});

screenCanvas.addEventListener('pointermove', (e) => {
  if (!pointerDown || e.pointerId !== activePointerId) return;
  const pos = mapPointerToDevice(e);
  if (pinchActive) {
    const p2 = mirrorPoint(pos, pinchCenter);
    sendTouch('move', 1, pos.x, pos.y, 0, 1);
    sendTouch('move', 2, p2.x, p2.y, 0, 1);
    return;
  }
  sendTouch('move', activePointerId, pos.x, pos.y, 0, 1);
});

const handlePointerUp = (e: PointerEvent) => {
  if (!pointerDown || e.pointerId !== activePointerId) return;
  pointerDown = false;
  const pos = mapPointerToDevice(e);
  if (pinchActive) {
    pinchActive = false;
    const p2 = mirrorPoint(pos, pinchCenter);
    sendTouch('up', 1, pos.x, pos.y, 1, 0);
    sendTouch('up', 2, p2.x, p2.y, 1, 0);
    return;
  }
  sendTouch('up', activePointerId, pos.x, pos.y, 1, 0);
};

function sendTouch(
  action: 'down' | 'up' | 'move',
  pointerId: number,
  x: number,
  y: number,
  actionButton: number,
  buttons: number
): void {
  sendControl({
    type: 'touch',
    action,
    pointerId,
    x: Math.max(0, Math.min(videoWidth, Math.round(x))),
    y: Math.max(0, Math.min(videoHeight, Math.round(y))),
    width: videoWidth,
    height: videoHeight,
    actionButton,
    buttons,
  });
}

function mirrorPoint(p: { x: number; y: number }, center: { x: number; y: number }): { x: number; y: number } {
  return {
    x: center.x * 2 - p.x,
    y: center.y * 2 - p.y,
  };
}

// --- Drag & Drop File Upload to Device Downloads ---

function showUploadToast(msg: string, durationMs = 3500): void {
  uploadToast.textContent = msg;
  uploadToast.classList.remove('hidden');
  if (uploadToastTimer !== null) clearTimeout(uploadToastTimer);
  uploadToastTimer = window.setTimeout(() => {
    uploadToast.classList.add('hidden');
    uploadToastTimer = null;
  }, durationMs);
}

phoneFrame.addEventListener('dragover', (e) => {
  if (!activeSerial) return;
  e.preventDefault();
  dropOverlay.classList.remove('hidden');
});

phoneFrame.addEventListener('dragleave', (e) => {
  if (!phoneFrame.contains(e.relatedTarget as Node | null)) {
    dropOverlay.classList.add('hidden');
  }
});

async function uploadFilesToDevice(files: File[]): Promise<void> {
  if (activeMode === 'webusb' && webUsbClient) {
    for (const file of files) {
      if (file.size > 50 * 1024 * 1024) {
        setFileStatus(`Arquivo muito grande (máx. 50 MB): ${file.name}`, true);
        continue;
      }
      showUploadToast(`Enviando ${file.name} via WebUSB...`, 10_000);
      setFileStatus(`Enviando ${file.name}...`, false);
      try {
        await webUsbClient.pushFileToDownloads(file);
        const okMsg = `Enviado para Download: ${file.name}`;
        showUploadToast(okMsg);
        setFileStatus(okMsg, false);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Erro ao enviar via WebUSB.';
        showUploadToast(errMsg);
        setFileStatus(errMsg, true);
      }
    }
    return;
  }

  const targetSerial = activeSerial ?? primaryConnectedSerial;
  if (!targetSerial) {
    setFileStatus('Conecte um aparelho primeiro para enviar arquivos.', true);
    return;
  }
  if (files.length === 0) return;

  for (const file of files) {
    if (file.size > 50 * 1024 * 1024) {
      const msg = `Arquivo muito grande (máx. 50 MB): ${file.name}`;
      showUploadToast(msg);
      setFileStatus(msg, true);
      continue;
    }
    const sendingMsg = `Enviando ${file.name}...`;
    if (activeSerial) showUploadToast(sendingMsg, 10_000);
    setFileStatus(sendingMsg, false);
    try {
      const buf = await file.arrayBuffer();
      const res = await apiFetch(`/api/upload/${encodeURIComponent(targetSerial)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: buf,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Falha no envio.');
      const okMsg = `Enviado para Download: ${file.name}`;
      if (activeSerial) showUploadToast(okMsg);
      setFileStatus(okMsg, false);
      if (selectedPhoneDir === 'Download') void refreshPhoneFiles();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Erro ao enviar arquivo.';
      if (activeSerial) showUploadToast(errMsg);
      setFileStatus(errMsg, true);
    }
  }
}

function setFileStatus(msg: string, isError: boolean): void {
  fileTransferStatus.textContent = msg;
  fileTransferStatus.className = isError ? 'file-status error' : 'file-status';
  fileTransferStatus.classList.remove('hidden');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function refreshPhoneFiles(): Promise<void> {
  const targetSerial = activeSerial ?? primaryConnectedSerial;
  if (!targetSerial || !csrfToken) {
    phoneFilesList.innerHTML = '<p class="empty-copy">Conecte um aparelho para listar arquivos.</p>';
    return;
  }
  phoneFilesList.innerHTML = '<p class="empty-copy">Carregando...</p>';
  try {
    const res = await apiFetch(`/api/files/${encodeURIComponent(targetSerial)}?dir=${selectedPhoneDir}`);
    if (!res.ok) throw new Error('Falha ao listar arquivos');
    const { files } = (await res.json()) as { files: Array<{ name: string; size: number; dir: string }> };
    if (!files || files.length === 0) {
      phoneFilesList.innerHTML = `<p class="empty-copy">Nenhum arquivo em ${selectedPhoneDir}.</p>`;
      return;
    }
    phoneFilesList.innerHTML = '';
    for (const f of files) {
      const link = document.createElement('a');
      link.className = 'phone-file-row';
      link.href = `/api/download/${encodeURIComponent(targetSerial)}?dir=${encodeURIComponent(f.dir)}&name=${encodeURIComponent(f.name)}`;
      link.download = f.name;
      link.title = `Baixar ${f.name}`;
      link.innerHTML = `<span class="phone-file-name">${escapeHtml(f.name)}</span><span class="phone-file-size">${formatBytes(f.size)}</span>`;
      phoneFilesList.appendChild(link);
    }
  } catch {
    phoneFilesList.innerHTML = '<p class="empty-copy">Não foi possível listar esta pasta.</p>';
  }
}

phoneFrame.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropOverlay.classList.add('hidden');
  const files = Array.from(e.dataTransfer?.files ?? []);
  await uploadFilesToDevice(files);
});

sidebarDropzone.addEventListener('click', () => filePickerInput.click());
sidebarDropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    filePickerInput.click();
  }
});
sidebarDropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  sidebarDropzone.classList.add('drag-active');
});
sidebarDropzone.addEventListener('dragleave', () => {
  sidebarDropzone.classList.remove('drag-active');
});
sidebarDropzone.addEventListener('drop', async (e) => {
  e.preventDefault();
  sidebarDropzone.classList.remove('drag-active');
  const files = Array.from(e.dataTransfer?.files ?? []);
  await uploadFilesToDevice(files);
});
filePickerInput.addEventListener('change', async () => {
  const files = Array.from(filePickerInput.files ?? []);
  filePickerInput.value = '';
  await uploadFilesToDevice(files);
});

document.querySelectorAll<HTMLButtonElement>('.mini-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll<HTMLButtonElement>('.mini-tab').forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    document.querySelectorAll('.transfer-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    const isFiles = btn.dataset.transfer === 'files';
    $(isFiles ? 'transferPanelFiles' : 'transferPanelText').classList.add('active');
    if (isFiles) void refreshPhoneFiles();
  });
});

document.querySelectorAll<HTMLButtonElement>('.dir-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.dir-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    selectedPhoneDir = btn.dataset.dir === 'Camera' ? 'Camera' : 'Download';
    void refreshPhoneFiles();
  });
});

btnRefreshFiles.addEventListener('click', () => void refreshPhoneFiles());

screenCanvas.addEventListener('pointerup', handlePointerUp);
screenCanvas.addEventListener('pointercancel', handlePointerUp);

screenCanvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const pos = mapPointerToDevice(e);
    const vScroll = e.deltaY === 0 ? 0 : e.deltaY > 0 ? -0.35 : 0.35;
    const hScroll = e.deltaX === 0 ? 0 : e.deltaX > 0 ? -0.35 : 0.35;
    sendControl({
      type: 'scroll',
      x: pos.x,
      y: pos.y,
      width: videoWidth,
      height: videoHeight,
      hScroll,
      vScroll,
      buttons: 0,
    });
  },
  { passive: false }
);

// --- Physical Keyboard & Clipboard ---

screenCanvas.addEventListener('keydown', async (e) => {
  const isConnected = activeMode === 'webusb' || (activeWs && activeWs.readyState === WebSocket.OPEN);
  if (!isConnected) return;

  if (e.ctrlKey || e.metaKey) {
    const lower = e.key.toLowerCase();
    if (lower === 'v') {
      e.preventDefault();
      try {
        const text = await navigator.clipboard.readText();
        if (text) sendControl({ type: 'setClipboard', text, paste: true });
      } catch {
        sendKeyTap(ANDROID_KEYCODE.V, ANDROID_META.CTRL_ON);
      }
      return;
    }
    if (lower === 'c') {
      e.preventDefault();
      sendControl({ type: 'getClipboard', copyKey: 1 });
      return;
    }
    if (lower === 'x') {
      e.preventDefault();
      sendControl({ type: 'getClipboard', copyKey: 2 });
      return;
    }
    if (lower === 'a') {
      e.preventDefault();
      sendKeyTap(ANDROID_KEYCODE.A, ANDROID_META.CTRL_ON);
      return;
    }
    if (lower === 'z') {
      e.preventDefault();
      sendKeyTap(ANDROID_KEYCODE.Z, ANDROID_META.CTRL_ON);
      return;
    }
  }

  const special = mapSpecialKeyToAndroid(e.key);
  if (special !== null) {
    e.preventDefault();
    sendControl({ type: 'keycode', action: 'down', keycode: special, repeat: e.repeat ? 1 : 0, metaState: buildMetaState(e) });
    return;
  }

  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    sendControl({ type: 'text', text: e.key });
  }
});

screenCanvas.addEventListener('keyup', (e) => {
  const special = mapSpecialKeyToAndroid(e.key);
  if (special !== null) {
    e.preventDefault();
    sendControl({ type: 'keycode', action: 'up', keycode: special, repeat: 0, metaState: buildMetaState(e) });
  }
});

function sendKeyTap(keycode: number, metaState = 0): void {
  sendControl({ type: 'keycode', action: 'down', keycode, metaState });
  sendControl({ type: 'keycode', action: 'up', keycode, metaState });
}

// --- Dock, Presets & Accessible Tabs ---

document.querySelectorAll<HTMLButtonElement>('.rail-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const action = btn.dataset.action;
    switch (action) {
      case 'back':
        sendControl({ type: 'backOrScreenOn', action: 'down' });
        sendControl({ type: 'backOrScreenOn', action: 'up' });
        break;
      case 'home':
        sendKeyTap(ANDROID_KEYCODE.HOME);
        break;
      case 'recents':
        sendKeyTap(ANDROID_KEYCODE.APP_SWITCH);
        break;
      case 'notifications':
        sendControl({ type: 'expandNotifications' });
        break;
      case 'settings':
        sendControl({ type: 'expandSettings' });
        break;
      case 'rotate':
        sendControl({ type: 'rotateDevice' });
        break;
      case 'toggleAudio':
        if (audioPlayer?.getState() === 'suspended') {
          audioPlayer.start();
          audioMuted = false;
          audioPlayer.setMuted(false);
        } else {
          audioMuted = !audioMuted;
          audioPlayer?.start();
          audioPlayer?.setMuted(audioMuted);
        }
        updateAudioToggleBtn();
        break;
      case 'volUp':
        sendKeyTap(ANDROID_KEYCODE.VOLUME_UP);
        break;
      case 'volDown':
        sendKeyTap(ANDROID_KEYCODE.VOLUME_DOWN);
        break;
      case 'power':
        sendKeyTap(ANDROID_KEYCODE.POWER);
        break;
      case 'toggleScreen':
        physicalScreenOff = !physicalScreenOff;
        sendControl({ type: 'setDisplayPower', on: !physicalScreenOff });
        updateScreenToggleBtn();
        break;
      case 'screenshot':
        if (activeMode === 'webusb') {
          screenCanvas.toBlob((blob) => {
            if (!blob) return;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `captura-${Date.now()}.png`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }, 'image/png');
        } else if (activeSerial) {
          window.open(`/api/screenshot/${encodeURIComponent(activeSerial)}`, '_blank', 'noopener,noreferrer');
        }
        break;
      case 'fullscreen':
        if (!document.fullscreenElement) {
          void phoneFrame.requestFullscreen();
        } else {
          void document.exitFullscreen();
        }
        break;
    }
    screenCanvas.focus();
  });
});

function updateAudioToggleBtn(): void {
  const suspended = audioPlayer?.getState() === 'suspended';
  btnToggleAudio.classList.toggle('active', !audioMuted && !suspended && chkEnableAudio.checked);
  btnToggleAudio.title = suspended ? 'Clique para ativar o som' : audioMuted ? 'Som silenciado' : 'Som ativo';
}

function updateScreenToggleBtn(): void {
  btnToggleScreen.classList.toggle('active', physicalScreenOff);
  btnToggleScreen.title = physicalScreenOff ? 'Acender tela física do celular' : 'Apagar tela física do celular';
}

function switchConnectTab(tab: 'qr' | 'manual' | 'webusb'): void {
  document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
    const isTarget = b.dataset.tab === tab;
    b.classList.toggle('active', isTarget);
    b.setAttribute('aria-selected', String(isTarget));
  });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  const targetId = tab === 'qr' ? 'tabQr' : tab === 'manual' ? 'tabManual' : 'tabWebUsb';
  $(targetId).classList.add('active');
}

document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = (btn.dataset.tab as 'qr' | 'manual' | 'webusb') ?? 'qr';
    switchConnectTab(tab);
  });
});

document.querySelectorAll<HTMLButtonElement>('.preset-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.preset-item').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const preset = btn.dataset.preset;
    if (preset === 'fast') {
      selectMaxSize.value = '720';
      selectMaxFps.value = '120';
      selectBitRate.value = '8000000';
    } else if (preset === 'balanced') {
      selectMaxSize.value = '1080';
      selectMaxFps.value = '60';
      selectBitRate.value = '8000000';
    } else if (preset === 'ultra') {
      selectMaxSize.value = '0';
      selectMaxFps.value = '60';
      selectBitRate.value = '16000000';
    }
    if (activeMode === 'webusb') {
      void startWebUsbStream();
    } else if (activeSerial) {
      startStream(activeSerial);
    }
  });
});

btnSendClipboard.onclick = () => {
  const text = clipboardInput.value;
  if (!text) return;
  sendControl({ type: 'setClipboard', text, paste: false });
};

btnPasteClipboard.onclick = () => {
  const text = clipboardInput.value;
  if (!text) return;
  sendControl({ type: 'setClipboard', text, paste: true });
};

volumeSlider.addEventListener('input', () => {
  const vol = Number(volumeSlider.value) / 100;
  audioPlayer?.start();
  audioPlayer?.setVolume(vol);
  if (vol === 0 && !audioMuted) {
    audioMuted = true;
    audioPlayer?.setMuted(true);
    updateAudioToggleBtn();
  } else if (vol > 0 && audioMuted) {
    audioMuted = false;
    audioPlayer?.setMuted(false);
    updateAudioToggleBtn();
  }
});

btnRefreshQr.onclick = () => void startQrSession();
btnRefreshDevices.onclick = () => void refreshDevices(true);
btnDisconnect.onclick = () => stopStream(true);

function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

// --- Boot ---
async function boot(): Promise<void> {
  initTheme();
  await checkHealth();
  const authed = await ensureSession();
  if (authed) {
    await refreshDevices();
    await startQrSession();
  }
  window.setInterval(() => {
    if (!activeSerial && csrfToken && !document.hidden) void refreshDevices();
  }, 3000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !activeSerial && csrfToken) void refreshDevices(true);
  });
}

void boot();
