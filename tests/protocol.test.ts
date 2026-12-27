import { describe, expect, it } from 'vitest';
import { extractAvcCodecString } from '../src/client/src/decoder';
import { parseAdbDevicesOutput } from '../src/server/adb';
import { buildAdbQrPayload } from '../src/server/qr-pairing';
import {
  encodeWsVideoFrame,
  floatToI16FixedPoint,
  parseScrcpyFrameHeader,
  SCRCPY_CONTROL_TYPE,
  serializeControlMessage,
} from '../src/server/scrcpy-protocol';
import { VIDEO_FRAME_FLAG, WS_PACKET_TYPE } from '../src/shared/protocol';

describe('scrcpy binary protocol', () => {
  it('serializes touch down event to 32-byte scrcpy packet', () => {
    const buf = serializeControlMessage({
      type: 'touch',
      action: 'down',
      pointerId: 1,
      x: 540,
      y: 1170,
      width: 1080,
      height: 2340,
      actionButton: 1,
      buttons: 1,
    });

    expect(buf.length).toBe(32);
    expect(buf.readUInt8(0)).toBe(SCRCPY_CONTROL_TYPE.INJECT_TOUCH_EVENT);
    expect(buf.readUInt8(1)).toBe(0); // DOWN
    expect(buf.readBigUInt64BE(2)).toBe(1n);
    expect(buf.readInt32BE(10)).toBe(540);
    expect(buf.readInt32BE(14)).toBe(1170);
    expect(buf.readUInt16BE(18)).toBe(1080);
    expect(buf.readUInt16BE(20)).toBe(2340);
    expect(buf.readUInt16BE(22)).toBe(0xffff);
  });

  it('serializes UTF-8 Portuguese text injection accurately', () => {
    const text = 'Olá, configuração do Android!';
    const buf = serializeControlMessage({ type: 'text', text });
    const expectedBytes = Buffer.from(text, 'utf8');

    expect(buf.readUInt8(0)).toBe(SCRCPY_CONTROL_TYPE.INJECT_TEXT);
    expect(buf.readUInt32BE(1)).toBe(expectedBytes.length);
    expect(buf.subarray(5).toString('utf8')).toBe(text);
  });

  it('serializes scroll and display power messages', () => {
    const scrollBuf = serializeControlMessage({
      type: 'scroll',
      x: 100,
      y: 200,
      width: 1080,
      height: 2340,
      hScroll: 0,
      vScroll: -0.5,
      buttons: 0,
    });
    expect(scrollBuf.length).toBe(21);
    expect(scrollBuf.readUInt8(0)).toBe(SCRCPY_CONTROL_TYPE.INJECT_SCROLL_EVENT);
    expect(scrollBuf.readInt16BE(15)).toBe(floatToI16FixedPoint(-0.5));

    const powerOff = serializeControlMessage({ type: 'setDisplayPower', on: false });
    expect(Array.from(powerOff)).toEqual([SCRCPY_CONTROL_TYPE.SET_DISPLAY_POWER, 0]);
  });

  it('parses scrcpy v5.1 12-byte meta and frame headers with config and keyframe flags', () => {
    const metaHdr = Buffer.alloc(12);
    metaHdr.writeUInt32BE(0x80000000, 0);
    metaHdr.writeUInt32BE(498, 4);
    metaHdr.writeUInt32BE(1080, 8);
    const metaParsed = parseScrcpyFrameHeader(metaHdr);
    expect(metaParsed).toEqual({ isMeta: true, width: 498, height: 1080 });

    const header = Buffer.alloc(12);
    const pts = 123456n;
    const ptsAndFlags = (1n << 61n) | pts; // KEY_FRAME in scrcpy v5.1
    header.writeBigUInt64BE(ptsAndFlags, 0);
    header.writeUInt32BE(4096, 8);

    const parsed = parseScrcpyFrameHeader(header);
    expect(parsed.isMeta).toBe(false);
    if (!parsed.isMeta) {
      expect(parsed.isConfig).toBe(false);
      expect(parsed.isKeyFrame).toBe(true);
      expect(parsed.pts).toBe(123456n);
      expect(parsed.size).toBe(4096);

      const wsFrame = encodeWsVideoFrame({
        isConfig: false,
        isKeyFrame: true,
        pts: parsed.pts,
        data: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65]),
      });
      expect(wsFrame.readUInt8(0)).toBe(WS_PACKET_TYPE.VIDEO_FRAME);
      expect(wsFrame.readUInt8(1)).toBe(VIDEO_FRAME_FLAG.KEY_FRAME);
      expect(wsFrame.readBigUInt64BE(2)).toBe(123456n);
    }
  });
});

describe('ADB QR payload & device parser', () => {
  it('builds valid Android 11+ ADB Wi-Fi QR payload', () => {
    expect(buildAdbQrPayload('ADB_WIFI_1234', 'secret99')).toBe('WIFI:T:ADB;S:ADB_WIFI_1234;P:secret99;;');
  });

  it('parses USB and Wi-Fi devices from adb devices -l output', () => {
    const sample = [
      'List of devices attached',
      'TEST123456A            device product:generic model:Android_Phone device:generic transport_id:1',
      '192.168.0.10:41235     device product:generic model:Android_Phone device:generic transport_id:2',
    ].join('\n');

    const devices = parseAdbDevicesOutput(sample);
    expect(devices).toHaveLength(2);
    expect(devices[0]).toMatchObject({ serial: 'TEST123456A', model: 'Android Phone', transport: 'usb', state: 'device' });
    expect(devices[1]).toMatchObject({ serial: '192.168.0.10:41235', model: 'Android Phone', transport: 'wifi', state: 'device' });
  });

  it('extracts AVC codec string from H.264 Annex-B SPS NAL unit', () => {
    const sps = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x28, 0xac, 0xd9]);
    expect(extractAvcCodecString(sps)).toBe('avc1.640028');
  });
});
