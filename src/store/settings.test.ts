import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings, parseUrlSettings, useSettings, __resetSettingsForTest } from './settings.js';
import { clearMemory } from '../lib/storage.js';

beforeEach(() => {
  clearMemory();
  globalThis.localStorage.clear();
  __resetSettingsForTest();
});

describe('translation placement', () => {
  it('defaults to off for a first-time reader', () => {
    expect(DEFAULT_SETTINGS.translation).toBe('off');
    expect(parseSettings({}).translation).toBe('off');
  });

  it('accepts each placement', () => {
    for (const value of ['off', 'after', 'end'] as const) {
      expect(parseSettings({ translation: value }).translation).toBe(value);
    }
  });

  it('falls back on a nonsense stored value', () => {
    expect(parseSettings({ translation: 'sideways' }).translation).toBe('off');
    expect(parseSettings({ translation: 42 }).translation).toBe('off');
  });

  it('round-trips through the store', () => {
    useSettings.getState().set('translation', 'after');
    expect(useSettings.getState().settings.translation).toBe('after');

    const stored = JSON.parse(globalThis.localStorage.getItem('sm:settings:v1') ?? '{}') as {
      translation?: string;
    };
    expect(stored.translation).toBe('after');
  });
});

describe('upgrading from the old showTranslation boolean', () => {
  // This setting used to be a boolean. A stored `true` matches none of the new
  // values, so without an explicit migration it would fall through to the
  // default and silently switch translations off for anyone who had them on.
  it('keeps translations visible for someone who had them enabled', () => {
    expect(parseSettings({ showTranslation: true }).translation).toBe('end');
  });

  it('leaves them off for someone who had them disabled', () => {
    expect(parseSettings({ showTranslation: false }).translation).toBe('off');
  });

  it('prefers an explicit new value over the stale boolean', () => {
    expect(parseSettings({ showTranslation: true, translation: 'after' }).translation).toBe('after');
  });

  it('does not carry the retired key forward', () => {
    const settings = parseSettings({ showTranslation: true });
    expect(settings).not.toHaveProperty('showTranslation');
  });
});

describe('coercion generally', () => {
  it('survives a completely empty or malformed store', () => {
    for (const raw of [{}, null, undefined, 'nonsense', 42]) {
      expect(() => parseSettings(raw)).not.toThrow();
    }
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values it does not need to touch', () => {
    const settings = parseSettings({ targum: 'both', hebrewStyle: 'plain', uiLang: 'he' });
    expect(settings.targum).toBe('both');
    expect(settings.hebrewStyle).toBe('plain');
    expect(settings.uiLang).toBe('he');
  });
});

describe('hebrew font', () => {
  it('accepts every offered font and falls back to Ezra SIL otherwise', () => {
    for (const hebrewFont of ['ezra', 'noto', 'system'] as const) {
      expect(parseSettings({ hebrewFont }).hebrewFont).toBe(hebrewFont);
    }
    expect(parseSettings({ hebrewFont: 'comic-sans' }).hebrewFont).toBe('ezra');
  });

  it('moves readers stored on the old Noto default to Ezra SIL', () => {
    expect(parseSettings({ hebrewFont: 'bundled' }).hebrewFont).toBe('ezra');
  });
});

describe('URL param overrides', () => {
  it('parses targum param', () => {
    expect(parseUrlSettings('?targum=rashi').targum).toBe('rashi');
    expect(parseUrlSettings('?targum=onkelos').targum).toBe('onkelos');
    expect(parseUrlSettings('?targum=both').targum).toBe('both');
    expect(parseUrlSettings('?targum=nonsense').targum).toBeUndefined();
  });

  it('parses lang param', () => {
    expect(parseUrlSettings('?lang=he').uiLang).toBe('he');
    expect(parseUrlSettings('?lang=en').uiLang).toBe('en');
    expect(parseUrlSettings('?lang=fr').uiLang).toBeUndefined();
  });

  it('parses structure and reps params', () => {
    expect(parseUrlSettings('?structure=aliyah').structure).toBe('aliyah');
    expect(parseUrlSettings('?reps=1').mikraRepetitions).toBe(1);
    expect(parseUrlSettings('?reps=5').mikraRepetitions).toBeUndefined();
  });

  it('parses theme param', () => {
    expect(parseUrlSettings('?theme=dark').theme).toBe('dark');
    expect(parseUrlSettings('?theme=nonsense').theme).toBeUndefined();
  });

  it('returns empty object for no params', () => {
    expect(parseUrlSettings('')).toEqual({});
  });

  it('combines multiple params', () => {
    const result = parseUrlSettings('?targum=rashi&lang=he&structure=aliyah');
    expect(result).toEqual({ targum: 'rashi', uiLang: 'he', structure: 'aliyah' });
  });
});

describe('URL overrides do not leak into persisted settings', () => {
  it('parseUrlSettings extracts only valid values', () => {
    // Invalid values are ignored entirely
    expect(parseUrlSettings('?targum=talmud')).toEqual({});
    expect(parseUrlSettings('?lang=fr&reps=9')).toEqual({});
  });
});

describe('a store opened from a link with overrides', () => {
  const KEY = 'sm:settings:v1';
  const saved = (): unknown => JSON.parse(globalThis.localStorage.getItem(KEY) ?? '{}');

  /** The URL is read once, when the module loads, so each case needs its own. */
  async function openWith(search: string): Promise<typeof useSettings> {
    window.history.replaceState(null, '', `/p/noach${search}`);
    vi.resetModules();
    return (await import('./settings.js')).useSettings;
  }

  afterEach(() => { window.history.replaceState(null, '', '/'); });

  it('applies them without saving them alongside another change', async () => {
    globalThis.localStorage.setItem(KEY, JSON.stringify({ targum: 'both' }));
    const store = await openWith('?targum=rashi&theme=dark');
    store.getState().set('parallel', true);
    expect(store.getState().settings).toMatchObject({ targum: 'rashi', theme: 'dark', parallel: true });
    expect(saved()).toMatchObject({ targum: 'both', theme: 'system', parallel: true });
  });

  it('saves an overridden setting once the reader changes it', async () => {
    const store = await openWith('?targum=rashi&theme=dark');
    store.getState().set('targum', 'both');
    expect(store.getState().settings).toMatchObject({ targum: 'both', theme: 'dark' });
    expect(saved()).toMatchObject({ targum: 'both', theme: 'system' });
  });

  it('drops them when everything is reset', async () => {
    const store = await openWith('?theme=dark&lang=he');
    store.getState().reset();
    expect(store.getState().settings).toEqual(DEFAULT_SETTINGS);
    store.getState().set('parallel', true);
    expect(store.getState().settings).toEqual({ ...DEFAULT_SETTINGS, parallel: true });
  });
});
