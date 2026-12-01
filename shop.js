import { methods, statuses } from './catalog.js';
import { api, escape, hookDialogs, photoClass, price } from './client.js';

const $ = id => document.getElementById(id);
const products = $('products');
const checkout = $('checkout');
const trackingForm = $('tracking-form');
const basketKey = 'yastik-basket';
let catalogue = [];
let fee = 0;
let category = 'Tous';
let basket = readBasket();
let orderDraft;
let submitting = false;
let toastTimer;

function readBasket() {
  try {
    const entries = JSON.parse(localStorage.getItem(basketKey) || '[]');
    return new Map(entries.filter(([id, quantity]) => typeof id === 'string' &&
      Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 20));
  } catch {
    return new Map();
  }
}

function saveBasket() {
  try { localStorage.setItem(basketKey, JSON.stringify([...basket])); } catch { /* Private browser mode. */ }
  $('cart-count').textContent = [...basket.values()].reduce((total, count) => total + count, 0);
}

function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2200);
}

function searchKey(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

function renderProducts() {
  const query = searchKey($('search').value);
  const matches = catalogue.filter(item => (category === 'Tous' || item.category === category) &&
    searchKey(`${item.name} ${item.category} ${item.description}`).includes(query));
  $('result-count').textContent = `${matches.length} produit${matches.length === 1 ? '' : 's'}`;
  products.innerHTML = matches.map(item => `
    <article class="product">
      <button type="button" class="product-visual" data-detail="${item.id}" aria-label="Voir ${escape(item.name)}">
        <div class="photo ${photoClass(item.image)}"></div>
      </button>
      <div class="product-info"><p class="minor">${escape(item.category)}</p><h3>${escape(item.name)}</h3>
        <div class="product-bottom"><strong>${price(item.price)}</strong>
          <button type="button" class="button secondary" data-add="${item.id}" aria-label="Ajouter ${escape(item.name)}" ${item.stock ? '' : 'disabled'}>${item.stock ? 'Ajouter' : 'Épuisé'}</button>
        </div>
      </div>
    </article>`).join('') || '<p>Aucun produit ne correspond à ta recherche.</p>';
}

async function loadCatalogue() {
  const data = await api('/catalogue');
  catalogue = data.products;
  fee = data.deliveryFee;
  const categories = ['Tous', ...data.categories];
  $('categories').replaceChildren(...categories.map(name => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pill';
    button.textContent = name;
    button.setAttribute('aria-pressed', String(name === category));
    button.addEventListener('click', () => {
      category = name;
      for (const pill of $('categories').children) pill.setAttribute('aria-pressed', String(pill === button));
      renderProducts();
    });
    return button;
  }));
  renderProducts();
}

function add(id, difference) {
  if (submitting) return;
  const item = catalogue.find(product => product.id === id);
  const quantity = (basket.get(id) || 0) + difference;
  if (difference > 0 && (quantity > Math.min(item?.stock || 0, 20) || (!basket.has(id) && basket.size >= 25))) {
    notify('Quantité maximale atteinte pour ce panier.');
    return;
  }
  if (quantity > 0) basket.set(id, quantity);
  else basket.delete(id);
  saveBasket();
  if ($('cart').open) renderCart();
  else if (item) notify(`${item.name} ajouté au panier.`);
}

function renderDetail(id) {
  const item = catalogue.find(product => product.id === id);
  if (!item) return;
  $('detail-content').innerHTML = `
    <div class="dialog-head"><h2 id="detail-title">${escape(item.name)}</h2><button class="close" type="button" data-close aria-label="Fermer">×</button></div>
    <div class="photo dialog-product ${photoClass(item.image)}" role="img" aria-label="${escape(item.name)}"></div>
    <p>${escape(item.description)}</p><strong>${price(item.price)}</strong>
    <button class="button primary" type="button" data-add="${item.id}" ${item.stock ? '' : 'disabled'}>${item.stock ? 'Ajouter au panier' : 'Épuisé'}</button>`;
  $('detail').showModal();
}

function linesInBasket() {
  return [...basket].map(([id, quantity]) => ({ id, quantity, item: catalogue.find(product => product.id === id) }));
}

