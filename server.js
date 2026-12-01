import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Store, ShopError } from './store.js';
import { deliveryFee, categories } from './catalog.js';

export const defaultPath = fileURLToPath(new URL('./data/yastik.sqlite', import.meta.url));
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']], ['/gestion', ['gestion.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ...['shop.js', 'gestion.js', 'client.js', 'catalog.js'].map(name => [`/${name}`, [name, 'text/javascript; charset=utf-8']]),
  ['/produits.png', ['produits.png', 'image/png']],
]);

function respond(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function jsonBody(request) {
  if (request.headers['sec-fetch-site'] === 'cross-site') throw new ShopError(403, 'Cette requête doit partir de la boutique.');
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new ShopError(415, 'Le format JSON est requis.');
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 24_576) {
      request.resume();
      throw new ShopError(413, 'Demande trop volumineuse.');
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Object required');
    return value;
  } catch {
    throw new ShopError(400, 'Demande invalide.');
  }
}

export function shopServer(store, { secureCookies = false } = {}) {
  const limits = new Map();
  let sweepAt = 0;
  function limit(request, rule, cap, duration) {
    const current = Date.now();
    if (current >= sweepAt) {
      for (const [key, entry] of limits) if (entry.until < current) limits.delete(key);
      sweepAt = current + 60_000;
    }
    const key = `${rule}:${request.socket.remoteAddress}`;
    let entry = limits.get(key);
    if (!entry || current >= entry.until) {
      entry = { count: 0, until: current + duration };
      limits.set(key, entry);
    }
    if (++entry.count > cap) throw new ShopError(429, 'Trop de tentatives. Réessaie dans quelques minutes.');
  }

  function cookie(value, maxAge) {
    return `yastik_session=${value}; Path=/api/gestion; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;
  }

  return createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const method = request.method;
      if ((method === 'GET' || method === 'HEAD') && files.has(pathname)) {
        const [file, mime] = files.get(pathname);
        const bytes = await readFile(new URL(file, import.meta.url));
        response.writeHead(200, { 'Content-Type': mime, 'Content-Length': bytes.length,
          'Cache-Control': mime.startsWith('image/') ? 'public, max-age=3600' : 'no-cache' });
        return response.end(method === 'HEAD' ? undefined : bytes);
      }
      if (method === 'GET' && pathname === '/api/catalogue') {
        return respond(response, 200, { products: store.products(), deliveryFee, categories });
      }
      if (method === 'POST' && pathname === '/api/commandes') {
        limit(request, 'order', 30, 10 * 60_000);
        return respond(response, 201, store.createOrder(await jsonBody(request)));
      }
      if (method === 'POST' && pathname === '/api/suivi') {
        limit(request, 'track', 45, 10 * 60_000);
        return respond(response, 200, store.track(await jsonBody(request)));
      }
      if (!pathname.startsWith('/api/gestion/')) throw new ShopError(404, 'Page introuvable.');
      const token = request.headers.cookie?.match(/(?:^|;\s*)yastik_session=([0-9a-f]{64})(?:;|$)/)?.[1];
      if (method === 'POST' && pathname === '/api/gestion/connexion') {
        limit(request, 'login', 8, 10 * 60_000);
        const input = await jsonBody(request);
        response.setHeader('Set-Cookie', cookie(store.logIn(input.password), 28_800));
        return respond(response, 200, { ok: true });
      }
      if (!store.isAdmin(token)) throw new ShopError(401, 'Connecte-toi à l’espace de gestion.');
      if (method === 'POST' && pathname === '/api/gestion/deconnexion') {
        await jsonBody(request);
        store.logOut(token);
        response.setHeader('Set-Cookie', cookie('', 0));
        return respond(response, 200, { ok: true });
      }
      if (method === 'GET' && pathname === '/api/gestion/tableau') {
        return respond(response, 200, { products: store.products(true), orders: store.orders() });
      }
      if (method === 'POST' && pathname === '/api/gestion/produits') {
        return respond(response, 201, { id: store.saveProduct(await jsonBody(request)) });
      }
      const product = pathname.match(/^\/api\/gestion\/produits\/([a-z\d-]+)$/)?.[1];
      if (method === 'PATCH' && product) {
        return respond(response, 200, { id: store.updateProduct(product, await jsonBody(request)) });
      }
      const order = pathname.match(/^\/api\/gestion\/commandes\/(YS-[A-F\d]{12})$/)?.[1];
      if (method === 'PATCH' && order) {
        const { status } = await jsonBody(request);
        return respond(response, 200, store.updateOrder(order, status));
      }
      throw new ShopError(404, 'Page introuvable.');
    } catch (error) {
      if (!(error instanceof ShopError)) console.error(error.message);
      respond(response, error instanceof ShopError ? error.status : 500,
        { error: error instanceof ShopError ? error.message : 'Le service est momentanément indisponible.' });
    }
  });
}

if (import.meta.main) {
  const database = new Store(process.env.YASTIK_DATABASE || defaultPath, process.env.YASTIK_SEED !== '0');
  const server = shopServer(database, { secureCookies: process.env.YASTIK_HTTPS === '1' });
  server.listen(Number(process.env.PORT || 4175), process.env.YASTIK_HOST || '127.0.0.1', () => {
    const address = server.address();
    console.log(`Yastik · http://${address.family === 'IPv6' ? `[${address.address}]` : address.address}:${address.port}`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => database.close()));
}
