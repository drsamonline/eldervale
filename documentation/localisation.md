# Localisation

UI strings live in `game/src/data/strings.json`, keyed by screen and read through
`t()` in `game/src/core/i18n.ts`.

```ts
import { t } from './core/i18n';

hud.setPrompt(t('prompt.door', { name: 'Cottage 3' }));  // "Enter Cottage 3"
```

## Adding a locale

1. Copy the `en` object in `strings.json` under a new key (`hi`, `ta`, …).
2. Translate the values. Do not change the keys or the `{placeholders}`.
3. Call `setLocale('hi')` at boot, or store the choice beside the other settings.

`setLocale` ignores a locale with no bundle and stays on English, so a partial
translation can ship without breaking the game.

## Rules

- **Keys are stable.** Renaming one is a code change, not a data change.
- **Placeholders are named**, not positional: `{name}`, `{n}`, `{title}`. A
  missing variable leaves the placeholder visible rather than printing
  `undefined`.
- **A missing key falls back** to English, then to the key itself, and warns once
  in the console so the gap shows up in testing.
- **Content is separate.** Quest titles, item names and dialogue are content, not
  chrome; they are translated by localising those data files, not this table.

## Markup

Elements carry `data-i18n="key"`; `applyI18n()` fills them at boot and whenever
the language changes. A key with a variable uses `data-i18n-key` for the value:

```html
<button id="inv-close" data-i18n="ui.closeKey" data-i18n-key="I">Close [I]</button>
```

## Current coverage

English and Hindi ship complete for the chrome: menus, settings labels, panel
titles, buttons, interaction prompts and toasts — 39 keys in each bundle, checked
by a test that fails if a key exists in one bundle and not the other.

The language lives in the save's settings and is switchable in Settings →
Language. Quest titles, item names and dialogue remain content and are localised
by translating those data files.
