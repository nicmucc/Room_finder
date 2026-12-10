(() => {
  'use strict';

  // ---------------------------------------------------------------- constants
  const STORE_KEY = 'flathunt.listings.v1';
  const SETTINGS_KEY = 'flathunt.settings.v1';
  const DEFAULT_VIEW = { center: [46.2205, 6.1000], zoom: 13 }; // Geneva ↔ Meyrin

  const STATUSES = {
    new:       { label: 'To contact',      color: '#64748b' },
    contacted: { label: 'Contacted',       color: '#d97706' },
    viewing:   { label: 'Viewing planned', color: '#7c3aed' },
    applied:   { label: 'Applied',         color: '#2563eb' },
    accepted:  { label: 'Accepted 🎉',     color: '#16a34a' },
    rejected:  { label: 'Rejected',        color: '#dc2626' },
    discarded: { label: 'Not interested',  color: '#9ca3af' },
  };
  const CLOSED = new Set(['rejected', 'discarded']);
  const TYPES = { room: 'Room in shared flat', studio: 'Studio', apartment: 'Apartment', other: 'Other' };
  const SOURCES = ['', 'Homegate', 'Comparis', 'Flatfox', 'ImmoScout24', 'Anibis', 'WGZimmer', 'Facebook',
    'Tutti / Ricardo', 'Agency website', 'University / CERN board', 'Word of mouth', 'Other'];
  const CHANNELS = ['', 'Email', 'Phone call', 'WhatsApp', 'SMS', 'Platform message', 'In person', 'Other'];
  const NUM_FIELDS = new Set(['rent', 'charges', 'size', 'rooms', 'roommates', 'rating']);
  const FIELDS = ['title', 'address', 'type', 'furnished', 'rent', 'charges', 'size', 'rooms', 'available',
    'lease', 'url', 'source', 'rating', 'status', 'contactChannel', 'contactName', 'contactInfo',
    'contactedOn', 'followUp', 'viewingAt', 'roommates', 'roommatesNotes', 'pros', 'cons', 'notes'];

  // ---------------------------------------------------------------- helpers
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const num = (n) => Math.round(n).toLocaleString('de-CH');
  const totalRent = (l) => (l.rent == null && l.charges == null ? null : (l.rent || 0) + (l.charges || 0));
  const isMobile = () => matchMedia('(max-width: 800px)').matches;
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

  function todayISO() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }
  function fmtDate(iso, withTime = false) {
    if (!iso) return '';
    const d = new Date(iso.length === 10 ? iso + 'T00:00' : iso);
    if (isNaN(d)) return iso;
    const opts = { weekday: withTime ? 'short' : undefined, day: 'numeric', month: 'short' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    let s = d.toLocaleDateString('en-GB', opts);
    if (withTime) s += ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return s;
  }
  function distanceKm(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const hasLoc = (l) => typeof l.lat === 'number' && typeof l.lng === 'number';
  const distTo = (l) => (settings.ref && hasLoc(l) ? distanceKm(l, settings.ref) : null);
  const needsFollowUp = (l) => !!l.followUp && l.followUp <= todayISO() && !CLOSED.has(l.status) && l.status !== 'accepted';
  const upcomingViewing = (l) => !!l.viewingAt && new Date(l.viewingAt) >= new Date(Date.now() - 2 * 3600e3);
  const stars = (n) => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '');

  let toastTimer;
  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  // ---------------------------------------------------------------- storage
  function load(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch { return fallback; }
  }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(listings)); }
    catch { toast('⚠️ Could not save in this browser – export a backup now!', 5000); }
  }
  function persistSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  }

  let listings = load(STORE_KEY, []);
  let settings = load(SETTINGS_KEY, { ref: null, lastExport: null });

  // ---------------------------------------------------------------- state
  let selectedId = null;
  let editingId = null;      // null = editor closed, 'new' or an id
  let draftLatLng = null;
  let viewBeforePick = null;

  // ---------------------------------------------------------------- map
  const map = L.map('map', { zoomControl: true }).setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const markerLayer = L.layerGroup().addTo(map);
  const markers = new Map();
  let draftMarker = null;
  let refMarker = null;

  function pinIcon(l) {
    const st = STATUSES[l.status] || STATUSES.new;
    const total = totalRent(l);
    const label = total != null ? num(total) : '?';
    const cls = ['pin', CLOSED.has(l.status) ? 'dim' : '', l.id === selectedId ? 'active' : ''].join(' ');
    return L.divIcon({
      className: 'pin-icon',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `<div class="${cls}" style="--c:${st.color}">${esc(label)}</div>`,
    });
  }

  function popupHtml(l) {
    const st = STATUSES[l.status] || STATUSES.new;
    const total = totalRent(l);
    const d = distTo(l);
    const rows = [];
    const row = (k, v) => { if (v) rows.push(`<dt>${esc(k)}</dt><dd>${v}</dd>`); };
    row('Type', esc([TYPES[l.type], l.size ? l.size + ' m²' : '', l.rooms ? l.rooms + ' rooms' : ''].filter(Boolean).join(' · ')));
    if (l.rent != null || l.charges != null) row('Rent', esc(`${l.rent != null ? num(l.rent) : '?'} + ${l.charges != null ? num(l.charges) : '?'} charges`));
    row('Furnished', esc({ yes: 'Yes', no: 'No', partly: 'Partly' }[l.furnished] || ''));
    row('Available', esc([fmtDate(l.available), l.lease].filter(Boolean).join(' · ')));
    if (l.roommates != null || l.roommatesNotes) row('Roommates', esc([l.roommates != null ? l.roommates : '', l.roommatesNotes].filter((x) => x !== '').join(' — ')));
    row('Contact', esc([l.contactName, l.contactChannel, l.contactInfo].filter(Boolean).join(' · ')));
    row('Contacted', esc(fmtDate(l.contactedOn)));
    row('Viewing', esc(fmtDate(l.viewingAt, true)));
    row('Follow up', l.followUp ? (needsFollowUp(l) ? '<b style="color:#b45309">⏰ ' : '') + esc(fmtDate(l.followUp)) + (needsFollowUp(l) ? '</b>' : '') : '');
    if (d != null) row('Distance', esc(`${d.toFixed(1)} km to ${settings.ref.name}`));
    row('Source', esc(l.source));
    if (l.rating) row('Rating', `<span class="stars-inline">${stars(l.rating)}</span>`);

    const pros = lines(l.pros), cons = lines(l.cons);
    const url = safeUrl(l.url);
    return `<div class="pop">
      <h3>${esc(l.title)}</h3>
      ${l.address ? `<div class="addr-line">${esc(l.address)}</div>` : ''}
      <div><span class="big">${total != null ? 'CHF ' + num(total) : 'Rent ?'}</span>
        <span class="status-pill" style="--c:${st.color}">${esc(st.label)}</span></div>
      <dl>${rows.join('')}</dl>
      ${pros.length ? `<ul class="pros">${pros.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      ${cons.length ? `<ul class="cons">${cons.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      ${l.notes ? `<div style="white-space:pre-wrap;color:#475467">${esc(l.notes)}</div>` : ''}
      <div class="pop-actions">
        <button data-edit="${esc(l.id)}">Edit</button>
        ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Open ad ↗</a>` : ''}
      </div>
    </div>`;
  }

  function renderMarkers(items) {
    markerLayer.clearLayers();
    markers.clear();
    for (const l of items) {
      if (!hasLoc(l)) continue;
      const m = L.marker([l.lat, l.lng], {
        icon: pinIcon(l),
        zIndexOffset: CLOSED.has(l.status) ? -500 : (l.id === selectedId ? 1000 : 0),
        title: l.title,
      });
      m.bindPopup(() => popupHtml(l), { offset: [0, -26], maxWidth: 320, autoPanPadding: [30, 30] });
      m.on('click', () => select(l.id, { fromMap: true }));
      m.addTo(markerLayer);
      markers.set(l.id, m);
    }
  }

  function renderRefMarker() {
    if (refMarker) { refMarker.remove(); refMarker = null; }
    if (!settings.ref) return;
    refMarker = L.marker([settings.ref.lat, settings.ref.lng], {
      icon: L.divIcon({ className: 'pin-icon', iconSize: [0, 0], html: '<div class="ref-pin">⭐</div>' }),
      zIndexOffset: -1000,
      title: settings.ref.name,
    }).bindTooltip(esc(settings.ref.name)).addTo(map);
  }

  // Edit buttons inside popups
  map.getContainer().addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]');
    if (b) { map.closePopup(); openEditor(b.dataset.edit); }
  });

  map.on('click', (e) => {
    if (!editingId) return;
    setDraft(e.latlng, { reverse: true });
    if (document.body.classList.contains('picking')) endPick();
  });
  // Right-click (desktop) / long-press (phone) on the map = new listing here
  map.on('contextmenu', (e) => {
    if (editingId) setDraft(e.latlng, { reverse: true });
    else openEditor(null, e.latlng);
  });

  // ---------------------------------------------------------------- filters & list
  const f = {
    text: $('#f-text'), status: $('#f-status'), type: $('#f-type'),
    maxrent: $('#f-maxrent'), sort: $('#f-sort'), hideClosed: $('#f-hide-closed'),
  };

  function filtered() {
    const q = f.text.value.trim().toLowerCase();
    const status = f.status.value;
    const type = f.type.value;
    const max = parseFloat(f.maxrent.value);
    let items = listings.filter((l) => {
      if (status && l.status !== status) return false;
      if (!status && f.hideClosed.checked && CLOSED.has(l.status)) return false;
      if (type && l.type !== type) return false;
      if (!isNaN(max) && totalRent(l) != null && totalRent(l) > max) return false;
      if (q) {
        const hay = [l.title, l.address, l.notes, l.pros, l.cons, l.contactName, l.roommatesNotes, l.source]
          .join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const by = {
      updated: (a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''),
      rent: (a, b) => (totalRent(a) ?? Infinity) - (totalRent(b) ?? Infinity),
      rating: (a, b) => (b.rating || 0) - (a.rating || 0),
      distance: (a, b) => (distTo(a) ?? Infinity) - (distTo(b) ?? Infinity),
      followup: (a, b) => (needsFollowUp(b) - needsFollowUp(a)) || (a.followUp || '9').localeCompare(b.followUp || '9'),
    }[f.sort.value];
    return items.sort(by);
  }

  function cardHtml(l) {
    const st = STATUSES[l.status] || STATUSES.new;
    const total = totalRent(l);
    const d = distTo(l);
    const meta = [
      TYPES[l.type],
      l.size ? `${l.size} m²` : '',
      l.roommates != null ? `${l.roommates} roommate${l.roommates === 1 ? '' : 's'}` : '',
      d != null ? `${d.toFixed(1)} km` : '',
    ].filter(Boolean).join(' · ');
    const pros = lines(l.pros).length, cons = lines(l.cons).length;
    const tags = [`<span class="tag status" style="--c:${st.color}">${esc(st.label)}${l.status === 'contacted' && l.contactedOn ? ' ' + esc(fmtDate(l.contactedOn)) : ''}</span>`];
    if (needsFollowUp(l)) tags.push('<span class="tag warn">⏰ Follow up</span>');
    if (upcomingViewing(l)) tags.push(`<span class="tag">👀 ${esc(fmtDate(l.viewingAt, true))}</span>`);
    if (l.contactChannel) tags.push(`<span class="tag">${esc(l.contactChannel)}</span>`);
    if (pros) tags.push(`<span class="tag pro">+${pros}</span>`);
    if (cons) tags.push(`<span class="tag con">−${cons}</span>`);
    if (l.rating) tags.push(`<span class="tag stars-inline">${stars(l.rating)}</span>`);
    if (!hasLoc(l)) tags.push('<span class="tag">📍 no pin</span>');
    return `<li class="card ${CLOSED.has(l.status) ? 'closed' : ''} ${l.id === selectedId ? 'selected' : ''}"
               data-id="${esc(l.id)}" style="--c:${st.color}">
      <div class="card-head">
        <h3 title="${esc(l.title)}">${esc(l.title)}</h3>
        <span class="rent">${total != null ? 'CHF ' + num(total) : ''}</span>
      </div>
      ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}
      ${l.address ? `<div class="meta">${esc(l.address)}</div>` : ''}
      <div class="tags">${tags.join('')}</div>
    </li>`;
  }

  function renderList(items) {
    const list = $('#list');
    if (!items.length) {
      list.innerHTML = listings.length
        ? '<li class="empty"><strong>Nothing matches</strong>Try clearing the filters.</li>'
        : `<li class="empty"><strong>No listings yet</strong>
             Click <b>+ Add listing</b>, or right-click the map (long-press on a phone)
             right where the flat is.</li>`;
      return;
    }
    list.innerHTML = items.map(cardHtml).join('');
  }

  function renderStats() {
    const counts = {};
    for (const l of listings) counts[l.status] = (counts[l.status] || 0) + 1;
    const chips = Object.entries(STATUSES)
      .filter(([k]) => counts[k])
      .map(([k, s]) => `<button class="chip ${f.status.value === k ? 'active' : ''}" data-status="${k}" style="--c:${s.color}">
          <span class="dot"></span>${esc(s.label)} ${counts[k]}</button>`);
    const due = listings.filter(needsFollowUp).length;
    if (due) chips.unshift(`<button class="chip warn" data-followups>⏰ ${due} follow-up${due > 1 ? 's' : ''}</button>`);
    const stale = !settings.lastExport || Date.now() - new Date(settings.lastExport) > 7 * 864e5;
    if (listings.length && stale) chips.push('<button class="chip warn" data-backup>💾 Back up your data</button>');
    $('#stats').innerHTML = chips.join('');
    $('#menu-note').textContent = `${listings.length} listing${listings.length === 1 ? '' : 's'} stored in this browser only. ` +
      `Last backup: ${settings.lastExport ? fmtDate(settings.lastExport.slice(0, 10)) : 'never'}.`;
  }

  function render() {
    const items = filtered();
    renderStats();
    renderList(items);
    renderMarkers(items);
  }

  function select(id, { fromMap = false } = {}) {
    selectedId = id;
    $$('.card').forEach((c) => c.classList.toggle('selected', c.dataset.id === id));
    markers.forEach((m, mid) => {
      const l = listings.find((x) => x.id === mid);
      if (l) { m.setIcon(pinIcon(l)); m.setZIndexOffset(mid === id ? 1000 : CLOSED.has(l.status) ? -500 : 0); }
    });
    if (fromMap) {
      $(`.card[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else {
      const m = markers.get(id);
      if (m) {
        const mobile = isMobile();
        if (mobile) setView('map');
        setTimeout(() => {
          map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 15), { duration: 0.6 });
          setTimeout(() => m.openPopup(), 650);
        }, mobile ? 60 : 0);
      } else {
        openEditor(id);
      }
    }
  }

  $('#list').addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (card) select(card.dataset.id);
  });
  $('#list').addEventListener('dblclick', (e) => {
    const card = e.target.closest('.card');
    if (card) openEditor(card.dataset.id);
  });

  $('#stats').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.dataset.backup !== undefined) return exportData();
    if (chip.dataset.followups !== undefined) { f.status.value = ''; f.sort.value = 'followup'; }
    else f.status.value = f.status.value === chip.dataset.status ? '' : chip.dataset.status;
    render();
  });

  Object.values(f).forEach((el) => el.addEventListener('input', render));

  // ---------------------------------------------------------------- editor
  const form = $('#form');
  const editor = $('#editor');

  function fillSelect(sel, entries) {
    sel.insertAdjacentHTML('beforeend', entries.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(''));
  }
  fillSelect(form.elements.status, Object.entries(STATUSES).map(([k, s]) => [k, s.label]));
  fillSelect(form.elements.type, Object.entries(TYPES));
  fillSelect(form.elements.source, SOURCES.map((s) => [s, s || '—']));
  fillSelect(form.elements.contactChannel, CHANNELS.map((s) => [s, s || '—']));
  fillSelect(f.status, Object.entries(STATUSES).map(([k, s]) => [k, s.label]));
  fillSelect(f.type, Object.entries(TYPES));

  // star rating widget
  const starsEl = $('#stars');
  starsEl.innerHTML = [1, 2, 3, 4, 5].map((n) =>
    `<button type="button" data-star="${n}" role="radio" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('');
  function paintStars() {
    const v = Number(form.elements.rating.value) || 0;
    $$('button', starsEl).forEach((b) => {
      const on = Number(b.dataset.star) <= v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(Number(b.dataset.star) === v));
    });
  }
  starsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-star]');
    if (!b) return;
    const n = Number(b.dataset.star);
    form.elements.rating.value = Number(form.elements.rating.value) === n ? '' : n; // click again to clear
    paintStars();
  });

  function openEditor(id, latlng) {
    const l = id ? listings.find((x) => x.id === id) : null;
    if (id && !l) return;
    editingId = l ? l.id : 'new';
    form.reset();
    const data = l || { status: 'new', type: 'room' };
    for (const k of FIELDS) {
      const el = form.elements[k];
      if (el) el.value = data[k] ?? '';
    }
    paintStars();
    $('#geo-results').innerHTML = '';
    $('#editor-title').textContent = l ? 'Edit listing' : 'New listing';
    $('#btn-delete').hidden = !l;
    clearDraft();
    if (latlng) setDraft(latlng, { reverse: true });
    else if (l && hasLoc(l)) setDraft(L.latLng(l.lat, l.lng));
    else updateLocText();
    if (isMobile()) setView('list'); // the editor lives in the list panel
    editor.classList.add('open');
    document.body.classList.add('editing');
    editor.scrollTop = 0;
    if (!l) setTimeout(() => form.elements.title.focus(), 50);
  }

  function closeEditor() {
    editingId = null;
    clearDraft();
    endPick(true);
    editor.classList.remove('open');
    document.body.classList.remove('editing');
  }

  function clearDraft() {
    draftLatLng = null;
    if (draftMarker) { draftMarker.remove(); draftMarker = null; }
  }

  function setDraft(latlng, { reverse = false, fly = false } = {}) {
    draftLatLng = L.latLng(latlng);
    if (!draftMarker) {
      draftMarker = L.marker(draftLatLng, {
        draggable: true,
        zIndexOffset: 2000,
        icon: L.divIcon({ className: 'pin-icon', iconSize: [0, 0], html: '<div class="draft-pin"></div>' }),
      }).addTo(map);
      draftMarker.on('dragend', () => {
        draftLatLng = draftMarker.getLatLng();
        updateLocText();
      });
    } else {
      draftMarker.setLatLng(draftLatLng);
    }
    if (fly) map.flyTo(draftLatLng, Math.max(map.getZoom(), 16), { duration: 0.6 });
    updateLocText();
    if (reverse && !form.elements.address.value.trim()) reverseGeocode(draftLatLng);
  }

  function updateLocText() {
    const loc = $('.loc');
    loc.classList.toggle('has-pin', !!draftLatLng);
    $('#loc-text').textContent = draftLatLng
      ? `📍 Pinned (${draftLatLng.lat.toFixed(4)}, ${draftLatLng.lng.toFixed(4)}) — drag the red dot or click the map to adjust`
      : 'No pin yet — use Find, or click the map';
    $('#btn-pick').textContent = draftLatLng ? 'Move on map' : 'Pick on map';
  }

  function readForm() {
    const out = {};
    for (const k of FIELDS) {
      const el = form.elements[k];
      if (!el) continue;
      const v = el.value.trim();
      if (NUM_FIELDS.has(k)) {
        const n = parseFloat(v);
        out[k] = isNaN(n) ? null : n;
      } else {
        out[k] = v;
      }
    }
    if (out.url && !/^https?:\/\//i.test(out.url)) out.url = 'https://' + out.url;
    return out;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = readForm();
    if (!data.title) {
      form.elements.title.focus();
      toast('Give it a title first');
      return;
    }
    if (data.status === 'new' && data.contactedOn) data.status = 'contacted';
    if (data.status === 'contacted' && data.viewingAt) data.status = 'viewing';
    const now = new Date().toISOString();
    const loc = draftLatLng ? { lat: +draftLatLng.lat.toFixed(6), lng: +draftLatLng.lng.toFixed(6) } : { lat: null, lng: null };
    let id;
    if (editingId === 'new') {
      id = uid();
      listings.push({ id, createdAt: now, updatedAt: now, ...data, ...loc });
    } else {
      id = editingId;
      const i = listings.findIndex((x) => x.id === id);
      listings[i] = { ...listings[i], ...data, ...loc, updatedAt: now };
    }
    persist();
    closeEditor();
    selectedId = id;
    render();
    toast('Saved ✓');
    if (markers.has(id)) select(id);
  });

  $('#btn-delete').addEventListener('click', () => {
    const l = listings.find((x) => x.id === editingId);
    if (!l || !confirm(`Delete "${l.title}"?`)) return;
    listings = listings.filter((x) => x.id !== l.id);
    persist();
    closeEditor();
    render();
    toast('Deleted');
  });

  $$('[data-close]', editor).forEach((b) => b.addEventListener('click', closeEditor));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (document.body.classList.contains('picking')) endPick();
    else if (editingId) closeEditor();
    else $('#menu').hidden = true;
  });

  $('#btn-add').addEventListener('click', () => openEditor(null));

  // "Pick on map" – on desktop the map is already visible; on phones we switch to it
  $('#btn-pick').addEventListener('click', () => {
    if (isMobile()) {
      viewBeforePick = document.body.dataset.view;
      document.body.classList.add('picking');
      setView('map');
    } else {
      toast('Click on the map where the flat is');
    }
    if (draftLatLng) map.flyTo(draftLatLng, Math.max(map.getZoom(), 16), { duration: 0.5 });
  });
  function endPick(silent) {
    if (!document.body.classList.contains('picking')) return;
    document.body.classList.remove('picking');
    if (viewBeforePick && !silent) setView(viewBeforePick);
    viewBeforePick = null;
  }
  $('#btn-pick-cancel').addEventListener('click', () => endPick());

  // ---------------------------------------------------------------- geocoding (OpenStreetMap Nominatim)
  const NOMINATIM = 'https://nominatim.openstreetmap.org';

  async function geocode(q) {
    const params = new URLSearchParams({
      q, format: 'jsonv2', limit: '5', countrycodes: 'ch,fr',
      viewbox: '5.90,46.33,6.32,46.12', bounded: '0', 'accept-language': 'fr,en',
    });
    const r = await fetch(`${NOMINATIM}/search?${params}`);
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }

  async function reverseGeocode(latlng) {
    try {
      const params = new URLSearchParams({
        lat: latlng.lat, lon: latlng.lng, format: 'jsonv2', zoom: '18', 'accept-language': 'fr,en',
      });
      const r = await fetch(`${NOMINATIM}/reverse?${params}`);
      if (!r.ok) return;
      const j = await r.json();
      const a = j.address || {};
      const street = [a.road, a.house_number].filter(Boolean).join(' ');
      const town = [a.postcode, a.village || a.town || a.city || a.municipality].filter(Boolean).join(' ');
      const text = [street, town].filter(Boolean).join(', ') || j.display_name;
      if (text && editingId && !form.elements.address.value.trim()) form.elements.address.value = text;
    } catch { /* offline – no big deal */ }
  }

  $('#btn-geocode').addEventListener('click', doGeocode);
  form.elements.address.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); doGeocode(); }
  });

  async function doGeocode() {
    const q = form.elements.address.value.trim();
    const box = $('#geo-results');
    if (!q) { form.elements.address.focus(); return; }
    box.innerHTML = '<p style="color:var(--muted)">Searching…</p>';
    try {
      const res = await geocode(q);
      if (!res.length) {
        box.innerHTML = '<p>Not found. Try adding the postcode or town (e.g. “1217 Meyrin”), or just click the map.</p>';
      } else if (res.length === 1) {
        box.innerHTML = '';
        setDraft(L.latLng(+res[0].lat, +res[0].lon), { fly: true });
      } else {
        box.innerHTML = res.map((r, i) =>
          `<button type="button" data-geo="${i}">📍 ${esc(r.display_name)}</button>`).join('');
        box.onclick = (e) => {
          const b = e.target.closest('[data-geo]');
          if (!b) return;
          const r = res[+b.dataset.geo];
          setDraft(L.latLng(+r.lat, +r.lon), { fly: true });
          box.innerHTML = '';
        };
      }
    } catch {
      box.innerHTML = '<p>Search failed (offline?). You can still click on the map to place the pin.</p>';
    }
  }

  // ---------------------------------------------------------------- menu: export / import / reference point
  const menu = $('#menu');
  $('#btn-menu').addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.menu-wrap')) menu.hidden = true; });

  menu.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    menu.hidden = true;
    if (act === 'export') exportData();
    if (act === 'import') $('#import-file').click();
    if (act === 'ref') setReferencePoint();
    if (act === 'clear') {
      if (!listings.length) return toast('Nothing to delete');
      if (confirm(`Delete ALL ${listings.length} listings from this browser?\n\nTip: export a backup first.`)) {
        listings = [];
        persist();
        render();
        toast('All listings deleted');
      }
    }
  });

  function exportData() {
    const payload = { app: 'flathunt', version: 1, exportedAt: new Date().toISOString(), settings: { ref: settings.ref }, listings };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `flathunt-backup-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    settings.lastExport = new Date().toISOString();
    persistSettings();
    renderStats();
    toast('Backup downloaded 💾');
  }

  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const incoming = Array.isArray(data) ? data : data.listings;
      if (!Array.isArray(incoming)) throw new Error('bad format');
      let added = 0, updated = 0;
      for (const l of incoming) {
        if (!l || typeof l !== 'object' || !l.title) continue;
        if (!l.id) l.id = uid();
        const i = listings.findIndex((x) => x.id === l.id);
        if (i === -1) { listings.push(l); added++; }
        else if ((l.updatedAt || '') > (listings[i].updatedAt || '')) { listings[i] = l; updated++; }
      }
      if (!settings.ref && data.settings?.ref) { settings.ref = data.settings.ref; persistSettings(); renderRefMarker(); }
      persist();
      render();
      fitToListings();
      toast(`Imported: ${added} new, ${updated} updated`);
    } catch {
      toast('⚠️ That file is not a valid backup');
    }
  });

  async function setReferencePoint() {
    const current = settings.ref ? `Current: ${settings.ref.name}\n\n` : '';
    const q = prompt(`${current}Reference point for distances (e.g. your workplace or uni).\n` +
      'Type an address or place name. Leave empty to remove it.', settings.ref?.query || '');
    if (q === null) return;
    if (!q.trim()) {
      settings.ref = null;
      persistSettings(); renderRefMarker(); render();
      return toast('Reference point removed');
    }
    try {
      const res = await geocode(q.trim());
      if (!res.length) return toast('Place not found – try a more precise address');
      const r = res[0];
      const name = prompt(`Found: ${r.display_name}\n\nShort name to display:`, q.trim().split(',')[0]);
      if (name === null) return;
      settings.ref = { name: name.trim() || q.trim(), query: q.trim(), lat: +r.lat, lng: +r.lon };
      persistSettings();
      renderRefMarker();
      render();
      map.flyTo([settings.ref.lat, settings.ref.lng], 14, { duration: 0.6 });
      toast(`⭐ Distances now measured to ${settings.ref.name}`);
    } catch {
      toast('Search failed (offline?)');
    }
  }

  // ---------------------------------------------------------------- mobile view switch
  function setView(v) {
    document.body.dataset.view = v;
    if (v === 'map') setTimeout(() => map.invalidateSize(), 0);
  }
  $$('.mobile-tabs [data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  // ---------------------------------------------------------------- sync between open tabs
  window.addEventListener('storage', (e) => {
    if (e.key === STORE_KEY) { listings = load(STORE_KEY, []); render(); }
    if (e.key === SETTINGS_KEY) { settings = load(SETTINGS_KEY, settings); renderRefMarker(); render(); }
  });

  // ---------------------------------------------------------------- boot
  function fitToListings() {
    const pts = listings.filter(hasLoc).map((l) => [l.lat, l.lng]);
    if (settings.ref) pts.push([settings.ref.lat, settings.ref.lng]);
    if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
    else if (pts.length === 1) map.setView(pts[0], 15);
  }

  renderRefMarker();
  render();
  fitToListings();
})();
