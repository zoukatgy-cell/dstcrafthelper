/* CraftBook DST — логика приложения */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const RECIPE_BY_ID = new Map(RECIPES.map((r) => [r.id, r]));
  const CATEGORY_LIST = Object.entries(CATEGORIES).sort((a, b) => a[1].order - b[1].order);
  const RES_CATEGORIES = {
    flora:    { name: 'Растительность', icon: '🌿', img: 'twigs',        order: 1 },
    mineral:  { name: 'Минералы',       icon: '🪨', img: 'rocks',        order: 2 },
    animal:   { name: 'Животные',       icon: '🐾', img: 'beefalowool',  order: 3 },
    monster:  { name: 'Монстры',        icon: '💀', img: 'silk',         order: 4 },
    magic:    { name: 'Магия',          icon: '🔮', img: 'nightmarefuel', order: 5 },
    material: { name: 'Материалы',      icon: '📦', img: 'boards',       order: 6 },
    food:     { name: 'Еда',            icon: '🍖', img: 'carrot',       order: 7 },
    ocean:    { name: 'Океан',          icon: '🌊', img: 'kelp',         order: 8 },
    event:    { name: 'События',        icon: '🎉', img: 'carnival_prizeticket', order: 9 },
  };
  const RES_CATEGORY_LIST = Object.entries(RES_CATEGORIES).sort((a, b) => a[1].order - b[1].order);
  const VIEWS = ['recipes', 'resources', 'planner', 'guides'];
  const STORAGE_KEY = 'craftbook-dst-v1';
  const SOUND_KEY = 'craftbook-dst-sound';

  /* Поисковые индексы считаются один раз при загрузке, а не на каждый ввод. */
  const RECIPE_SEARCH = RECIPES.map((r) => ({
    rec: r,
    hay: [
      r.name, r.en, r.note, CATEGORIES[r.cat]?.name,
      ...Object.keys(r.ingredients).flatMap((k) => {
        const src = RESOURCES[k] || { name: k, en: k };
        return [src.name, src.en];
      }),
    ].join(' ').toLowerCase(),
  }));

  const RESOURCE_SEARCH = Object.entries(RESOURCES).map(([key, r]) => ({
    key,
    r,
    hay: [r.name, r.en, r.where, RES_CATEGORIES[r.cat]?.name, key].join(' ').toLowerCase(),
  }));

  const PRESETS = {
    starter: {
      name: 'Стартовый набор',
      icon: '🌅',
      img: 'campfire',
      hint: 'Всё для первых дней на новой карте',
      items: ['axe', 'pickaxe', 'torch', 'campfire', 'researchlab', 'backpack', 'spear', 'armorwood', 'cookpot', 'treasurechest', 'firepit', 'strawhat'],
    },
    winter: {
      name: 'Зимовка',
      icon: '❄️',
      img: 'winterhat',
      hint: 'Пережить первую зиму без потерь',
      items: ['winterhat', 'heatrock', 'firepit', 'icebox', 'meatrack', 'tent', 'beefalohat'],
    },
    fight: {
      name: 'Боевой набор',
      icon: '⚔️',
      img: 'spear',
      hint: 'Против гончих и боссов',
      items: ['spear', 'armorwood', 'footballhat', 'trap_teeth', 'healingsalve', 'panflute'],
    },
  };

  const state = {
    view: 'recipes',
    recipeSearch: '',
    recipeCat: 'all',
    recipeStation: 'all',
    resSearch: '',
    resCat: 'all',
    plan: {},
    checked: {},
    expand: true,
    favorites: [],
    favOnly: false,
  };

  let modalState = null;
  let lastFocus = null;
  let toastTimer = null;
  let navAudio = null;
  let soundOn = true;

  /* Уважаем настройки системы и не запускаем тяжёлые эффекты на тач-экранах. */
  const REDUCE_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Сбрасываем кэш старых иконок при работе через сервер (file:// не трогаем). */
  const ICON_V = location.protocol === 'file:' ? '' : '?v=2';

  /* ── Хранилище ───────────────────────────────────────────────────── */
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && typeof data === 'object') {
        if (data.plan && typeof data.plan === 'object') {
          for (const [id, qty] of Object.entries(data.plan)) {
            const rec = RECIPE_BY_ID.get(id);
            const n = Number(qty);
            if (rec && Number.isFinite(n) && n > 0) state.plan[id] = n;
          }
        }
        if (data.checked && typeof data.checked === 'object') {
          for (const [key, val] of Object.entries(data.checked)) {
            if (val) state.checked[key] = true;
          }
        }
        if (Array.isArray(data.favorites)) {
          for (const id of data.favorites) {
            if (RECIPE_BY_ID.has(id) && !state.favorites.includes(id)) state.favorites.push(id);
          }
        }
        if (typeof data.expand === 'boolean') state.expand = data.expand;
      }
    } catch (_) {
      /* повреждённое хранилище просто игнорируем */
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        plan: state.plan,
        checked: state.checked,
        expand: state.expand,
        favorites: state.favorites,
      }));
    } catch (_) {
      /* приватный режим — работаем без сохранения */
    }
  }

  /* ── Утилиты ─────────────────────────────────────────────────────── */
  const esc = (str) => String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const resource = (key) => RESOURCES[key] || {
    name: key, icon: '❔', cat: 'material', where: 'Нет описания.', tool: '—', renew: false, en: key,
  };

  const station = (key) => STATIONS[key] || STATIONS.none;

  /* Игровая иконка предмета с эмодзи-запасным вариантом. */
  function itemIcon(key, emoji, className = '') {
    if (!key && !emoji) return '';
    const fallback = `<span class="item-icon-fallback" aria-hidden="true">${emoji}</span>`;
    const img = key
      ? `<img src="img/items/${esc(key)}.png${ICON_V}" alt="" width="64" height="64" loading="lazy" decoding="async"
           onload="this.previousElementSibling.hidden = true" onerror="this.remove()">`
      : '';
    return `<span class="item-icon ${className}" aria-hidden="true">${fallback}${img}</span>`;
  }

  /* Звёздочка избранного — локальный SVG. */
  const FAV_STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.3l6.1-.7L12 3Z" fill="currentColor"/></svg>';

  function favButton(id, extraClass = '') {
    const fav = state.favorites.includes(id);
    const label = fav ? 'Убрать из избранного' : 'В избранное';
    return `<button type="button" class="fav-btn${extraClass ? ` ${extraClass}` : ''}${fav ? ' is-fav' : ''}" data-fav="${id}" aria-pressed="${fav}" aria-label="${label}" title="${label}">${FAV_STAR}</button>`;
  }

  /* Переключает избранное, обновляет звёздочки и поднимает карточку наверх. */
  function toggleFavorite(id, source) {
    const rec = RECIPE_BY_ID.get(id);
    if (!rec) return;
    const i = state.favorites.indexOf(id);
    const added = i === -1;
    if (added) state.favorites.push(id);
    else state.favorites.splice(i, 1);
    save();

    for (const btn of $$(`[data-fav="${id}"]`)) {
      btn.classList.toggle('is-fav', added);
      btn.setAttribute('aria-pressed', String(added));
      const label = added ? 'Убрать из избранного' : 'В избранное';
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }

    if (state.favOnly && !added && !state.favorites.length) {
      state.favOnly = false;
      renderCategoryChips();
      renderRecipeGrid(true);
    } else {
      const favChip = $('[data-fav-filter]');
      if (favChip) {
        const counter = favChip.querySelector('span');
        if (counter) counter.textContent = state.favorites.length;
        favChip.classList.toggle('active', state.favOnly);
        favChip.setAttribute('aria-pressed', String(state.favOnly));
      }
      // В обычном списке достаточно переставить одну карточку — она встанет сверху.
      if (state.favOnly) renderRecipeGrid(true);
      else {
        reorderRecipeCard(id);
        // DOM уже соответствует состоянию — фиксируем ключ, чтобы не пересобирать сетку.
        recipesRenderKey = recipeRenderKey();
      }
    }

    if (added) sparkBurst(source, 12, true);
    toast(added ? `«${rec.name}» в избранном — теперь сверху` : `«${rec.name}» убрано из избранного`);
  }

  const planCount = () => Object.keys(state.plan).filter((id) => (state.plan[id] || 0) > 0).length;

  /* Переставляет одну карточку на её место в отсортированном списке
     без перерисовки всей сетки. */
  function reorderRecipeCard(id) {
    const grid = $('#recipeGrid');
    const card = grid?.querySelector(`.recipe-card[data-recipe="${id}"]`);
    if (!card) return;
    const list = filteredRecipes();
    const idx = list.findIndex((r) => r.id === id);
    if (idx === -1) return;
    const nextId = list[idx + 1]?.id;
    const nextEl = nextId ? grid.querySelector(`.recipe-card[data-recipe="${nextId}"]`) : null;
    if (nextEl === card) return;
    grid.insertBefore(card, nextEl);
  }

  function batchesOf(rec, qty) {
    return Math.max(1, Math.round(qty / (rec.out || 1)));
  }

  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ── Подсчёт ресурсов ────────────────────────────────────────────── */
  function computeNeeds() {
    const totals = {};
    const add = (key, qty) => {
      const rec = RECIPE_BY_ID.get(key);
      if (state.expand && rec && rec.out === 1) {
        for (const [ing, count] of Object.entries(rec.ingredients)) add(ing, count * qty);
      } else {
        totals[key] = (totals[key] || 0) + qty;
      }
    };
    for (const [id, qty] of Object.entries(state.plan)) {
      const rec = RECIPE_BY_ID.get(id);
      if (!rec || qty <= 0) continue;
      const batches = batchesOf(rec, qty);
      for (const [ing, count] of Object.entries(rec.ingredients)) add(ing, count * batches);
    }
    // убираем округления с плавающей точкой
    for (const key of Object.keys(totals)) totals[key] = Math.round(totals[key]);
    return totals;
  }

  /* ── Фильтрация ──────────────────────────────────────────────────── */
  function debounce(fn, delay = 110) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  /* Запускает каскадное появление карточек в контейнере. */
  function animateCards(grid) {
    if (!grid) return;
    clearTimeout(grid._enterTimer);
    grid.classList.remove('cards-enter');
    void grid.offsetWidth;
    grid.classList.add('cards-enter');
    grid._enterTimer = setTimeout(() => grid.classList.remove('cards-enter'), 1200);
  }

  /* Тонкая полоса прогресса прокрутки под шапкой. */
  function updateScrollProgress() {
    const bar = $('#scrollProgress');
    if (!bar) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    bar.style.transform = `scaleX(${ratio})`;
  }

  /* Обработчик прокрутки не чаще одного раза за кадр. */
  let scrollRaf = 0;
  function onScrollFrame() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      updateScrollProgress();
    });
  }

  function filteredRecipes() {
    const q = state.recipeSearch.trim().toLowerCase();
    const favSet = new Set(state.favorites);
    return RECIPE_SEARCH
      .filter(({ rec: r, hay }) => {
        if (state.favOnly && !favSet.has(r.id)) return false;
        if (state.recipeCat !== 'all' && r.cat !== state.recipeCat) return false;
        if (state.recipeStation !== 'all' && r.station !== state.recipeStation) return false;
        return !q || hay.includes(q);
      })
      .map(({ rec }) => rec)
      .sort((a, b) => {
        // Избранное всегда сверху, дальше — прежний порядок по категориям.
        const favA = favSet.has(a.id) ? 0 : 1;
        const favB = favSet.has(b.id) ? 0 : 1;
        if (favA !== favB) return favA - favB;
        return (CATEGORIES[a.cat].order - CATEGORIES[b.cat].order) || a.name.localeCompare(b.name, 'ru');
      });
  }

  function filteredResources() {
    const q = state.resSearch.trim().toLowerCase();
    return RESOURCE_SEARCH
      .filter(({ r, hay }) => {
        if (state.resCat !== 'all' && r.cat !== state.resCat) return false;
        return !q || hay.includes(q);
      })
      .map(({ key, r }) => [key, r])
      .sort((a, b) => (RES_CATEGORIES[a[1].cat]?.order || 9) - (RES_CATEGORIES[b[1].cat]?.order || 9)
        || a[1].name.localeCompare(b[1].name, 'ru'));
  }

  /* ── Рендер: рецепты ─────────────────────────────────────────────── */
  function renderCategoryChips() {
    const counts = {};
    for (const r of RECIPES) counts[r.cat] = (counts[r.cat] || 0) + 1;

    const favActive = state.favOnly;
    const favCount = state.favorites.length;
    const favChip = `<button class="chip chip-fav${favActive ? ' active' : ''}" data-fav-filter="${favActive ? 'off' : 'on'}" aria-pressed="${favActive}" aria-label="Показать только избранное">${FAV_STAR} Избранное <span>${favCount}</span></button>`;

    const chips = ['all', ...CATEGORY_LIST.map(([key]) => key)];
    const html = chips.map((key) => {
      const active = state.recipeCat === key;
      if (key === 'all') {
        return `<button class="chip${active ? ' active' : ''}" data-cat="all" aria-pressed="${active}">✨ Все <span>${RECIPES.length}</span></button>`;
      }
      const cat = CATEGORIES[key];
      return `<button class="chip${active ? ' active' : ''}" data-cat="${key}" aria-pressed="${active}">${itemIcon(cat.img, cat.icon, 'chip-ico')} ${cat.name} <span>${counts[key] || 0}</span></button>`;
    });
    html.splice(1, 0, favChip);
    $('#recipeChips').innerHTML = html.join('');
    refreshChipRails();
  }

  function renderStationOptions() {
    const select = $('#stationFilter');
    const used = new Set(RECIPES.map((r) => r.station));
    const groups = [
      ['stations', 'Станции крафта'],
      ['events', 'События и святилища'],
      ['traders', 'Торговцы и обмен'],
    ];
    const options = ['<option value="all">Все станции</option>'];
    if (used.has('none')) options.push('<option value="none">Без станции</option>');
    for (const [group, label] of groups) {
      const items = Object.entries(STATIONS)
        .filter(([key, st]) => key !== 'none' && st.group === group && used.has(key))
        .sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
      if (!items.length) continue;
      options.push(`<optgroup label="${label}">`);
      for (const [key, st] of items) options.push(`<option value="${key}">${st.name}</option>`);
      options.push('</optgroup>');
    }
    select.innerHTML = options.join('');
    select.value = state.recipeStation;
  }

  function recipeCard(r, index = 0) {
    const cat = CATEGORIES[r.cat];
    const st = station(r.station);
    const inPlan = state.plan[r.id] || 0;
    const keys = Object.keys(r.ingredients);
    const shown = keys.slice(0, 3).map((key) => {
      const res = resource(key);
      return `<li>
        ${itemIcon(key, res.icon, 'ing-ico')}
        <span class="ing-label" title="${esc(res.name)}">${esc(res.name)}</span>
        <span class="ing-count">×${r.ingredients[key]}</span>
      </li>`;
    }).join('');
    const rest = keys.length > 3 ? `<li class="ing-more">и ещё ${keys.length - 3}…</li>` : '';
    const ings = keys.length
      ? `<ul class="card-ings">${shown}${rest}</ul>`
      : '<p class="card-free">Свободный крафт — ингредиенты не нужны</p>';

    return `
      <article class="recipe-card" data-recipe="${r.id}" tabindex="0" role="button" aria-haspopup="dialog" style="--i:${Math.min(index, 12)}">
        <div class="card-head">
          ${itemIcon(r.id, r.icon, 'card-icon')}
          <div class="card-title">
            <h3 title="${esc(r.name)}">${esc(r.name)}</h3>
            <span class="cat-mini">${itemIcon(cat.img, cat.icon, 'cat-ico')} ${cat.name}</span>
          </div>
          ${inPlan ? `<span class="in-plan-badge" title="Уже в плане: ${inPlan} шт.">${inPlan}</span>` : ''}
        </div>
        <div class="card-meta">
          <div class="card-station ${r.station}">${itemIcon(st.img, st.icon, 'station-ico')} ${st.short}</div>
          ${r.out > 1 ? `<span class="card-out">×${r.out} за крафт</span>` : ''}
        </div>
        ${ings}
        <div class="card-foot">
          <button class="btn btn-ghost btn-sm" data-add="${r.id}">＋ В план</button>
          <div class="card-foot-right">
            ${favButton(r.id)}
            <span class="card-open" aria-hidden="true">Подробнее →</span>
          </div>
        </div>
      </article>`;
  }

  /* Ключ состояния списка: если он не менялся, сетку можно не пересобирать. */
  let recipesRenderKey = '';
  function recipeRenderKey() {
    return [
      state.recipeSearch.trim().toLowerCase(),
      state.recipeCat,
      state.recipeStation,
      state.favOnly ? '1' : '0',
      state.favorites.join('~'),
    ].join('|');
  }

  /* Отметки «в плане» живут в карточках, но не входят в ключ перерисовки:
     синхронизируем их точечно, чтобы не собирать 800+ карточек заново. */
  let recipesPlanKey = '';
  const planStateKey = () => Object.entries(state.plan).map(([id, qty]) => `${id}:${qty}`).join('|');

  function refreshPlanBadge(id, pop = true) {
    const card = $(`#recipeGrid .recipe-card[data-recipe="${id}"]`);
    const head = card?.querySelector('.card-head');
    if (!head) return;
    recipesPlanKey = planStateKey();
    let badge = head.querySelector('.in-plan-badge');
    const qty = state.plan[id] || 0;
    if (!qty) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'in-plan-badge';
      head.appendChild(badge);
    }
    if (badge.textContent !== String(qty)) badge.textContent = qty;
    badge.title = `Уже в плане: ${qty} шт.`;
    if (pop) {
      badge.classList.remove('pop');
      void badge.offsetWidth;
      badge.classList.add('pop');
    }
  }

  /* Досинхронизирует все бейджи, если план изменили в другом разделе. */
  function syncPlanBadges() {
    recipesPlanKey = planStateKey();
    const grid = $('#recipeGrid');
    if (!grid) return;
    const cards = grid.querySelectorAll('.recipe-card');
    if (!cards.length) return;
    if (!planCount() && !grid.querySelector('.in-plan-badge')) return;
    cards.forEach((card) => {
      const head = card.querySelector('.card-head');
      if (!head) return;
      const qty = state.plan[card.dataset.recipe] || 0;
      let badge = head.querySelector('.in-plan-badge');
      if (!qty) {
        if (badge) badge.remove();
        return;
      }
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'in-plan-badge';
        head.appendChild(badge);
      }
      if (badge.textContent !== String(qty)) badge.textContent = qty;
      badge.title = `Уже в плане: ${qty} шт.`;
    });
  }

  function renderRecipeGrid(animate = false) {
    const grid = $('#recipeGrid');
    const key = recipeRenderKey();
    if (key === recipesRenderKey && grid.childElementCount) {
      // Ничего не изменилось — не тратим кадры на повторную сборку 800+ карточек.
      // План мог поменяться в другом разделе — обновляем только бейджи.
      if (recipesPlanKey !== planStateKey()) syncPlanBadges();
      if (!animate) grid.classList.remove('cards-enter');
      else animateCards(grid);
      return;
    }
    const list = filteredRecipes();
    if (!animate) grid.classList.remove('cards-enter');
    grid.innerHTML = list.map((r, i) => recipeCard(r, i)).join('');
    recipesRenderKey = key;
    recipesPlanKey = planStateKey();
    if (animate) animateCards(grid);
    const empty = $('#recipeEmpty');
    empty.hidden = list.length !== 0;
    if (empty.hidden === false) {
      const title = empty.querySelector('h3');
      const text = empty.querySelector('p');
      if (state.favOnly) {
        title.textContent = 'В избранном пусто';
        text.textContent = 'Нажмите на звёздочку в карточке рецепта, чтобы добавить его сюда.';
      } else {
        title.textContent = 'Ничего не нашлось';
        text.textContent = 'Попробуйте другой запрос или сбросьте фильтры.';
      }
    }
    const q = state.recipeSearch.trim();
    $('#recipeCount').textContent = list.length
      ? `${list.length} ${plural(list.length, 'рецепт', 'рецепта', 'рецептов')}${q ? ` по запросу «${q}»` : ''}`
      : '';
    $('#recipeReset').hidden = !q && state.recipeCat === 'all' && state.recipeStation === 'all' && !state.favOnly;
  }

  /* Ключ состояния списка ресурсов. */
  let resourcesRenderKey = '';
  function resourceRenderKey() {
    return [state.resSearch.trim().toLowerCase(), state.resCat].join('|');
  }

  function renderResourcesGrid(animate = false) {
    const grid = $('#resourceGrid');
    const stateKey = resourceRenderKey();
    if (stateKey === resourcesRenderKey && grid.childElementCount) {
      if (!animate) grid.classList.remove('cards-enter');
      else animateCards(grid);
      return;
    }
    const list = filteredResources();
    if (!animate) grid.classList.remove('cards-enter');
    grid.innerHTML = list.map(([key, r], i) => {
      const cat = RES_CATEGORIES[r.cat] || { name: 'Прочее', icon: '📦' };
      const craftable = RECIPE_BY_ID.has(key);
      return `
        <article class="res-card" data-resource="${key}" tabindex="0" role="button" aria-haspopup="dialog" style="--i:${Math.min(i, 12)}">
          <div class="res-head">
            ${itemIcon(key, r.icon, 'res-icon')}
            <div class="res-title">
              <h3 title="${esc(r.name)}">${esc(r.name)}</h3>
              <span class="cat-mini">${itemIcon(cat.img, cat.icon, 'cat-ico')} ${cat.name}</span>
            </div>
            ${craftable ? '<span class="res-badge">крафт</span>' : ''}
          </div>
          <p class="res-where">${esc(r.where)}</p>
          <div class="res-meta">
            <span class="tag">🔧 ${esc(r.tool)}</span>
            ${r.renew === null ? '' : r.renew
              ? '<span class="tag tag-ok">♻️ возобновляемый</span>'
              : '<span class="tag tag-warn">⛔ не возобновляемый</span>'}
          </div>
        </article>`;
    }).join('');
    resourcesRenderKey = stateKey;
    if (animate) animateCards(grid);
    $('#resourceEmpty').hidden = list.length !== 0;
    const q = state.resSearch.trim();
    $('#resourceCount').textContent = list.length
      ? `${list.length} ${plural(list.length, 'ресурс', 'ресурса', 'ресурсов')}${q ? ` по запросу «${q}»` : ''}`
      : '';
    $('#resourceReset').hidden = !q && state.resCat === 'all';
  }

  function renderResourceChips() {
    const counts = {};
    for (const r of Object.values(RESOURCES)) counts[r.cat] = (counts[r.cat] || 0) + 1;
    const chips = ['all', ...RES_CATEGORY_LIST.map(([key]) => key)];
    $('#resourceChips').innerHTML = chips.map((key) => {
      const active = state.resCat === key;
      if (key === 'all') {
        return `<button class="chip${active ? ' active' : ''}" data-res-cat="all" aria-pressed="${active}">✨ Все <span>${Object.keys(RESOURCES).length}</span></button>`;
      }
      const cat = RES_CATEGORIES[key];
      return `<button class="chip${active ? ' active' : ''}" data-res-cat="${key}" aria-pressed="${active}">${itemIcon(cat.img, cat.icon, 'chip-ico')} ${cat.name} <span>${counts[key] || 0}</span></button>`;
    }).join('');
    refreshChipRails();
  }

  function plural(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
    return many;
  }

  /* ── Прокрутка категорий ─────────────────────────────────────────── */
  function setupChipRail(rail) {
    const scroller = rail.querySelector('.chips');
    const prev = rail.querySelector('[data-chips-prev]');
    const next = rail.querySelector('[data-chips-next]');
    if (!scroller || !prev || !next) return;

    const update = () => {
      const max = scroller.scrollWidth - scroller.clientWidth;
      rail.classList.toggle('is-static', max <= 1);
      prev.disabled = scroller.scrollLeft <= 1;
      next.disabled = scroller.scrollLeft >= max - 1;
    };
    rail._update = update;

    const scrollPage = (dir) => {
      scroller.scrollBy({ left: dir * Math.max(200, scroller.clientWidth * 0.75), behavior: 'smooth' });
    };
    prev.addEventListener('click', () => scrollPage(-1));
    next.addEventListener('click', () => scrollPage(1));
    scroller.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });

    /* Колесо мыши листает категории по горизонтали. */
    scroller.addEventListener('wheel', (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const max = scroller.scrollWidth - scroller.clientWidth;
      if (max <= 0) return;
      const target = Math.max(0, Math.min(max, scroller.scrollLeft + event.deltaY));
      if (target === scroller.scrollLeft) return;
      event.preventDefault();
      scroller.scrollLeft = target;
    }, { passive: false });

    /* Перетаскивание мышью и пальцем, чтобы лента не «залипала». */
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startScroll = 0;

    scroller.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      dragging = true;
      moved = false;
      startX = event.clientX;
      startScroll = scroller.scrollLeft;
    });
    scroller.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const dx = event.clientX - startX;
      if (!moved && Math.abs(dx) < 5) return;
      moved = true;
      scroller.classList.add('dragging');
      scroller.scrollLeft = startScroll - dx;
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      scroller.classList.remove('dragging');
    };
    scroller.addEventListener('pointerup', stopDrag);
    scroller.addEventListener('pointercancel', stopDrag);
    scroller.addEventListener('pointerleave', stopDrag);
    scroller.addEventListener('click', (event) => {
      if (!moved) return;
      event.preventDefault();
      event.stopPropagation();
      moved = false;
    }, true);

    update();
  }

  function setupChipRails() {
    $$('.chips-rail').forEach(setupChipRail);
  }

  function refreshChipRails() {
    $$('.chips-rail').forEach((rail) => rail._update?.());
  }

  function resetRecipeFilters() {
    state.recipeSearch = '';
    state.recipeCat = 'all';
    state.recipeStation = 'all';
    state.favOnly = false;
    $('#recipeSearch').value = '';
    $('#stationFilter').value = 'all';
    renderCategoryChips();
    renderRecipeGrid(true);
    refreshChipRails();
  }

  function resetResourceFilters() {
    state.resSearch = '';
    state.resCat = 'all';
    $('#resourceSearch').value = '';
    renderResourceChips();
    renderResourcesGrid(true);
    refreshChipRails();
  }

  /* ── Рендер: план ────────────────────────────────────────────────── */
  function renderPlanner() {
    renderBadge();

    const needs = computeNeeds();
    const entries = Object.entries(needs).filter(([, qty]) => qty > 0);
    const checkedCount = entries.filter(([key]) => state.checked[key]).length;
    const pct = entries.length ? Math.round((checkedCount / entries.length) * 100) : 0;

    const planEntries = Object.entries(state.plan)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ rec: RECIPE_BY_ID.get(id), qty }))
      .filter((x) => x.rec)
      .sort((a, b) => (CATEGORIES[a.rec.cat].order - CATEGORIES[b.rec.cat].order) || a.rec.name.localeCompare(b.rec.name, 'ru'));

    const planHTML = planEntries.map(({ rec, qty }) => {
      const st = station(rec.station);
      const batches = batchesOf(rec, qty);
      return `
        <div class="plan-item">
          ${itemIcon(rec.id, rec.icon, 'pi-icon')}
          <div class="pi-main">
            <div class="pi-name">${esc(rec.name)}</div>
            <div class="pi-meta">${itemIcon(st.img, st.icon, 'inline-ico')} ${st.short}${batches > 1 ? ` · ${batches} ${plural(batches, 'крафт', 'крафта', 'крафтов')}` : ''}</div>
          </div>
          <div class="stepper">
            <button type="button" data-plan-dec="${rec.id}" aria-label="Меньше ${esc(rec.name)}">−</button>
            <span>${qty}</span>
            <button type="button" data-plan-inc="${rec.id}" aria-label="Больше ${esc(rec.name)}">+</button>
          </div>
          <button type="button" class="icon-btn" data-plan-remove="${rec.id}" aria-label="Убрать ${esc(rec.name)}">✕</button>
        </div>`;
    }).join('');

    const grouped = {};
    for (const [key, qty] of entries) {
      const r = resource(key);
      (grouped[r.cat] ||= []).push([key, qty]);
    }
    const resHTML = RES_CATEGORY_LIST
      .filter(([cat]) => grouped[cat]?.length)
      .map(([cat, meta]) => {
        const rows = grouped[cat]
          .sort((a, b) => resource(a[0]).name.localeCompare(resource(b[0]).name, 'ru'))
          .map(([key, qty]) => {
            const r = resource(key);
            const checked = !!state.checked[key];
            return `
              <label class="need-row${checked ? ' done' : ''}">
                <input type="checkbox" data-check="${key}" ${checked ? 'checked' : ''}>
                ${itemIcon(key, r.icon, 'need-icon')}
                <span class="need-name">${esc(r.name)}</span>
                <span class="need-qty">×${qty}</span>
              </label>`;
          }).join('');
        return `<div class="need-group"><h4>${itemIcon(meta.img, meta.icon, 'group-ico')} ${meta.name}</h4>${rows}</div>`;
      }).join('');

    const empty = planEntries.length === 0;
    const body = empty ? `
      <div class="planner-empty">
        <div class="pe-icon" aria-hidden="true">${itemIcon('backpack', '🧺', 'empty-ico')}</div>
        <h3>План пока пуст</h3>
        <p>Добавляйте рецепты из каталога — здесь появится список крафтов и точный чек-лист ресурсов.</p>
        <div class="presets">
          ${Object.entries(PRESETS).map(([key, p]) => `
            <button type="button" class="preset" data-preset="${key}">
              ${itemIcon(p.img, p.icon, 'preset-ico')}
              <strong>${p.name}</strong>
              <small>${p.hint}</small>
            </button>`).join('')}
        </div>
      </div>` : `
      <div class="plan-summary" aria-label="Сводка плана">
        <div><b>${planEntries.length}</b><span>${plural(planEntries.length, 'рецепт', 'рецепта', 'рецептов')}</span></div>
        <div><b>${entries.length}</b><span>${plural(entries.length, 'ресурс', 'ресурса', 'ресурсов')}</span></div>
        <div><b>${pct}%</b><span>собрано</span></div>
      </div>
      <div class="planner-grid">
        <section class="panel">
          <div class="panel-head">
            <h3>Что крафтим <span class="muted">(${planEntries.length})</span></h3>
            <button type="button" class="btn btn-ghost btn-sm" id="planClear">Очистить</button>
          </div>
          <div class="plan-list">${planHTML}</div>
          <div class="panel-foot">
            <button type="button" class="btn btn-ghost btn-sm" data-preset="starter">${itemIcon('campfire', '🌅', 'btn-ico')} Стартовый набор</button>
            <button type="button" class="btn btn-ghost btn-sm" data-preset="winter">${itemIcon('winterhat', '❄️', 'btn-ico')} Зимовка</button>
            <button type="button" class="btn btn-ghost btn-sm" data-preset="fight">${itemIcon('spear', '⚔️', 'btn-ico')} Бой</button>
          </div>
        </section>

        <section class="panel needs-panel">
          <div class="panel-head">
            <h3>Ресурсы</h3>
            <span class="muted">${entries.length} ${plural(entries.length, 'позиция', 'позиции', 'позиций')}</span>
          </div>
          <label class="switch">
            <input type="checkbox" id="expandToggle" ${state.expand ? 'checked' : ''}>
            <span class="switch-track" aria-hidden="true"><span></span></span>
            <span class="switch-text">Разворачивать материалы<small>Доски, верёвки и прочее считаются как базовые ресурсы</small></span>
          </label>
          <div class="progress-wrap">
            <div class="progress"><span style="width:${pct}%"></span></div>
            <p class="progress-label">Собрано <b>${checkedCount}</b> из ${entries.length} · ${pct}%</p>
          </div>
          <div class="needs">${resHTML}</div>
          <div class="needs-actions">
            <button type="button" class="btn btn-primary btn-sm" id="copyPlan">📋 Скопировать</button>
            <button type="button" class="btn btn-ghost btn-sm" id="downloadPlan">⬇️ Скачать .txt</button>
            ${checkedCount ? '<button type="button" class="btn btn-ghost btn-sm" id="clearChecks">↺ Снять отметки</button>' : ''}
          </div>
        </section>
      </div>`;

    $('#plannerBody').innerHTML = body;
  }

  /* Перерисовка плана без потери позиции в чек-листе и фокуса. */
  function renderPlannerKeepPosition(focusSelector) {
    const needs = $('.needs');
    const scrollTop = needs ? needs.scrollTop : 0;
    renderPlanner();
    const nextNeeds = $('.needs');
    if (nextNeeds) nextNeeds.scrollTop = scrollTop;
    if (focusSelector) {
      const target = $(focusSelector);
      if (target) target.focus({ preventScroll: true });
    }
  }

  /* ── Модальные окна ──────────────────────────────────────────────── */
  function openModal(html, keepLastFocus = false) {
    if (!keepLastFocus) lastFocus = document.activeElement;
    const root = $('#modalRoot');
    root.innerHTML = `<div class="modal-overlay${keepLastFocus ? ' no-anim' : ''}" data-close="1"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
    root.hidden = false;
    document.body.classList.add('locked');
    const focusTarget = root.querySelector('[data-autofocus]') || root.querySelector('button');
    if (focusTarget) focusTarget.focus();
  }

  function closeModal() {
    const root = $('#modalRoot');
    if (root.hidden || !root.firstElementChild) {
      root.hidden = true;
      root.innerHTML = '';
      document.body.classList.remove('locked');
      modalState = null;
      return;
    }
    const overlay = root.firstElementChild;
    if (overlay.classList.contains('is-closing')) return;
    overlay.classList.add('is-closing');

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      // Если за время анимации успели открыть другое окно — не трогаем его.
      if (root.firstElementChild !== overlay) return;
      root.hidden = true;
      root.innerHTML = '';
      document.body.classList.remove('locked');
      modalState = null;
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    };
    const fallback = setTimeout(finish, 220);
    overlay.addEventListener('animationend', (event) => {
      if (event.target === overlay || event.target === overlay.firstElementChild) {
        clearTimeout(fallback);
        finish();
      }
    });
  }

  function openRecipeModal(id, qty) {
    const rec = RECIPE_BY_ID.get(id);
    if (!rec) return;
    modalState = {
      type: 'recipe',
      id,
      qty: Math.max(rec.out, qty || state.plan[id] || rec.out),
    };
    renderRecipeModal();
  }

  function renderRecipeModal() {
    const { id, qty } = modalState;
    const rec = RECIPE_BY_ID.get(id);
    const cat = CATEGORIES[rec.cat];
    const st = station(rec.station);
    const batches = batchesOf(rec, qty);
    const inPlan = state.plan[id] || 0;

    const hasIngs = Object.keys(rec.ingredients).length > 0;
    const rows = Object.entries(rec.ingredients).map(([key, count]) => {
      const r = resource(key);
      const total = count * batches;
      return `
        <li class="ing-row">
          ${itemIcon(key, r.icon, 'ing-icon')}
          <span class="ing-info">
            <span class="ing-name">${esc(r.name)}</span>
            <span class="ing-source">${esc(r.where)}</span>
          </span>
          <span class="ing-qty">×${total}${batches > 1 ? `<small>${count} за крафт</small>` : ''}</span>
        </li>`;
    }).join('');

    const noteHTML = rec.note ? `<p class="modal-note">${esc(rec.note)}</p>` : '';
    const reqHTML = rec.requires && rec.requires.length
      ? `<p class="modal-note modal-req">Нужен предмет: ${rec.requires.map((key) => `${itemIcon(key, resource(key).icon, 'inline-ico')} ${esc(resource(key).name)}`).join(', ')}</p>`
      : '';
    const ingsHTML = hasIngs
      ? `<h3 class="modal-subtitle">Ингредиенты${batches > 1 ? ` · ${batches} ${plural(batches, 'крафт', 'крафта', 'крафтов')}` : ''}</h3>
         <ul class="ing-list">${rows}</ul>`
      : '<p class="modal-note muted">Свободный крафт: ингредиенты не требуются.</p>';

    openModal(`
      <button type="button" class="modal-close" data-close="1" aria-label="Закрыть" data-autofocus>✕</button>
      <header class="modal-head">
        ${itemIcon(rec.id, rec.icon, 'modal-icon')}
        <div>
          <h2>${esc(rec.name)}</h2>
          <div class="modal-tags">
            <span class="pill">${itemIcon(cat.img, cat.icon, 'pill-ico')} ${cat.name}</span>
            <span class="pill pill-station ${rec.station}">${itemIcon(st.img, st.icon, 'pill-ico')} ${st.name}</span>
            ${rec.out > 1 ? `<span class="pill">${rec.out} шт. за крафт</span>` : ''}
            ${favButton(rec.id, 'modal-fav')}
          </div>
        </div>
      </header>
      ${noteHTML}
      ${reqHTML}
      ${ingsHTML}
      <div class="modal-buy">
        <div class="stepper stepper-lg">
          <button type="button" data-modal-dec aria-label="Меньше" ${qty <= rec.out ? 'disabled' : ''}>−</button>
          <span>${qty} шт.</span>
          <button type="button" data-modal-inc aria-label="Больше">+</button>
        </div>
        <button type="button" class="btn btn-primary" data-modal-add>＋ Добавить в план</button>
      </div>
      <p class="modal-foot-note">${inPlan ? `В плане уже: <b>${inPlan} шт.</b>` : 'Ещё не добавлено в план.'}</p>
    `, !$('#modalRoot').hidden);
  }

  function openResourceModal(key) {
    const r = resource(key);
    const cat = RES_CATEGORIES[r.cat] || { name: 'Прочее', icon: '📦' };
    const recipe = RECIPE_BY_ID.get(key);
    const usedIn = RECIPES.filter((rec) => Object.prototype.hasOwnProperty.call(rec.ingredients, key));

    modalState = { type: 'resource', key };

    const craftHTML = recipe ? `
      <div class="modal-block">
        <h3 class="modal-subtitle">Как скрафтить</h3>
        <p class="modal-note">${recipe.ingredients && Object.keys(recipe.ingredients).length
          ? Object.entries(recipe.ingredients).map(([k, n]) => `${itemIcon(k, resource(k).icon, 'inline-ico')} ${esc(resource(k).name)} ×${n}`).join(' + ')
          : '—'} <span class="muted">(${station(recipe.station).name})</span></p>
        <p class="modal-link"><button type="button" class="used-chip" data-used="${recipe.id}">${itemIcon(recipe.id, recipe.icon, 'used-ico')} Открыть рецепт →</button></p>
      </div>` : '';

    const usedHTML = usedIn.length ? `
      <div class="modal-block">
        <h3 class="modal-subtitle">Используется в рецептах</h3>
        <div class="used-list">
          ${usedIn.map((rec) => `<button type="button" class="used-chip" data-used="${rec.id}">${itemIcon(rec.id, rec.icon, 'used-ico')} ${esc(rec.name)}</button>`).join('')}
        </div>
      </div>` : '';

    openModal(`
      <button type="button" class="modal-close" data-close="1" aria-label="Закрыть" data-autofocus>✕</button>
      <header class="modal-head">
        ${itemIcon(key, r.icon, 'modal-icon')}
        <div>
          <h2>${esc(r.name)}</h2>
          <div class="modal-tags">
            <span class="pill">${itemIcon(cat.img, cat.icon, 'pill-ico')} ${cat.name}</span>
            ${recipe ? `<span class="pill pill-station ${recipe.station}">${itemIcon(station(recipe.station).img, station(recipe.station).icon, 'pill-ico')} ${station(recipe.station).name}</span>` : ''}
          </div>
        </div>
      </header>
      <div class="res-facts">
        <div><span>Где взять</span><p>${esc(r.where)}</p></div>
        <div><span>Инструмент</span><p>🔧 ${esc(r.tool)}</p></div>
        <div><span>Возобновляемый</span><p>${r.renew === null ? '—' : r.renew ? '♻️ Да' : '⛔ Нет'}</p></div>
      </div>
      ${craftHTML}
      ${usedHTML}
    `);
  }

  /* ── Действия с планом ───────────────────────────────────────────── */
  function addToPlan(id, qty, source) {
    const rec = RECIPE_BY_ID.get(id);
    if (!rec) return;
    const step = Math.max(1, rec.out);
    const add = Math.max(step, Math.round((qty || step) / step) * step);
    state.plan[id] = (state.plan[id] || 0) + add;
    save();
    renderBadge();
    if (state.view === 'planner') renderPlanner();
    else refreshPlanBadge(id);
    flyToPlan(source);
    toast(`«${rec.name}» добавлено в план`);
  }

  function changePlan(id, dir) {
    const rec = RECIPE_BY_ID.get(id);
    if (!rec) return;
    const step = Math.max(1, rec.out);
    const next = (state.plan[id] || 0) + dir * step;
    if (next <= 0) delete state.plan[id];
    else state.plan[id] = next;
    save();
    renderBadge();
    refreshPlanBadge(id);
    const selector = `[data-plan-${dir > 0 ? 'inc' : 'dec'}="${id}"]`;
    renderPlannerKeepPosition(selector);
  }

  function removeFromPlan(id) {
    delete state.plan[id];
    save();
    renderBadge();
    renderPlanner();
    refreshPlanBadge(id, false);
  }

  function clearPlan() {
    if (!confirm('Очистить весь план и отметки о собранных ресурсах?')) return;
    state.plan = {};
    state.checked = {};
    save();
    renderBadge();
    renderPlanner();
    renderRecipeGrid();
    toast('План очищен');
  }

  function applyPreset(key) {
    const preset = PRESETS[key];
    if (!preset) return;
    for (const id of preset.items) {
      const rec = RECIPE_BY_ID.get(id);
      if (rec) state.plan[id] = (state.plan[id] || 0) + rec.out;
    }
    save();
    renderBadge();
    renderPlanner();
    renderRecipeGrid();
    toast(`Добавлен «${preset.name}»`);
  }

  function planAsText() {
    const lines = ["План крафта — Don't Starve Together", ''];
    const planEntries = Object.entries(state.plan)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ rec: RECIPE_BY_ID.get(id), qty }))
      .filter((x) => x.rec);
    lines.push('Крафты:');
    planEntries.forEach(({ rec, qty }, i) => {
      lines.push(`${i + 1}. ${rec.name} ×${qty} (${station(rec.station).name})`);
    });
    const needs = computeNeeds();
    const rows = Object.entries(needs)
      .filter(([, qty]) => qty > 0)
      .sort((a, b) => resource(a[0]).name.localeCompare(resource(b[0]).name, 'ru'));
    lines.push('', `Ресурсы (${state.expand ? 'с разворотом материалов' : 'без разворота материалов'}):`);
    rows.forEach(([key, qty]) => {
      const mark = state.checked[key] ? ' [x]' : ' [ ]';
      lines.push(`${mark} ${resource(key).name} — ${qty}`);
    });
    return lines.join('\r\n');
  }

  async function copyPlan() {
    if (!planCount()) { toast('Сначала добавьте что-нибудь в план'); return; }
    const text = planAsText();
    try {
      await navigator.clipboard.writeText(text);
      toast('Список скопирован в буфер обмена');
    } catch (_) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); toast('Список скопирован'); }
      catch (_) { toast('Не удалось скопировать'); }
      area.remove();
    }
  }

  function downloadPlan() {
    if (!planCount()) { toast('Сначала добавьте что-нибудь в план'); return; }
    const blob = new Blob([planAsText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dst-plan.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Файл dst-plan.txt скачан');
  }

  function renderBadge() {
    const badge = $('#planBadge');
    if (!badge) return;
    const count = planCount();
    const previous = Number(badge.dataset.count || 0);
    badge.hidden = count === 0;
    badge.textContent = count;
    badge.dataset.count = count;
    if (count > 0 && count !== previous) {
      badge.classList.remove('pop');
      void badge.offsetWidth;
      badge.classList.add('pop');
    }
  }

  /* ── Звук и анимация перелистывания ──────────────────────────────── */
  function initSound() {
    try { soundOn = localStorage.getItem(SOUND_KEY) !== 'off'; } catch (_) { soundOn = true; }
    navAudio = new Audio('audio/page-turn.ogg');
    navAudio.preload = 'auto';
    navAudio.volume = 0.55;
    syncSoundButton();
  }

  function syncSoundButton() {
    const button = $('#soundToggle');
    if (!button) return;
    button.setAttribute('aria-pressed', String(soundOn));
    button.setAttribute('aria-label', soundOn ? 'Выключить звук' : 'Включить звук');
    button.title = soundOn ? 'Звук включён — нажмите, чтобы выключить' : 'Звук выключен — нажмите, чтобы включить';
  }

  function toggleSound() {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); } catch (_) { /* приватный режим */ }
    syncSoundButton();
    if (soundOn) playNavSound();
    toast(soundOn ? 'Звук включён' : 'Звук выключен');
  }

  /* Короткий шелест страницы; для перехода «назад» — чуть ниже и медленнее. */
  function playNavSound(back = false) {
    if (!soundOn || !navAudio) return;
    try {
      navAudio.pause();
      navAudio.currentTime = 0;
      navAudio.playbackRate = back ? 0.88 : 1;
      const playing = navAudio.play();
      if (playing && typeof playing.catch === 'function') playing.catch(() => {});
    } catch (_) { /* звук недоступен — молча продолжаем */ }
  }

  function playPageSweep() {
    const sweep = $('#pageSweep');
    if (!sweep) return;
    sweep.classList.remove('play');
    void sweep.offsetWidth;
    sweep.classList.add('play');
    clearTimeout(sweep._timer);
    sweep._timer = setTimeout(() => sweep.classList.remove('play'), 700);
  }

  /* ── Навигация ───────────────────────────────────────────────────── */
  function setView(view, updateHash = true, animate = true) {
    if (!VIEWS.includes(view)) view = 'recipes';
    const previous = state.view;
    const direction = VIEWS.indexOf(view) >= VIEWS.indexOf(previous) ? 'forward' : 'back';
    const changed = previous !== view;
    state.view = view;

    $$('.view').forEach((section) => {
      const active = section.id === `view-${view}`;
      section.hidden = !active;
      section.classList.remove('is-entering', 'enter-back');
      if (active) {
        // Принудительный reflow, чтобы анимация входа запускалась заново.
        void section.offsetWidth;
        if (direction === 'back') section.classList.add('enter-back');
        section.classList.add('is-entering');
        // Снимаем класс после анимации, чтобы не держать лишние слои.
        clearTimeout(section._enterTimer);
        section._enterTimer = setTimeout(() => {
          section.classList.remove('is-entering', 'enter-back');
        }, 500);
      }
    });
    $$('.tab').forEach((tab) => {
      const active = tab.dataset.view === view;
      tab.classList.toggle('active', active);
      if (active) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    if (updateHash) {
      try { history.replaceState(null, '', `#${view}`); }
      catch (_) { location.hash = view; }
    }

    // Запускаем волну и звук до тяжёлого рендера сетки, иначе они запаздывают.
    if (changed && animate) {
      playPageSweep();
      playNavSound(direction === 'back');
    }

    if (view === 'planner') renderPlanner();
    if (view === 'recipes') renderRecipeGrid(true);
    if (view === 'resources') renderResourcesGrid(true);
    if (view === 'guides') animateCards($('#guidesGrid'));
    refreshChipRails();


    // Мгновенный возврат наверх, чтобы анимация входа начиналась с начала страницы.
    const html = document.documentElement;
    const previousBehavior = html.style.scrollBehavior;
    html.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
    html.style.scrollBehavior = previousBehavior;
  }

  /* ── События ─────────────────────────────────────────────────────── */
  function bindEvents() {
    const renderRecipesSoon = debounce(() => renderRecipeGrid(true));
    const renderResourcesSoon = debounce(() => renderResourcesGrid(true));

    document.addEventListener('click', (event) => {
      const target = event.target;

      const tab = target.closest('.tab');
      if (tab) { setView(tab.dataset.view); return; }

      const soundBtn = target.closest('#soundToggle');
      if (soundBtn) { toggleSound(); return; }

      const goto = target.closest('[data-goto]');
      if (goto) { setView(goto.dataset.goto); return; }

      const add = target.closest('[data-add]');
      if (add) {
        event.stopPropagation();
        const cardIcon = add.closest('.recipe-card')?.querySelector('.card-icon img, .card-icon');
        addToPlan(add.dataset.add, 1, cardIcon || add);
        return;
      }

      const fav = target.closest('[data-fav]');
      if (fav) {
        event.stopPropagation();
        toggleFavorite(fav.dataset.fav, fav);
        return;
      }

      const favFilter = target.closest('[data-fav-filter]');
      if (favFilter) {
        state.favOnly = !state.favOnly;
        renderCategoryChips();
        renderRecipeGrid(true);
        return;
      }

      const card = target.closest('[data-recipe]');
      if (card) {
        openRecipeModal(card.dataset.recipe);
        return;
      }

      const resCard = target.closest('[data-resource]');
      if (resCard) {
        openResourceModal(resCard.dataset.resource);
        return;
      }

      const chip = target.closest('[data-cat]');
      if (chip) {
        state.recipeCat = chip.dataset.cat;
        renderCategoryChips();
        renderRecipeGrid(true);
        return;
      }

      const resChip = target.closest('[data-res-cat]');
      if (resChip) {
        state.resCat = resChip.dataset.resCat;
        renderResourceChips();
        renderResourcesGrid(true);
        return;
      }

      const inc = target.closest('[data-plan-inc]');
      if (inc) { changePlan(inc.dataset.planInc, 1); return; }

      const dec = target.closest('[data-plan-dec]');
      if (dec) { changePlan(dec.dataset.planDec, -1); return; }

      const remove = target.closest('[data-plan-remove]');
      if (remove) { removeFromPlan(remove.dataset.planRemove); return; }

      const preset = target.closest('[data-preset]');
      if (preset) {
        applyPreset(preset.dataset.preset);
        if (preset.hasAttribute('data-goto-planner')) setView('planner');
        return;
      }

      if (target.closest('#recipeReset')) { resetRecipeFilters(); return; }
      if (target.closest('#resourceReset')) { resetResourceFilters(); return; }

      if (target.closest('#planClear')) { clearPlan(); return; }
      if (target.closest('#copyPlan')) { copyPlan(); return; }
      if (target.closest('#downloadPlan')) { downloadPlan(); return; }
      if (target.closest('#clearChecks')) {
        state.checked = {};
        save();
        renderPlanner();
        toast('Отметки о собранном сняты');
        return;
      }

      if (target.closest('[data-modal-add]') && modalState?.type === 'recipe') {
        const { id, qty } = modalState;
        const modalIcon = $('#modalRoot .modal-icon img, #modalRoot .modal-icon');
        closeModal();
        addToPlan(id, qty, modalIcon);
        return;
      }
      if (target.closest('[data-modal-inc]') && modalState?.type === 'recipe') {
        const rec = RECIPE_BY_ID.get(modalState.id);
        modalState.qty += rec.out;
        renderRecipeModal();
        return;
      }
      if (target.closest('[data-modal-dec]') && modalState?.type === 'recipe') {
        const rec = RECIPE_BY_ID.get(modalState.id);
        if (modalState.qty - rec.out >= rec.out) {
          modalState.qty -= rec.out;
          renderRecipeModal();
        }
        return;
      }
      if (target.closest('[data-used]')) {
        const id = target.closest('[data-used]').dataset.used;
        openRecipeModal(id);
        return;
      }

      if (target.closest('[data-close]')) {
        closeModal();
        return;
      }

      if (target.classList.contains('view')) {
        return;
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !$('#modalRoot').hidden) {
        closeModal();
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        const card = document.activeElement;
        if (card && card.matches('[data-recipe]')) {
          event.preventDefault();
          openRecipeModal(card.dataset.recipe);
        }
        if (card && card.matches('[data-resource]')) {
          event.preventDefault();
          openResourceModal(card.dataset.resource);
        }
      }
      if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
        const search = state.view === 'resources' ? $('#resourceSearch') : $('#recipeSearch');
        if (search && !search.closest('.view').hidden) {
          event.preventDefault();
          search.focus();
        }
      }
    });

    $('#recipeSearch').addEventListener('input', (e) => {
      state.recipeSearch = e.target.value;
      renderRecipesSoon();
    });

    $('#stationFilter').addEventListener('change', (e) => {
      state.recipeStation = e.target.value;
      renderRecipeGrid(true);
    });

    $('#resourceSearch').addEventListener('input', (e) => {
      state.resSearch = e.target.value;
      renderResourcesSoon();
    });

    document.addEventListener('change', (event) => {
      if (event.target.matches('[data-check]')) {
        const key = event.target.dataset.check;
        if (event.target.checked) state.checked[key] = true;
        else delete state.checked[key];
        save();
        renderPlannerKeepPosition(`[data-check="${key}"]`);
      }
      if (event.target.id === 'expandToggle') {
        state.expand = event.target.checked;
        save();
        renderPlannerKeepPosition('#expandToggle');
      }
    });

    window.addEventListener('hashchange', () => {
      const view = location.hash.replace('#', '');
      if (VIEWS.includes(view) && view !== state.view) setView(view, false);
    });

    window.addEventListener('scroll', onScrollFrame, { passive: true });
    window.addEventListener('resize', onScrollFrame, { passive: true });
    updateScrollProgress();
  }

  /* ── Живые эффекты ───────────────────────────────────────────────── */
  /* Угольки над hero: десяток точек, анимация на transform/opacity. */
  function initEmbers() {
    if (REDUCE_MOTION) return;
    const hero = $('.hero');
    if (!hero || hero.querySelector('.hero-embers')) return;
    const wrap = document.createElement('div');
    wrap.className = 'hero-embers';
    wrap.setAttribute('aria-hidden', 'true');
    const count = 14;
    let html = '';
    for (let i = 0; i < count; i++) {
      const left = (i / count) * 100 + Math.random() * 6;
      const size = 2 + Math.random() * 3;
      const dur = 6 + Math.random() * 6;
      const delay = -Math.random() * dur;
      const drift = Math.round(Math.random() * 64 - 32);
      const rise = Math.round(150 + Math.random() * 210);
      html += `<i style="left:${left.toFixed(1)}%;--sz:${size.toFixed(1)}px;--dur:${dur.toFixed(1)}s;--delay:${delay.toFixed(1)}s;--drift:${drift}px;--rise:${rise}px"></i>`;
    }
    wrap.innerHTML = html;
    hero.insertBefore(wrap, hero.firstChild);
  }

  /* Счётчики в hero: 0 → 811 за секунду. */
  function countUp(el, target, duration = 1100, delay = 0) {
    const start = performance.now() + delay;
    const frame = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = Math.round(target * eased);
      if (t < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    // Страховка на случай фоновой вкладки: rAF может не проснуться,
    // а число в hero не должно остаться нулём.
    setTimeout(() => {
      if (el.textContent !== String(target)) el.textContent = target;
    }, delay + duration + 220);
  }

  function initCounters() {
    if (REDUCE_MOTION) return;
    [['#statRecipes', 0], ['#statResources', 130], ['#statStations', 260]].forEach(([sel, delay]) => {
      const el = $(sel);
      const target = Number(el?.textContent) || 0;
      if (!el || !target) return;
      el.textContent = '0';
      countUp(el, target, 1100, delay);
    });
  }

  /* Разлетающиеся искры/звёзды из точки. */
  function sparkBurst(source, count = 10, star = false) {
    if (!source || REDUCE_MOTION) return;
    const rect = source.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    for (let i = 0; i < count; i++) {
      const spark = document.createElement('span');
      spark.className = `fx-spark${star ? ' is-star' : ''}`;
      spark.setAttribute('aria-hidden', 'true');
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
      const dist = 24 + Math.random() * 38;
      spark.style.left = `${cx}px`;
      spark.style.top = `${cy}px`;
      spark.style.setProperty('--dx', `${(Math.cos(angle) * dist).toFixed(1)}px`);
      spark.style.setProperty('--dy', `${(Math.sin(angle) * dist).toFixed(1)}px`);
      spark.style.setProperty('--sz', `${(3 + Math.random() * 4).toFixed(1)}px`);
      spark.style.setProperty('--rot', `${Math.round(Math.random() * 240 - 120)}deg`);
      spark.style.animationDelay = `${Math.round(Math.random() * 70)}ms`;
      document.body.appendChild(spark);
      spark.addEventListener('animationend', () => spark.remove(), { once: true });
      setTimeout(() => spark.remove(), 1100);
    }
  }

  /* Волна от клика по любому интерактивному элементу. */
  function initRipple() {
    if (REDUCE_MOTION) return;
    document.addEventListener('click', (event) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const target = event.target.closest('button, .tab, .chip, .recipe-card, .res-card, .guide-card, .preset');
      if (!target || target.disabled) return;
      const rect = target.getBoundingClientRect();
      const x = event.clientX || rect.left + rect.width / 2;
      const y = event.clientY || rect.top + rect.height / 2;
      const ripple = document.createElement('span');
      ripple.className = 'fx-ripple';
      ripple.setAttribute('aria-hidden', 'true');
      ripple.style.setProperty('--x', `${x}px`);
      ripple.style.setProperty('--y', `${y}px`);
      document.body.appendChild(ripple);
      ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
      setTimeout(() => ripple.remove(), 800);
    }, true);
  }

  /* Иконка предмета улетает в раздел «План» и встряхивает вкладку. */
  function flyToPlan(source) {
    if (!source || REDUCE_MOTION) return;
    const tab = $('.tab[data-view="planner"]');
    if (!tab) return;
    const rect = source.getBoundingClientRect();
    const dest = tab.getBoundingClientRect();
    if (!rect.width || !rect.height || !dest.width) return;

    const fly = document.createElement('span');
    fly.className = 'fx-fly';
    fly.setAttribute('aria-hidden', 'true');
    const img = source.tagName === 'IMG' ? source : source.querySelector?.('img');
    if (img) {
      const clone = document.createElement('img');
      clone.src = img.currentSrc || img.src;
      clone.alt = '';
      fly.appendChild(clone);
    }

    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    fly.style.setProperty('--x', `${cx}px`);
    fly.style.setProperty('--y', `${cy}px`);
    fly.style.setProperty('--flyX', `${dest.left + dest.width / 2 - cx}px`);
    fly.style.setProperty('--flyY', `${dest.top + dest.height / 2 - cy}px`);
    document.body.appendChild(fly);
    fly.addEventListener('animationend', () => fly.remove(), { once: true });
    setTimeout(() => fly.remove(), 1000);

    tab.classList.remove('tab-bump');
    void tab.offsetWidth;
    tab.classList.add('tab-bump');
    setTimeout(() => tab.classList.remove('tab-bump'), 540);
  }

  function initFx() {
    initEmbers();
    initCounters();
    initRipple();
  }

  /* ── Старт ───────────────────────────────────────────────────────── */
  function init() {
    load();
    renderCategoryChips();
    renderStationOptions();
    renderResourceChips();
    setupChipRails();
    renderRecipeGrid();
    renderResourcesGrid();
    renderGuides();
    renderBadge();

    $('#statRecipes').textContent = RECIPES.length;
    $('#statResources').textContent = Object.keys(RESOURCES).length;
    $('#statStations').textContent = Object.keys(STATIONS).length - 1;
    $('#statStationsWord').textContent = plural(Object.keys(STATIONS).length - 1, 'станция', 'станции', 'станций');
    $('#statRecipesWord').textContent = plural(RECIPES.length, 'рецепт', 'рецепта', 'рецептов');
    $('#statResourcesWord').textContent = plural(Object.keys(RESOURCES).length, 'ресурс', 'ресурса', 'ресурсов');

    bindEvents();

    initSound();
    initFx();
    const initial = location.hash.replace('#', '');
    setView(VIEWS.includes(initial) ? initial : 'recipes', false, false);
  }

  function renderGuides() {
    $('#guidesGrid').innerHTML = GUIDES.map((g, i) => `
      <article class="guide-card" style="--guide-color:${g.color}; --i:${Math.min(i, 12)}">
        ${itemIcon(g.img, g.icon, 'guide-ico')}
        <h3>${esc(g.title)}</h3>
        <p>${esc(g.text)}</p>
        <ul>${g.tips.map((tip) => `<li>${esc(tip)}</li>`).join('')}</ul>
      </article>`).join('');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
