import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { Store } from './store.js';
import { shopServer } from './server.js';

const customer = { name: 'Client Démo', phone: '70000001', method: 'delivery', address: 'Quartier de démonstration' };

test('une reprise garde la référence et une annulation rétablit le stock', () => {
  const store = new Store(':memory:');
  try {
    const request = { ...customer, requestId: randomUUID(), items: [{ id: 'casque', quantity: 2 }] };
    const first = store.createOrder(request);
    assert.equal(first.total, 50_500);
    assert.equal(store.createOrder(request).reference, first.reference);
    assert.equal(store.products()[0].stock, 10);
    assert.throws(() => store.createOrder({ ...request, requestId: randomUUID(), items: [
      { id: 'gourde', quantity: 1 }, { id: 'casque', quantity: 20 },
    ] }), { status: 409 });
    assert.equal(store.products()[1].stock, 18);
    assert.throws(() => store.updateProduct('casque', { ...store.products()[0], expectedStock: 12, active: true }), { status: 409 });
    store.updateOrder(first.reference, 'canceled');
    assert.equal(store.products()[0].stock, 12);
    assert.throws(() => store.updateOrder(first.reference, 'canceled'), { status: 409 });
    assert.equal(store.products()[0].stock, 12);
  } finally { store.close(); }
});

test('catalogue, commande, suivi et gestion sont accessibles par HTTP', async () => {
  const store = new Store(':memory:');
  const password = `essai-${randomUUID()}`;
  store.setPassword(password);
  const server = shopServer(store);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  function call(path, method = 'GET', body, cookie) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    return fetch(url + path, { method, headers, body: JSON.stringify(body) });
  }
  try {
    for (const file of ['/', '/gestion', '/shop.js', '/gestion.js', '/produits.png']) {
      assert.equal((await call(file, 'HEAD')).status, 200, file);
    }
    const products = await (await call('/api/catalogue')).json();
    assert.equal(products.products.length, 6);
    const request = { ...customer, requestId: randomUUID(), items: [{ id: 'gourde', quantity: 1 }] };
    const response = await call('/api/commandes', 'POST', request);
    assert.equal(response.status, 201);
    const order = await response.json();
    assert.equal(order.phone, undefined);
    assert.equal((await call('/api/suivi', 'POST', { reference: order.reference, phone: '70000002' })).status, 404);
    const track = await call('/api/suivi', 'POST', { reference: order.reference, phone: '+226 70 00 00 01' });
    assert.equal((await track.json()).status, 'pending');
    assert.equal((await call('/api/gestion/tableau')).status, 401);
    const login = await call('/api/gestion/connexion', 'POST', { password });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const dashboard = await call('/api/gestion/tableau', 'GET', undefined, cookie);
    assert.equal((await dashboard.json()).orders[0].reference, order.reference);
    const product = await call('/api/gestion/produits', 'POST', { name: 'Produit de test', category: 'Tech',
      price: 500, stock: 3, image: 'casque.webp', description: 'Fiche fictive', active: true }, cookie);
    assert.equal(product.status, 201);
    const change = await call(`/api/gestion/commandes/${order.reference}`, 'PATCH', { status: 'confirmed' }, cookie);
    assert.equal((await change.json()).status, 'confirmed');
    assert.equal((await call('/api/gestion/deconnexion', 'POST', {}, cookie)).status, 200);
    assert.equal((await call('/api/gestion/tableau', 'GET', undefined, cookie)).status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
  }
});
