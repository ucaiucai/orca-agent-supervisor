// Interface language for the panel and the status bar. The English text is the key, so English
// needs no table and a missing translation falls back to English. Pure: no DOM, no host calls.
import { ZH_CN } from './i18n-zh'

export type Lang = 'en' | 'zh-CN'
/** What the Language setting can hold: follow Orca, or a fixed language. */
export type LangPref = 'auto' | Lang
export const LANG_PREFS: readonly LangPref[] = ['auto', 'en', 'zh-CN']

export type Params = Record<string, string | number>

const TABLES: Record<Lang, Readonly<Record<string, string>>> = { en: {}, 'zh-CN': ZH_CN }

let current: Lang = 'en'

/** The language a BCP-47 tag asks for: any Chinese tag gets Simplified Chinese, the rest English. */
export function langOf(locale: string | null | undefined): Lang {
  return typeof locale === 'string' && /^zh(?:[-_]|$)/i.test(locale.trim()) ? 'zh-CN' : 'en'
}

/** The language a setting resolves to, given Orca's own UI language. */
export function resolveLang(pref: LangPref, orcaLocale: string | null | undefined): Lang {
  return pref === 'auto' ? langOf(orcaLocale) : pref
}

/** Reads the language the panel shared through storage; anything unknown is English. */
export function readUiLocale(value: unknown): Lang {
  return value === 'zh-CN' ? 'zh-CN' : 'en'
}

export function setLang(lang: Lang): void {
  current = lang
}

export function getLang(): Lang {
  return current
}

/**
 * Translates `text` (the English wording) and fills its `{name}` placeholders from `params`.
 * `lang` defaults to the panel's current language.
 */
export function t(text: string, params?: Params, lang: Lang = current): string {
  const template = TABLES[lang][text] ?? text
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

/** Every translated key, for the coverage test. */
export function translatedKeys(lang: Lang): string[] {
  return Object.keys(TABLES[lang])
}
