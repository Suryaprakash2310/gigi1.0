import { restoreLanguage } from './languagePreference';
import { providerEnglish, providerTamil } from './provider';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import enumToStringEN from './locales/en/enumToString_en.json';

// const { getDefaultConfig } = require('expo/metro-config');

// const config = getDefaultConfig(__dirname);

// config.resolver.unstable_enablePackageExports = false;

// module.exports = config;
 
i18n
  .use(initReactI18next)
  .init({
    resources: {
      en: {
        provider: providerEnglish,
        translation: enumToStringEN
      },
      ta: { provider: providerTamil }
    },
    lng: 'en',
    fallbackLng: 'en',
    interpolation: {
      escapeValue: false
    }
  }).then(() => restoreLanguage(i18n));

export default i18n;
