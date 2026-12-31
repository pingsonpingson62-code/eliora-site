const productGrid = document.querySelector("#product-grid");
const filterContainer = document.querySelector("#category-filters");
const searchInput = document.querySelector("#search");
const resultCount = document.querySelector("#result-count");
const formatPrice = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
let products = [];
let selectedCategory = "";

function renderFilters() {
  const categories = ["Toutes", ...new Set(products.map(product => product.category))];
  filterContainer.innerHTML = categories.map(category => {
    const value = category === "Toutes" ? "" : category;
    const selected = value === selectedCategory ? " active" : "";
    return `<button class="filter-button${selected}" type="button" data-category="${escapeAttribute(value)}">${escapeHtml(category)}</button>`;
  }).join("");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character]));
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function renderProducts() {
  const query = searchInput.value.trim().toLocaleLowerCase("fr");
  const visible = products.filter(product => {
    const matchesCategory = !selectedCategory || product.category === selectedCategory;
    const searchable = `${product.name} ${product.description} ${product.category}`.toLocaleLowerCase("fr");
    return matchesCategory && searchable.includes(query);
  });
  resultCount.textContent = `${visible.length} ${visible.length > 1 ? "objets" : "objet"}`;
  productGrid.innerHTML = visible.length
    ? visible.map(product => `
      <article class="product-card">
        <div class="product-image"><img src="${escapeAttribute(product.image_url)}" alt="${escapeHtml(product.name)}" loading="lazy"></div>
        <div class="product-info">
          <div><p class="product-category">${escapeHtml(product.category)}</p><h3>${escapeHtml(product.name)}</h3></div>
          <strong class="product-price">${formatPrice.format(product.price_xof)} FCFA</strong>
        </div>
        <p class="product-description">${escapeHtml(product.description)}</p>
        <button class="add-button" type="button" data-add="${escapeAttribute(product.name)}">Ajouter au panier</button>
      </article>`).join("")
    : '<p class="empty-state">Aucun objet ne correspond à cette recherche.</p>';
}

filterContainer.addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  selectedCategory = button.dataset.category;
  renderFilters();
  renderProducts();
});

searchInput.addEventListener("input", renderProducts);

fetch("products.json")
  .then(response => {
    if (!response.ok) throw new Error("Le catalogue est momentanément indisponible.");
    return response.json();
  })
  .then(data => {
    if (!Array.isArray(data)) throw new Error("Le catalogue est momentanément indisponible.");
    products = data;
    renderFilters();
    renderProducts();
    document.dispatchEvent(new CustomEvent("catalogue", { detail: data }));
  })
  .catch(() => {
    resultCount.textContent = "Catalogue indisponible";
    productGrid.innerHTML = '<p class="empty-state">Impossible de charger la collection pour le moment.</p>';
  });
