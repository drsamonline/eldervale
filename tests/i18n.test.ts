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
    expect(availableLocales()).toEqual(['en', 'hi']);
  });

  it('switches to Hindi and back', () => {
    setLocale('hi');
    expect(t('prompt.gather')).toBe('चाँदफूल इकट्ठा करें');
    expect(t('prompt.door', { name: 'Cottage 3' })).toBe('Cottage 3 में प्रवेश करें');
    setLocale('en');
    expect(t('prompt.gather')).toBe('Gather Moonpetal');
  });

  it('translates every key the English bundle has', () => {
    setLocale('hi');
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const keys = [
      'menu.new', 'menu.continue', 'menu.settings', 'menu.tag', 'menu.slot',
      'settings.title', 'settings.volume', 'settings.sensitivity', 'settings.invert',
      'settings.quality', 'settings.palette', 'settings.motion', 'settings.language',
      'settings.reset', 'settings.resetShort', 'prompt.talk', 'prompt.gather',
      'prompt.lever', 'prompt.door', 'prompt.exit', 'prompt.hearth', 'prompt.chest',
      'prompt.chestLocked', 'toast.recipeLearned', 'toast.saved', 'toast.inventoryFull',
      'toast.branchClosed', 'toast.questComplete', 'hud.level', 'hud.skillPoint',
      'inv.title', 'inv.craft', 'inv.use', 'craft.title', 'quest.title', 'pause.title',
      'skills.respec', 'ui.close', 'ui.closeKey',
    ];
    for (const key of keys) {
      expect(t(key), key).not.toBe(key);
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
