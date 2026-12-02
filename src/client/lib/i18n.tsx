import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Lang, Localized } from '../../shared/types';
import en from '../i18n/en.json';
import my from '../i18n/my.json';

type Dict = typeof en;
const dictionaries: Record<Lang, Dict> = { en, my: my as Dict };
const STORAGE_KEY = 'ps_lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'my') return saved;
  } catch {
    /* storage may be unavailable */
  }
  return navigator.language?.toLowerCase().startsWith('my') ? 'my' : 'en';
}

function lookup(dict: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => {
    if (node && typeof node === 'object' && part in node) return (node as Record<string, unknown>)[part];
    return undefined;
  }, dict);
}

interface I18nValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  /** Translate a key like "cart.title"; {name} placeholders are filled from vars. */
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** Get a raw value (arrays/objects) for long-form content. */
  tr: <T = unknown>(key: string) => T;
  /** Pick the right language from a Localized value. */
  l: (value: Localized) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      /* ignore */
    }
  }, [lang]);

  const setLang = useCallback((l: Lang) => setLangState(l), []);

  const value = useMemo<I18nValue>(() => {
    const tr = <T,>(key: string): T => (lookup(dictionaries[lang], key) ?? lookup(dictionaries.en, key)) as T;
    const t = (key: string, vars?: Record<string, string | number>) => {
      const raw = tr<unknown>(key);
      let s = typeof raw === 'string' ? raw : key;
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
      return s;
    };
    const l = (v: Localized) => v[lang] || v.en;
    return { lang, setLang, t, tr, l };
  }, [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
