export const ANDROID_KEYCODE = {
  HOME: 3,
  BACK: 4,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  POWER: 26,
  A: 29,
  C: 31,
  V: 50,
  X: 52,
  Z: 54,
  TAB: 61,
  SPACE: 62,
  ENTER: 66,
  DEL: 67,
  PAGE_UP: 92,
  PAGE_DOWN: 93,
  ESCAPE: 111,
  FORWARD_DEL: 112,
  MOVE_HOME: 122,
  MOVE_END: 123,
  APP_SWITCH: 187,
} as const;

export const ANDROID_META = {
  SHIFT_ON: 0x01,
  ALT_ON: 0x02,
  CTRL_ON: 0x1000,
} as const;

const SPECIAL_KEY_MAP: Record<string, number> = {
  Enter: ANDROID_KEYCODE.ENTER,
  Backspace: ANDROID_KEYCODE.DEL,
  Delete: ANDROID_KEYCODE.FORWARD_DEL,
  Tab: ANDROID_KEYCODE.TAB,
  Escape: ANDROID_KEYCODE.ESCAPE,
  ArrowUp: ANDROID_KEYCODE.DPAD_UP,
  ArrowDown: ANDROID_KEYCODE.DPAD_DOWN,
  ArrowLeft: ANDROID_KEYCODE.DPAD_LEFT,
  ArrowRight: ANDROID_KEYCODE.DPAD_RIGHT,
  Home: ANDROID_KEYCODE.MOVE_HOME,
  End: ANDROID_KEYCODE.MOVE_END,
  PageUp: ANDROID_KEYCODE.PAGE_UP,
  PageDown: ANDROID_KEYCODE.PAGE_DOWN,
};

export function mapSpecialKeyToAndroid(key: string): number | null {
  return SPECIAL_KEY_MAP[key] ?? null;
}

export function buildMetaState(e: KeyboardEvent): number {
  let meta = 0;
  if (e.shiftKey) meta |= ANDROID_META.SHIFT_ON;
  if (e.altKey) meta |= ANDROID_META.ALT_ON;
  if (e.ctrlKey || e.metaKey) meta |= ANDROID_META.CTRL_ON;
  return meta;
}
