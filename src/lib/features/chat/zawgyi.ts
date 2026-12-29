import { ZawgyiDetector } from 'myanmar-tools';
import knayi from 'knayi-myscript';

function createDetector(): ZawgyiDetector {
  if (Reflect.has(globalThis, 'Buffer')) return new ZawgyiDetector();

  const browserBuffer = class extends Uint8Array {
    constructor(data: string, encoding: string) {
      if (encoding !== 'base64') throw new Error(`Unsupported Myanmar model encoding: ${encoding}`);
      const binary = atob(data);
      super(binary.length);
      for (let index = 0; index < binary.length; index++) {
        this[index] = binary.charCodeAt(index);
      }
    }
  };

  // The published package ships its Node build, which uses Buffer only for embedded model data.
  Reflect.set(globalThis, 'Buffer', browserBuffer);
  try {
    return new ZawgyiDetector();
  } finally {
    Reflect.deleteProperty(globalThis, 'Buffer');
  }
}

const detector = createDetector();
const MYANMAR_LINE = /[\u1000-\u109f\uA9E0-\uA9FF\uAA60-\uAA7F]/u;

export interface ZawgyiConversion {
  text: string;
  changed: boolean;
}

export function convertZawgyiLines(text: string): ZawgyiConversion {
  let changed = false;
  const parts = text.split(/(\r\n|\n|\r)/u);
  const converted = parts.map((part) => {
    if (!MYANMAR_LINE.test(part) || detector.getZawgyiProbability(part) <= 0.95) {
      return part;
    }

    const unicode = knayi.fontConvert(part, 'unicode', 'zawgyi');
    if (unicode === part) return part;
    changed = true;
    return unicode;
  });

  return { text: converted.join(''), changed };
}
