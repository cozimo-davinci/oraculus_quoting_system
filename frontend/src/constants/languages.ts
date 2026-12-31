import {
  SUPPORTED_LANGUAGES,
  getSupportedLanguageByCode,
  normalizeSupportedLanguageCode,
  type SupportedLanguage,
} from '@sliding-doors/shared';

export { SUPPORTED_LANGUAGES, type SupportedLanguage };

export const PREFERRED_LANGUAGE_STORAGE_KEY = 'oraculus_preferred_language';

export function getDefaultPreferredLanguage(userPreferredLanguage?: string | null): string {
  const fromProfile = normalizeSupportedLanguageCode(userPreferredLanguage);
  if (fromProfile) return fromProfile;

  try {
    const saved = normalizeSupportedLanguageCode(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }

  if (typeof navigator !== 'undefined' && navigator.language) {
    const exact = normalizeSupportedLanguageCode(navigator.language);
    if (exact) return exact;
    const base = navigator.language.split('-')[0];
    const prefix = normalizeSupportedLanguageCode(base);
    if (prefix) return prefix;
  }

  return 'en';
}

export function setPreferredLanguageCache(code: string): void {
  try {
    localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, code);
  } catch {
    // ignore storage errors
  }
}

export function clearPreferredLanguageCache(): void {
  try {
    localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getLanguageLabel(code: string): string {
  const match = getSupportedLanguageByCode(code);
  return match ? `${match.name} (${match.nativeName})` : code.toUpperCase();
}
