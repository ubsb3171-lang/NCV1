export type DevRecorderTag = 'Owner' | 'Other person' | 'TV-media' | 'Nova speaking' | 'Unknown';
export type DevRecorderLanguage = 'Burmese' | 'English' | 'Mixed' | 'n-a';

export const DEV_RECORDER_STORAGE_KEY = 'nova-dev-recorder';
export const DEV_RECORDER_TAG_STORAGE_KEY = 'nova-dev-recorder-tag';
export const DEV_RECORDER_LANGUAGE_STORAGE_KEY = 'nova-dev-recorder-language';

function readStoredSettings() {
  const defaults = {
    enabled: false,
    tag: 'Unknown' as DevRecorderTag,
    language: 'n-a' as DevRecorderLanguage,
  };
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const tag = localStorage.getItem(DEV_RECORDER_TAG_STORAGE_KEY);
    const language = localStorage.getItem(DEV_RECORDER_LANGUAGE_STORAGE_KEY);
    return {
      enabled: localStorage.getItem(DEV_RECORDER_STORAGE_KEY) === 'true',
      tag:
        tag === 'Owner' || tag === 'Other person' || tag === 'TV-media' || tag === 'Nova speaking'
          ? tag
          : defaults.tag,
      language:
        language === 'Burmese' || language === 'English' || language === 'Mixed'
          ? language
          : defaults.language,
    };
  } catch {
    return defaults;
  }
}

export const devRecorderSettings = $state(readStoredSettings());

function persist(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function setDevRecorderEnabled(enabled: boolean): boolean {
  devRecorderSettings.enabled = enabled;
  return persist(DEV_RECORDER_STORAGE_KEY, enabled ? 'true' : 'false');
}

export function setDevRecorderTag(tag: DevRecorderTag): boolean {
  devRecorderSettings.tag = tag;
  return persist(DEV_RECORDER_TAG_STORAGE_KEY, tag);
}

export function setDevRecorderLanguage(language: DevRecorderLanguage): boolean {
  devRecorderSettings.language = language;
  return persist(DEV_RECORDER_LANGUAGE_STORAGE_KEY, language);
}
