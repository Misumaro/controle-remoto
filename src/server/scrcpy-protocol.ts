import { ControlMessage, VIDEO_FRAME_FLAG, WS_PACKET_TYPE } from '../shared/protocol.js';

export const SCRCPY_CONTROL_TYPE = {
  INJECT_KEYCODE: 0,
  INJECT_TEXT: 1,
  INJECT_TOUCH_EVENT: 2,
  INJECT_SCROLL_EVENT: 3,
  BACK_OR_SCREEN_ON: 4,
  EXPAND_NOTIFICATION_PANEL: 5,
  EXPAND_SETTINGS_PANEL: 6,
  COLLAPSE_PANELS: 7,
  GET_CLIPBOARD: 8,
  SET_CLIPBOARD: 9,
  SET_DISPLAY_POWER: 10,
  ROTATE_DEVICE: 11,
} as const;

export const ANDROID_MOTION_ACTION = {
  DOWN: 0,
  UP: 1,
  MOVE: 2,
} as const;

export const ANDROID_KEY_ACTION = {
  DOWN: 0,
  UP: 1,
} as const;

// Flags do protocolo scrcpy v5.1:
// Bit 63 (0x80000000...): Pacote especial de metadados de vídeo (12 bytes: flags + width + height)
// Bit 62 (0x40000000...): PACKET_FLAG_CONFIG (SPS/PPS)
// Bit 61 (0x20000000...): PACKET_FLAG_KEY_FRAME (IDR)
const PACKET_FLAG_META = 1n << 63n;
const PACKET_FLAG_CONFIG = 1n << 62n;
const PACKET_FLAG_KEY_FRAME = 1n << 61n;
const PACKET_PTS_MASK = (1n << 61n) - 1n;

let clipboardSequence = 1n;

/**
 * Converte um valor float normalizado [-1, 1] para fixed-point signed 16-bit
 * usado pelo protocolo scrcpy (scroll).
 */
export function floatToI16FixedPoint(value: number): number {
  const clamped = Math.max(-1, Math.min(1, value));
  const scaled = Math.round(clamped * 0x7fff);
  return Math.max(-0x8000, Math.min(0x7fff, scaled));
}

/**
 * Serializa uma mensagem de controle do navegador para o pacote binário
 * nativo do scrcpy-server (v2/v3/v5).
 */
export function serializeControlMessage(msg: ControlMessage): Buffer {
  switch (msg.type) {
    case 'keycode': {
      const buf = Buffer.alloc(14);
      buf.writeUInt8(SCRCPY_CONTROL_TYPE.INJECT_KEYCODE, 0);
      buf.writeUInt8(msg.action === 'down' ? ANDROID_KEY_ACTION.DOWN : ANDROID_KEY_ACTION.UP, 1);
      buf.writeUInt32BE(msg.keycode >>> 0, 2);
      buf.writeUInt32BE((msg.repeat ?? 0) >>> 0, 6);
      buf.writeUInt32BE((msg.metaState ?? 0) >>> 0, 10);
      return buf;
    }

    case 'text': {
      const textBytes = Buffer.from(msg.text, 'utf8');
      const buf = Buffer.alloc(5 + textBytes.length);
      buf.writeUInt8(SCRCPY_CONTROL_TYPE.INJECT_TEXT, 0);
      buf.writeUInt32BE(textBytes.length, 1);
      textBytes.copy(buf, 5);
      return buf;
    }

    case 'touch': {
      const buf = Buffer.alloc(32);
      const actionMap = {
        down: ANDROID_MOTION_ACTION.DOWN,
        up: ANDROID_MOTION_ACTION.UP,
        move: ANDROID_MOTION_ACTION.MOVE,
      } as const;
      const action = actionMap[msg.action];
      const pointerId = msg.pointerId < 0 ? 0xffffffffffffffffn : BigInt(msg.pointerId);
      const pressure = msg.action === 'up' ? 0 : 0xffff;

      buf.writeUInt8(SCRCPY_CONTROL_TYPE.INJECT_TOUCH_EVENT, 0);
      buf.writeUInt8(action, 1);
      buf.writeBigUInt64BE(pointerId, 2);
      buf.writeInt32BE(Math.round(msg.x), 10);
      buf.writeInt32BE(Math.round(msg.y), 14);
      buf.writeUInt16BE(Math.max(1, Math.min(0xffff, Math.round(msg.width))), 18);
      buf.writeUInt16BE(Math.max(1, Math.min(0xffff, Math.round(msg.height))), 20);
      buf.writeUInt16BE(pressure, 22);
      buf.writeUInt32BE(msg.actionButton >>> 0, 24);
      buf.writeUInt32BE(msg.buttons >>> 0, 28);
      return buf;
    }

    case 'scroll': {
      const buf = Buffer.alloc(21);
      buf.writeUInt8(SCRCPY_CONTROL_TYPE.INJECT_SCROLL_EVENT, 0);
      buf.writeInt32BE(Math.round(msg.x), 1);
      buf.writeInt32BE(Math.round(msg.y), 5);
      buf.writeUInt16BE(Math.max(1, Math.min(0xffff, Math.round(msg.width))), 9);
      buf.writeUInt16BE(Math.max(1, Math.min(0xffff, Math.round(msg.height))), 11);
      buf.writeInt16BE(floatToI16FixedPoint(msg.hScroll), 13);
      buf.writeInt16BE(floatToI16FixedPoint(msg.vScroll), 15);
      buf.writeUInt32BE(msg.buttons >>> 0, 17);
      return buf;
    }

    case 'backOrScreenOn': {
      const buf = Buffer.alloc(2);
      buf.writeUInt8(SCRCPY_CONTROL_TYPE.BACK_OR_SCREEN_ON, 0);
      buf.writeUInt8(msg.action === 'down' ? ANDROID_KEY_ACTION.DOWN : ANDROID_KEY_ACTION.UP, 1);
      return buf;
    }

    case 'expandNotifications':
      return Buffer.from([SCRCPY_CONTROL_TYPE.EXPAND_NOTIFICATION_PANEL]);

    case 'expandSettings':
      return Buffer.from([SCRCPY_CONTROL_TYPE.EXPAND_SETTINGS_PANEL]);

    case 'collapsePanels':
      return Buffer.from([SCRCPY_CONTROL_TYPE.COLLAPSE_PANELS]);

    case 'getClipboard':
      return Buffer.from([SCRCPY_CONTROL_TYPE.GET_CLIPBOARD, msg.copyKey ?? 0]);

    case 'setClipboard': {
      const textBytes = Buffer.from(msg.text, 'utf8');
      const buf = Buffer.alloc(14 + textBytes.length);
      buf.writeUInt8(SCRCPY_CONTROL_TYPE.SET_CLIPBOARD, 0);
      buf.writeBigUInt64BE(clipboardSequence++, 1);
      buf.writeUInt8(msg.paste ? 1 : 0, 9);
      buf.writeUInt32BE(textBytes.length, 10);
      textBytes.copy(buf, 14);
      return buf;
    }

    case 'setDisplayPower':
      return Buffer.from([SCRCPY_CONTROL_TYPE.SET_DISPLAY_POWER, msg.on ? 1 : 0]);

    case 'rotateDevice':
      return Buffer.from([SCRCPY_CONTROL_TYPE.ROTATE_DEVICE]);
  }
}

