import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { catalog, categories, deliveryFee, methods } from './catalog.js';

export class ShopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const transitions = {
  pending: ['confirmed', 'canceled'], confirmed: ['preparing', 'canceled'],
  preparing: ['ready', 'canceled'], ready: ['completed', 'canceled'], completed: [], canceled: [],
};
const imageNames = new Set(catalog.map(item => item.image));
const hash = value => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();

function required(value, label, minimum, maximum) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length < minimum || clean.length > maximum) throw new ShopError(400, `${label} invalide.`);
  return clean;
}

function integer(value, label, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new ShopError(400, `${label} invalide.`);
  }
  return value;
}

function phoneNumber(value) {
  const clean = required(value, 'Téléphone', 8, 30).replace(/[ ().-]/g, '');
  if (!/^\+?\d{8,15}$/.test(clean)) throw new ShopError(400, 'Vérifie le numéro de téléphone.');
  const digits = clean.replace(/^\+/, '');
  return digits.length === 8 ? `226${digits}` : digits;
}

function passwordHash(password, salt) {
  return scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export class Store {
  constructor(path, seed = true) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
        price INTEGER NOT NULL CHECK(price >= 0), stock INTEGER NOT NULL CHECK(stock >= 0),
        image TEXT NOT NULL, description TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS orders (
        reference TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, request_hash TEXT NOT NULL,
        name TEXT NOT NULL, phone TEXT NOT NULL, method TEXT NOT NULL, address TEXT NOT NULL,
        status TEXT NOT NULL, subtotal INTEGER NOT NULL, delivery INTEGER NOT NULL,
        created TEXT NOT NULL, updated TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS lines (
        reference TEXT NOT NULL REFERENCES orders(reference), id TEXT NOT NULL REFERENCES products(id),
        name TEXT NOT NULL, price INTEGER NOT NULL, quantity INTEGER NOT NULL,
        PRIMARY KEY (reference, id)
      );
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    `);
    if (seed) this.transaction(() => {
      if (this.setting('seeded')) return;
      for (const item of catalog) this.saveProduct({ ...item, active: true }, item.id);
      this.setSetting('seeded', 'yes');
    });
  }

  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  setting(key) { return this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value; }
  setSetting(key, value) { this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(key, value); }

  products(includeHidden = false) {
    return this.db.prepare(`SELECT * FROM products ${includeHidden ? '' : 'WHERE active = 1'} ORDER BY rowid`).all();
  }

  saveProduct(input, id = randomUUID()) {
    const name = required(input.name, 'Nom', 2, 90);
    const description = required(input.description, 'Description', 2, 400);
    const price = integer(input.price, 'Prix', 1, 10_000_000);
    const stock = integer(input.stock, 'Stock', 0, 100_000);
    if (!categories.includes(input.category) || !imageNames.has(input.image) || typeof input.active !== 'boolean') {
      throw new ShopError(400, 'Choisis une catégorie et un visuel valides.');
    }
    this.db.prepare(`INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, category=excluded.category, price=excluded.price,
        stock=excluded.stock, image=excluded.image, description=excluded.description, active=excluded.active`)
      .run(id, name, input.category, price, stock, input.image, description, Number(input.active));
    return id;
  }

  updateProduct(id, input) {
    return this.transaction(() => {
      const current = this.db.prepare('SELECT stock FROM products WHERE id = ?').get(id);
      if (!current) throw new ShopError(404, 'Article introuvable.');
      if (input.expectedStock !== current.stock) {
        throw new ShopError(409, 'Le stock a changé. Ferme cette fenêtre et rouvre le produit avant de réessayer.');
      }
      return this.saveProduct(input, id);
    });
  }

  createOrder(input) {
    const id = required(input.requestId, 'Identifiant de demande', 36, 36);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ShopError(400, 'Identifiant de demande invalide.');
    const name = required(input.name, 'Nom', 2, 90);
    const phone = phoneNumber(input.phone);
    const method = input.method;
    if (!Object.hasOwn(methods, method)) throw new ShopError(400, 'Choisis un mode de réception.');
    const address = method === 'delivery' ? required(input.address, 'Adresse de livraison', 5, 200) : '';
    if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 25) {
      throw new ShopError(400, 'Le panier doit contenir entre 1 et 25 articles différents.');
    }
    const items = new Map();
    for (const row of input.items) {
      const productId = required(row?.id, 'Article', 2, 90);
      const quantity = integer(row.quantity, 'Quantité', 1, 20);
      if (items.has(productId)) throw new ShopError(400, 'Un article est en double dans le panier.');
      items.set(productId, quantity);
    }
    const requestHash = hash(JSON.stringify([name, phone, method, address, [...items].sort()]));

    return this.transaction(() => {
      const existing = this.db.prepare('SELECT reference, request_hash FROM orders WHERE request_id = ?').get(id);
      if (existing) {
        if (existing.request_hash !== requestHash) throw new ShopError(409, 'Le contenu de cette demande a changé.');
        return this.order(existing.reference);
      }
      const find = this.db.prepare('SELECT * FROM products WHERE id = ? AND active = 1');
      const lines = [...items].map(([productId, quantity]) => {
        const product = find.get(productId);
        if (!product || product.stock < quantity) {
          throw new ShopError(409, product ? `Stock insuffisant pour ${product.name}.` : 'Un article est devenu indisponible.');
        }
        return { ...product, quantity };
      });
      const reference = `YS-${randomBytes(6).toString('hex').toUpperCase()}`;
      const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
      const date = now();
      this.db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(reference, id, requestHash, name, phone, method, address, 'pending', subtotal,
          method === 'delivery' ? deliveryFee : 0, date, date);
      const addLine = this.db.prepare('INSERT INTO lines VALUES (?, ?, ?, ?, ?)');
      const reduceStock = this.db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
      for (const line of lines) {
        addLine.run(reference, line.id, line.name, line.price, line.quantity);
        reduceStock.run(line.quantity, line.id);
      }
      return this.order(reference);
    });
  }

  order(reference, admin = false) {
    const row = this.db.prepare(`SELECT reference, name, phone, method, address, status, subtotal, delivery,
      created, updated FROM orders WHERE reference = ?`).get(reference);
    if (!row) return undefined;
    const { name, phone, address, ...order } = row;
    const lines = this.db.prepare('SELECT name, price, quantity FROM lines WHERE reference = ?').all(reference);
    return { ...order, ...(admin ? { name, phone, address, availableStatuses: transitions[row.status] } : {}),
      lines, total: row.subtotal + row.delivery };
  }

  track(input) {
    const reference = required(input.reference, 'Référence', 15, 15).toUpperCase();
    const phone = phoneNumber(input.phone);
    const row = this.db.prepare('SELECT reference FROM orders WHERE reference = ? AND phone = ?').get(reference, phone);
    if (!row) throw new ShopError(404, 'Commande introuvable. Vérifie la référence et le téléphone.');
    return this.order(row.reference);
  }

  orders() {
    return this.db.prepare('SELECT reference FROM orders ORDER BY created DESC LIMIT 200').all()
      .map(row => this.order(row.reference, true));
  }

  updateOrder(reference, status) {
    return this.transaction(() => {
      const order = this.order(reference, true);
      if (!order) throw new ShopError(404, 'Commande introuvable.');
      if (!transitions[order.status].includes(status)) throw new ShopError(409, 'Ce changement de statut est indisponible.');
      if (status === 'canceled') {
        this.db.prepare(`UPDATE products SET stock = stock + (
          SELECT quantity FROM lines WHERE reference = ? AND id = products.id
        ) WHERE id IN (SELECT id FROM lines WHERE reference = ?)`).run(reference, reference);
      }
      this.db.prepare('UPDATE orders SET status = ?, updated = ? WHERE reference = ?').run(status, now(), reference);
      return this.order(reference, true);
    });
  }

  setPassword(password) {
    if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
      throw new ShopError(400, 'Choisis un mot de passe de 12 à 256 caractères.');
    }
    const salt = randomBytes(16).toString('hex');
    this.transaction(() => {
      this.setSetting('administrator', `${salt}:${passwordHash(password, salt).toString('hex')}`);
      this.db.exec('DELETE FROM sessions');
    });
  }

  logIn(password) {
    const credential = this.setting('administrator');
    if (!credential) throw new ShopError(503, 'Le compte de gestion doit être configuré depuis le terminal.');
    const [salt, expected] = credential.split(':');
    if (typeof password !== 'string' || password.length > 256 ||
        !timingSafeEqual(passwordHash(password, salt), Buffer.from(expected, 'hex'))) {
      throw new ShopError(401, 'Mot de passe incorrect.');
    }
    const token = randomBytes(32).toString('hex');
    const expires = Date.now() + 8 * 60 * 60 * 1000;
    this.db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
    this.db.prepare('INSERT INTO sessions VALUES (?, ?)').run(hash(token), expires);
    return token;
  }

  isAdmin(token) {
    return Boolean(token && this.db.prepare('SELECT 1 FROM sessions WHERE token = ? AND expires > ?')
      .get(hash(token), Date.now()));
  }

  logOut(token) { if (token) this.db.prepare('DELETE FROM sessions WHERE token = ?').run(hash(token)); }
  close() { this.db.close(); }
}
