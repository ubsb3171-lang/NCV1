/// <reference types="@sveltejs/kit" />
/// <reference types="vite/client" />

declare const __NOVA_GESTURE_WEB_TAB_SPIKE__: boolean;

declare module 'myanmar-tools' {
  export class ZawgyiDetector {
    getZawgyiProbability(text: string): number;
  }
}