export interface ParsedVideoPacket {
  isConfig: boolean;
  isKeyFrame: boolean;
  pts: bigint;
  data: Buffer;
}

export type ScrcpyHeaderParsed =
  | {
      isMeta: true;
      width: number;
      height: number;
    }
  | {
      isMeta: false;
      isConfig: boolean;
      isKeyFrame: boolean;
      pts: bigint;
      size: number;
    };

export function parseScrcpyFrameHeader(header12: Buffer): ScrcpyHeaderParsed {
  const ptsAndFlags = header12.readBigUInt64BE(0);
  if ((ptsAndFlags & PACKET_FLAG_META) !== 0n) {
    return {
      isMeta: true,
      width: header12.readUInt32BE(4),
      height: header12.readUInt32BE(8),
    };
  }
  const size = header12.readUInt32BE(8);
  const isConfig = (ptsAndFlags & PACKET_FLAG_CONFIG) !== 0n;
  const isKeyFrame = (ptsAndFlags & PACKET_FLAG_KEY_FRAME) !== 0n;
  const pts = ptsAndFlags & PACKET_PTS_MASK;
  return { isMeta: false, isConfig, isKeyFrame, pts, size };
}

/**
 * Empacota um frame de vídeo para envio binário pelo WebSocket ao navegador.
 */
export function encodeWsVideoFrame(packet: ParsedVideoPacket): Buffer {
  const out = Buffer.allocUnsafe(10 + packet.data.length);
  let flags = 0;
  if (packet.isConfig) flags |= VIDEO_FRAME_FLAG.CONFIG;
  if (packet.isKeyFrame) flags |= VIDEO_FRAME_FLAG.KEY_FRAME;
  out.writeUInt8(WS_PACKET_TYPE.VIDEO_FRAME, 0);
  out.writeUInt8(flags, 1);
  out.writeBigUInt64BE(packet.pts, 2);
  packet.data.copy(out, 10);
  return out;
}

export function encodeWsJson(type: number, payload: unknown): Buffer {
  const jsonBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const out = Buffer.allocUnsafe(1 + jsonBytes.length);
  out.writeUInt8(type, 0);
  jsonBytes.copy(out, 1);
  return out;
}

export function encodeWsClipboard(text: string): Buffer {
  const bytes = Buffer.from(text, 'utf8');
  const out = Buffer.allocUnsafe(1 + bytes.length);
  out.writeUInt8(WS_PACKET_TYPE.CLIPBOARD, 0);
  bytes.copy(out, 1);
  return out;
}

export function encodeWsAudioFrame(pcmData: Buffer): Buffer {
  const out = Buffer.allocUnsafe(1 + pcmData.length);
  out.writeUInt8(WS_PACKET_TYPE.AUDIO_FRAME, 0);
  pcmData.copy(out, 1);
  return out;
}
