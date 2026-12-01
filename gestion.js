import { catalog, categories, methods, statuses } from './catalog.js';
import { api, escape, hookDialogs, price } from './client.js';

const $ = id => document.getElementById(id);
const dashboard = $('dashboard');
const notice = $('admin-notice');
const form = $('product-form');
const dialog = $('product-dialog');
let inventory = [];
let editing;

function option(value, label) { return `<option value="${escape(value)}">${escape(label)}</option>`; }

function connected(active) {
  dashboard.hidden = !active;
  $('logout').hidden = !active;
  $('login-panel').hidden = active;
  if (!active) {
    inventory = [];
    $('orders').replaceChildren();
    $('admin-products').replaceChildren();
  }
}

function showError(error) {
  if (error.status === 401) connected(false);
  notice.textContent = error.message;
}

function orderMarkup(order) {
  const items = order.lines.map(line => `<li>${line.quantity} × ${escape(line.name)} · ${price(line.price)}</li>`).join('');
  const actions = order.availableStatuses.map(value => option(value, statuses[value])).join('');
  const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(order.created));
  return `<article class="admin-row"><div><p><strong>${escape(order.reference)}</strong> · ${escape(statuses[order.status])} · ${price(order.total)}</p>
    <p class="minor">${escape(date)} · ${escape(order.name)} · ${escape(order.phone)}</p>
    <p>${escape(methods[order.method])}${order.address ? ` · ${escape(order.address)}` : ''}</p><ul class="order-items">${items}</ul></div>
    ${actions ? `<form data-order="${order.reference}"><label>Nouveau statut<select name="status" required><option value="">Choisir</option>${actions}</select></label><button class="button secondary">Appliquer</button></form>` : ''}
    </article>`;
}

async function refresh() {
  const data = await api('/gestion/tableau');
  inventory = data.products;
  $('orders').innerHTML = data.orders.map(orderMarkup).join('') || '<p>Aucune commande reçue.</p>';
  $('admin-products').innerHTML = inventory.map(item => `<article class="admin-row"><div>
    <p><strong>${escape(item.name)}</strong> · ${price(item.price)}</p>
    <p class="minor">${escape(item.category)} · ${item.stock} en stock · ${item.active ? 'Visible' : 'Masqué'}</p></div>
    <button class="button secondary" type="button" data-edit="${item.id}">Modifier</button></article>`).join('') || '<p>Catalogue vide.</p>';
  connected(true);
}

function showProduct(item) {
  editing = item;
  form.reset();
  $('product-notice').textContent = '';
  $('product-form-title').textContent = item ? 'Modifier le produit' : 'Ajouter un produit';
  for (const field of ['name', 'category', 'image', 'price', 'stock', 'description']) {
    if (item) form.elements[field].value = item[field];
  }
  form.elements.active.checked = !item || Boolean(item.active);
  dialog.showModal();
}

$('login').addEventListener('submit', async event => {
  event.preventDefault();
  const login = event.currentTarget;
  const button = login.querySelector('button');
  button.disabled = true;
  notice.textContent = '';
  try {
    await api('/gestion/connexion', 'POST', { password: login.elements.password.value });
    login.reset();
    await refresh();
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
});

$('logout').addEventListener('click', async () => {
  try {
    await api('/gestion/deconnexion', 'POST', {});
    connected(false);
    notice.textContent = '';
  } catch (error) { showError(error); }
});

$('orders').addEventListener('submit', async event => {
  event.preventDefault();
  const row = event.target;
  const button = row.querySelector('button');
  button.disabled = true;
  notice.textContent = '';
  try {
    await api(`/gestion/commandes/${row.dataset.order}`, 'PATCH', { status: row.elements.status.value });
    await refresh();
  } catch (error) { showError(error); }
  finally { button.disabled = false; }
});

$('admin-products').addEventListener('click', event => {
  const button = event.target.closest('[data-edit]');
  if (button) showProduct(inventory.find(item => item.id === button.dataset.edit));
});
$('new-product').addEventListener('click', () => showProduct());

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  const body = Object.fromEntries(new FormData(form));
  body.price = Number(body.price);
  body.stock = Number(body.stock);
  body.active = form.elements.active.checked;
  if (editing) body.expectedStock = editing.stock;
  const path = `/gestion/produits${editing ? `/${editing.id}` : ''}`;
  $('product-notice').textContent = '';
  try {
    await api(path, editing ? 'PATCH' : 'POST', body);
    dialog.close();
    await refresh();
  } catch (error) {
    if (error.status === 401 || !dialog.open) {
      dialog.close();
      showError(error);
    } else {
      $('product-notice').textContent = error.message;
      if (error.status === 409) await refresh().catch(showError);
    }
  } finally { button.disabled = false; }
});

form.elements.category.innerHTML = categories.map(name => option(name, name)).join('');
form.elements.image.innerHTML = catalog.map(item => option(item.image, item.name)).join('');
hookDialogs();
refresh().catch(error => { if (error.status !== 401) showError(error); });
