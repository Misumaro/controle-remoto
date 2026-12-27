export interface DeviceInfo {
  serial: string;
  state: string;
  model: string;
  product?: string;
  transport: 'usb' | 'wifi';
  androidVersion?: string;
  battery?: number;
}

export interface StreamConfig {
  maxSize: number;
  maxFps: number;
  bitRate: number;
  stayAwake: boolean;
  turnScreenOff: boolean;
  audio: boolean;
  audioDup: boolean;
}

export interface QrPairingSession {
  id: string;
  serviceName: string;
  password: string;
  qrPayload: string;
  qrDataUrl: string;
  status: 'waiting' | 'pairing' | 'connecting' | 'connected' | 'error';
  message: string;
  serial?: string;
  createdAt: number;
}

export interface VideoMeta {
  deviceName: string;
  width: number;
  height: number;
  codec: string;
}

export const WS_PACKET_TYPE = {
  VIDEO_META: 0x01,
  VIDEO_FRAME: 0x02,
  CLIPBOARD: 0x03,
  STATUS: 0x04,
  AUDIO_FRAME: 0x05,
} as const;

export const VIDEO_FRAME_FLAG = {
  CONFIG: 0x01,
  KEY_FRAME: 0x02,
} as const;

export type ControlMessage =
  | {
      type: 'touch';
      action: 'down' | 'up' | 'move';
      pointerId: number;
      x: number;
      y: number;
      width: number;
      height: number;
      buttons: number;
      actionButton: number;
    }
  | {
      type: 'scroll';
      x: number;
      y: number;
      width: number;
      height: number;
      hScroll: number;
      vScroll: number;
      buttons: number;
    }
  | {
      type: 'keycode';
      action: 'down' | 'up';
      keycode: number;
      repeat?: number;
      metaState?: number;
    }
  | {
      type: 'text';
      text: string;
    }
  | {
      type: 'backOrScreenOn';
      action: 'down' | 'up';
    }
  | { type: 'expandNotifications' }
  | { type: 'expandSettings' }
  | { type: 'collapsePanels' }
  | { type: 'getClipboard'; copyKey?: 0 | 1 | 2 }
  | { type: 'setClipboard'; text: string; paste: boolean }
  | { type: 'setDisplayPower'; on: boolean }
  | { type: 'rotateDevice' };

export const DEFAULT_STREAM_CONFIG: StreamConfig = {
  maxSize: 1080,
  maxFps: 60,
  bitRate: 8_000_000,
  stayAwake: true,
  turnScreenOff: false,
  audio: true,
  audioDup: true,
};