function renderCart() {
  const lines = linesInBasket();
  const available = line => line.item && line.item.stock >= line.quantity;
  const valid = lines.length > 0 && lines.every(available);
  $('cart-items').innerHTML = lines.map(line => `
    <div class="cart-line"><div><strong>${escape(line.item?.name ?? 'Article indisponible')}</strong><p class="minor">${available(line) ? price(line.item.price * line.quantity) : 'Ajuste la quantité pour continuer'}</p></div>
      <div class="quantity"><button type="button" data-minus="${escape(line.id)}" aria-label="Retirer une unité">−</button>
        <span>${line.quantity}</span><button type="button" data-add="${escape(line.id)}" aria-label="Ajouter une unité" ${line.quantity >= Math.min(line.item?.stock || 0, 20) ? 'disabled' : ''}>+</button></div></div>`).join('') || '<p>Ton panier est vide.</p>';
  checkout.hidden = !valid;
  $('confirmation').hidden = true;
  const delivery = checkout.elements.method.value === 'delivery';
  $('address-field').hidden = !delivery;
  checkout.elements.address.required = delivery;
  if (valid) {
    const subtotal = lines.reduce((sum, line) => sum + line.item.price * line.quantity, 0);
    $('totals').innerHTML = `<p><span>Articles</span><span>${price(subtotal)}</span></p>
      <p><span>Frais de livraison</span><span>${price(delivery ? fee : 0)}</span></p>
      <p><strong>Total</strong><strong>${price(subtotal + (delivery ? fee : 0))}</strong></p>`;
  }
}

function resultMarkup(order) {
  return `<div class="order-result"><h3>${escape(statuses[order.status])}</h3><p>Référence <strong>${escape(order.reference)}</strong></p>
    <p>${escape(methods[order.method])} · ${price(order.total)}</p></div>`;
}

checkout.addEventListener('submit', async event => {
  event.preventDefault();
  if (submitting) return;
  const values = Object.fromEntries(new FormData(checkout));
  values.items = [...basket].map(([id, quantity]) => ({ id, quantity }));
  const draft = JSON.stringify(values);
  if (draft !== orderDraft?.draft) orderDraft = { draft, id: crypto.randomUUID() };
  const button = checkout.querySelector('button[type=submit]');
  $('checkout-message').textContent = '';
  submitting = true;
  button.disabled = true;
  try {
    const order = await api('/commandes', 'POST', { ...values, requestId: orderDraft.id });
    trackingForm.elements.reference.value = order.reference;
    trackingForm.elements.phone.value = values.phone;
    basket.clear();
    orderDraft = undefined;
    saveBasket();
    checkout.reset();
    renderCart();
    $('cart-items').replaceChildren();
    $('confirmation').innerHTML = `${resultMarkup(order)}<p class="minor">Garde cette référence pour consulter le statut de ta commande.</p>`;
    $('confirmation').hidden = false;
    loadCatalogue().catch(() => {});
  } catch (error) {
    $('checkout-message').textContent = error.message;
    if (error.status === 409) {
      await loadCatalogue().then(renderCart).catch(() => {});
      if (checkout.hidden) notify(error.message);
    }
  } finally {
    submitting = false;
    button.disabled = false;
  }
});

trackingForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = trackingForm.querySelector('button');
  button.disabled = true;
  try {
    const order = await api('/suivi', 'POST', Object.fromEntries(new FormData(trackingForm)));
    $('tracking-result').innerHTML = resultMarkup(order);
  } catch (error) {
    $('tracking-result').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { open, detail, add: item, minus } = button.dataset;
  if (open === 'cart') renderCart();
  if (open) $(open).showModal();
  if (detail) renderDetail(detail);
  if (item) add(item, 1);
  if (minus) add(minus, -1);
});
$('search').addEventListener('input', renderProducts);
checkout.elements.method.addEventListener('change', renderCart);
hookDialogs();
saveBasket();
loadCatalogue().catch(error => { products.textContent = `Catalogue indisponible. ${error.message}`; });
