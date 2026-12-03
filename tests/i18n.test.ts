// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { availableLocales, getLocale, resetWarnings, setLocale, t } from '../game/src/core/i18n';

describe('i18n', () => {
  beforeEach(() => {
    setLocale('en');
    resetWarnings();
  });

  it('returns the English string for a known key', () => {
    expect(t('prompt.gather')).toBe('Gather Moonpetal');
  });

  it('substitutes named placeholders', () => {
    expect(t('prompt.door', { name: 'Cottage 3' })).toBe('Enter Cottage 3');
    expect(t('menu.slot', { n: 2 })).toBe('Slot 2');
  });

  it('leaves an unknown placeholder alone rather than printing undefined', () => {
    expect(t('prompt.talk', {})).toBe('Talk to {name}');
  });

  it('falls back to the key and warns once for a missing entry', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(t('nope.missing')).toBe('nope.missing');
    expect(t('nope.missing')).toBe('nope.missing');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('ignores a locale that has no bundle', () => {
    setLocale('xx');
    expect(getLocale()).toBe('en');
  });

  it('lists the shipped locales without the note key', () => {
    expect(availableLocales()).toEqual(['en']);
  });
});
