import { Store } from './store.js';
import { defaultPath } from './server.js';

const password = process.env.YASTIK_ADMIN_PASSWORD;
if (!password) {
  console.error('Définis YASTIK_ADMIN_PASSWORD dans le terminal, puis relance la commande.');
  process.exitCode = 1;
} else {
  const store = new Store(process.env.YASTIK_DATABASE || defaultPath, false);
  try {
    store.setPassword(password);
    console.log('Mot de passe configuré. Les sessions précédentes ont été fermées.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    store.close();
  }
}
