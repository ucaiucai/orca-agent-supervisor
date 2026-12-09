import { assert, test } from 'orca/testing'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { getLang, langOf, readUiLocale, resolveLang, setLang, t, translatedKeys } from './i18n'

test('any Chinese locale gets Simplified Chinese; everything else English', () => {
  for (const tag of ['zh', 'zh-CN', 'zh-Hans', 'zh_TW', 'ZH-hk']) assert.equal(langOf(tag), 'zh-CN', tag)
  for (const tag of ['en', 'en-US', 'ja', '', undefined, null, 'zhx']) assert.equal(langOf(tag as string), 'en', String(tag))
  assert.equal(resolveLang('auto', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLang('en', 'zh-CN'), 'en')
  assert.equal(resolveLang('zh-CN', 'en-US'), 'zh-CN')
  assert.equal(readUiLocale('zh-CN'), 'zh-CN')
  assert.equal(readUiLocale('fr'), 'en')
})

test('t fills placeholders, falls back to English and follows the current language', () => {
  const before = getLang()
  try {
    setLang('en')
    assert.equal(t('{n} reviewed', { n: 3 }), '3 reviewed')
    assert.equal(t('Not in any table'), 'Not in any table')
    setLang('zh-CN')
    assert.equal(t('{n} reviewed', { n: 3 }), '3 已确认')
    assert.equal(t('Mark all as reviewed'), '全部确认')
    assert.equal(t('Not in any table'), 'Not in any table')
    assert.equal(t('Board', undefined, 'en'), 'Board')
  } finally {
    setLang(before)
  }
})

test('every translation keeps the placeholders of its English key', () => {
  const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  setLang('zh-CN')
  try {
    for (const key of translatedKeys('zh-CN')) assert.deepEqual(names(t(key)), names(key), key)
  } finally {
    setLang('en')
  }
})

/** Every `t('…')` literal (first argument, including both arms of a ternary) in the panel and worker sources. */
function sourceKeys(): string[] {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.startsWith('i18n')) files.push(path)
    }
  }
  walk(new URL('.', import.meta.url).pathname)
  const keys = new Set<string>()
  const literal = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/y
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/\bt\(\s*/g)) {
      let i = (m.index ?? 0) + m[0].length
      // Skip `cond ?` so both arms of `t(c ? 'a' : 'b')` count.
      const cond = /^[\w.]+\s*\?\s*/.exec(src.slice(i))
      if (cond) i += cond[0].length
      for (let arm = 0; arm < 2; arm++) {
        literal.lastIndex = i
        const hit = literal.exec(src)
        if (!hit) break
        keys.add((hit[1] ?? hit[2]).replace(/\\(.)/g, '$1'))
        const rest = /^\s*:\s*/.exec(src.slice(literal.lastIndex))
        if (!cond || !rest) break
        i = literal.lastIndex + rest[0].length
      }
    }
  }
  return [...keys]
}

test('every interface string in the source has a Simplified Chinese translation', () => {
  const table = new Set(translatedKeys('zh-CN'))
  const keys = sourceKeys()
  assert.ok(keys.length > 100, `found ${keys.length} keys`)
  const missing = keys.filter((k) => !table.has(k))
  assert.deepEqual(missing, [])
})
