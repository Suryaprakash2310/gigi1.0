import AsyncStorage from '@react-native-async-storage/async-storage';
import type { i18n } from 'i18next';

const key = 'gigiman.provider.language';

export async function restoreLanguage(instance: i18n) {
  let chosen = false;
  let restoring = false;
  let writes = Promise.resolve();
  instance.on('languageChanged', language => {
    if (restoring) return;
    if (language !== 'ta' && language !== 'en') return;
    chosen = true;
    writes = writes.then(() => AsyncStorage.setItem(key, language)).catch(() => {});
  });
  try {
    const saved = await AsyncStorage.getItem(key);
    if (!chosen && saved === 'ta') {
      restoring = true;
      await instance.changeLanguage(saved);
    }
  } catch {
    // Language selection stays usable even if device storage is unavailable.
  } finally {
    restoring = false;
  }
}
