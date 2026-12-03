/**
 * Tiny string table. English lives in `data/strings.json`; another locale is the
 * same key set under a sibling object. Missing keys fall back to English and, in
 * dev, log once so a gap shows up instead of rendering the raw key.
 */
import bundle from '../data/strings.json';

export type Locale = string;

const table = bundle as unknown as Record<string, Record<string, string>>;
const warned = new Set<string>();

let locale: Locale = 'en';

export function setLocale(next: Locale): void {
  locale = table[next] ? next : 'en';
}

export function getLocale(): Locale {
  return locale;
}

export function availableLocales(): string[] {
  return Object.keys(table).filter((key) => !key.startsWith('_'));
}

/**
 * `t('prompt.door', { name: 'Cottage 3' })` → "Enter Cottage 3".
 * Placeholders are `{name}` and are replaced from `vars`.
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const raw = table[locale]?.[key] ?? table.en?.[key];
  if (raw === undefined) {
    if (!warned.has(key)) {
      warned.add(key);
      console.warn(`[i18n] missing key: ${key}`);
    }
    return key;
  }
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/**
 * Replaces the text of every `[data-i18n]` element under `root`. Elements that
 * carry `data-i18n-key` get their placeholder filled from the attribute, so one
 * entry can serve "Close [I]" and "Close [K]".
 */
export function applyI18n(root: ParentNode = document): void {
  for (const node of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = node.dataset.i18n;
    if (!key) continue;
    const keyHint = node.dataset.i18nKey;
    node.textContent = keyHint ? t(key, { key: keyHint }) : t(key);
  }
}

/** Test hook: forgets which keys have already warned. */
export function resetWarnings(): void {
  warned.clear();
}
