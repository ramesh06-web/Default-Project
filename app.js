/* ============================================================
   SmartRemind — vanilla JS application
   All state is persisted in localStorage. No backend required.
   ============================================================ */
(function () {
  'use strict';

  /* ----------------------------------------------------------
     Constants
     ---------------------------------------------------------- */
  const KEYS = {
    reminders: 'smartremind.reminders.v1',
    categories: 'smartremind.categories.v1',
    settings: 'smartremind.settings.v1'
  };

  const PRIORITIES = {
    high: { label: 'High', color: '#dc4c5a' },
    medium: { label: 'Medium', color: '#d98324' },
    low: { label: 'Low', color: '#3d70d6' }
  };

  const RECURRENCE = [
    { value: 'none', label: 'Does not repeat' },
    { value: 'daily', label: 'Every day' },
    { value: 'weekly', label: 'Every week' },
    { value: 'monthly', label: 'Every month' },
    { value: 'yearly', label: 'Every year' }
  ];

  const SNOOZE_OPTIONS = [
    { value: 5, label: '5 minutes' },
    { value: 10, label: '10 minutes' },
    { value: 15, label: '15 minutes' },
    { value: 30, label: '30 minutes' },
    { value: 60, label: '1 hour' },
    { value: 1440, label: '1 day' }
  ];

  const DEFAULT_CATEGORIES = [
    { id: 'work', name: 'Work', color: '#5b5bd6' },
    { id: 'personal', name: 'Personal', color: '#16a38a' },
    { id: 'health', name: 'Health', color: '#e0714f' },
    { id: 'finance', name: 'Finance', color: '#3d70d6' },
    { id: 'other', name: 'Other', color: '#8a91a0' }
  ];

  const DEFAULT_SETTINGS = {
    theme: 'light',
    notifications: true,
    snoozeMinutes: 15
  };

  const VIEW_META = {
    dashboard: { title: 'Dashboard', subtitle: 'A calm overview of everything ahead.' },
    reminders: { title: 'Reminders', subtitle: 'Create, organize and track every task.' },
    calendar: { title: 'Calendar', subtitle: 'See your schedule month by month.' },
    settings: { title: 'Settings', subtitle: 'Make the app work the way you do.' }
  };

  const VIEWS = Object.keys(VIEW_META);
  const MAX_SCAN = 6000;
  const DAY_MS = 86400000;

  /* ----------------------------------------------------------
     Tiny helpers
     ---------------------------------------------------------- */
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const pad = (n) => String(n).padStart(2, '0');

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'r-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

  function parseDateInput(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(y, m - 1, d, 0, 0, 0, 0);
    if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
    return date;
  }

  function parseDateTime(dateStr, timeStr) {
    const day = parseDateInput(dateStr);
    if (!day || typeof timeStr !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr)) return null;
    const [h, min] = timeStr.split(':').map(Number);
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, min, 0, 0);
  }

  function toDateInput(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function toTimeInput(date) { return pad(date.getHours()) + ':' + pad(date.getMinutes()); }

  function startOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0); }
  function endOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999); }
  function sameDay(a, b) { return a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }

  function formatDate(date, options) {
    if (!date || isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(undefined, options || { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
  }

  function formatTime(date) {
    if (!date || isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
  }

  function formatRelative(date, now = new Date()) {
    if (!date || isNaN(date.getTime())) return '';
    const diff = date.getTime() - now.getTime();
    const abs = Math.abs(diff);
    const suffix = diff >= 0 ? 'in ' : '';
    const ago = diff < 0 ? ' ago' : '';
    if (abs < 60000) return diff >= 0 ? 'soon' : 'just now';
    if (abs < 3600000) { const n = Math.round(abs / 60000); return suffix + n + 'm' + ago; }
    if (abs < DAY_MS) { const n = Math.round(abs / 3600000); return suffix + n + 'h' + ago; }
    const n = Math.round(abs / DAY_MS);
    return suffix + n + 'd' + ago;
  }

  function plural(count, word) { return count + ' ' + word + (count === 1 ? '' : 's'); }

  function icon(name, extraClass) {
    return '<svg class="icon' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  /* ----------------------------------------------------------
     State + persistence
     ---------------------------------------------------------- */
  const state = {
    reminders: [],
    categories: [],
    settings: Object.assign({}, DEFAULT_SETTINGS),
    view: 'dashboard',
    filters: { status: 'all', priority: 'all', category: 'all', search: '', sort: 'due-asc' },
    calendar: { year: new Date().getFullYear(), month: new Date().getMonth(), selected: toDateInput(new Date()) },
    detailId: null,
    formId: null,
    confirmAction: null,
    lastFocus: null,
    notifOpen: false
  };

  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (error) {
      console.warn('SmartRemind: could not read storage', key, error);
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      console.warn('SmartRemind: could not write storage', key, error);
      showToast('Storage is unavailable — changes may not be saved.', 'error');
      return false;
    }
  }

  function validIso(value) {
    if (typeof value !== 'string') return null;
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d.toISOString();
  }

  function sanitizeNotified(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (key) {
      if (/^(occ|snooze):\d+$/.test(key) && typeof raw[key] === 'string') {
        const iso = validIso(raw[key]);
        if (iso) out[key] = iso;
      }
    });
    return out;
  }

  function normalizeReminder(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const date = typeof raw.date === 'string' && parseDateInput(raw.date) ? raw.date : null;
    const time = typeof raw.time === 'string' ? raw.time : '09:00';
    if (!date || !parseDateTime(date, time)) return null;
    const priority = Object.prototype.hasOwnProperty.call(PRIORITIES, raw.priority) ? raw.priority : 'medium';
    const recurring = RECURRENCE.some(function (r) { return r.value === raw.recurring; }) ? raw.recurring : 'none';
    const title = String(raw.title == null ? '' : raw.title).trim().slice(0, 120);
    const completedOccurrences = {};
    if (raw.completedOccurrences && typeof raw.completedOccurrences === 'object' && !Array.isArray(raw.completedOccurrences)) {
      Object.keys(raw.completedOccurrences).forEach(function (key) {
        if (/^\d+$/.test(key)) {
          const iso = validIso(raw.completedOccurrences[key]);
          if (iso) completedOccurrences[key] = iso;
        }
      });
    }
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      title: title || 'Untitled reminder',
      description: String(raw.description == null ? '' : raw.description).slice(0, 1000),
      date: date,
      time: time,
      priority: priority,
      category: typeof raw.category === 'string' && raw.category ? raw.category : 'other',
      recurring: recurring,
      completed: raw.completed === true,
      completedAt: validIso(raw.completedAt),
      notified: sanitizeNotified(raw.notified),
      completedOccurrences: completedOccurrences,
      snoozedUntil: validIso(raw.snoozedUntil),
      createdAt: validIso(raw.createdAt) || new Date().toISOString()
    };
  }

  function normalizeCategory(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name == null ? '' : raw.name).trim().slice(0, 30);
    if (!name) return null;
    const color = /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : '#8a91a0';
    return { id: typeof raw.id === 'string' && raw.id ? raw.id : uid(), name: name, color: color };
  }

  function loadData() {
    const cats = readStore(KEYS.categories, null);
    state.categories = Array.isArray(cats)
      ? cats.map(normalizeCategory).filter(Boolean)
      : DEFAULT_CATEGORIES.map(function (c) { return Object.assign({}, c); });
    if (!state.categories.length) state.categories = DEFAULT_CATEGORIES.map(function (c) { return Object.assign({}, c); });

    const rems = readStore(KEYS.reminders, []);
    state.reminders = Array.isArray(rems) ? rems.map(normalizeReminder).filter(Boolean) : [];

    const settings = readStore(KEYS.settings, {});
    state.settings = Object.assign({}, DEFAULT_SETTINGS, settings && typeof settings === 'object' ? settings : {});
    if (!VIEWS.includes(state.settings.theme)) state.settings.theme = 'light';
    state.settings.notifications = state.settings.notifications !== false;
    state.settings.snoozeMinutes = SNOOZE_OPTIONS.some(function (o) { return o.value === Number(state.settings.snoozeMinutes); })
      ? Number(state.settings.snoozeMinutes) : 15;
  }

  function saveReminders() { writeStore(KEYS.reminders, state.reminders); }
  function saveCategories() { writeStore(KEYS.categories, state.categories); }
  function saveSettings() { writeStore(KEYS.settings, state.settings); }

  function getCategory(id) {
    return state.categories.find(function (c) { return c.id === id; }) ||
      { id: 'other', name: 'Uncategorized', color: '#8a91a0' };
  }

  /* ----------------------------------------------------------
     Recurrence and status calculations
     ---------------------------------------------------------- */
  function occurrenceAt(anchor, type, n) {
    const y = anchor.getFullYear(), m = anchor.getMonth(), d = anchor.getDate();
    const h = anchor.getHours(), min = anchor.getMinutes();
    switch (type) {
      case 'daily': return new Date(y, m, d + n, h, min, 0, 0);
      case 'weekly': return new Date(y, m, d + 7 * n, h, min, 0, 0);
      case 'monthly': {
        const target = new Date(y, m + n, 1, h, min, 0, 0);
        const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
        target.setDate(Math.min(d, last));
        return target;
      }
      case 'yearly': {
        const year = y + n;
        const last = new Date(year, m + 1, 0).getDate();
        return new Date(year, m, Math.min(d, last), h, min, 0, 0);
      }
      default: return new Date(anchor.getTime());
    }
  }

  function getOccurrencesInRange(reminder, start, end) {
    const anchor = parseDateTime(reminder.date, reminder.time);
    if (!anchor || reminder.recurring === 'none') {
      return anchor && anchor >= start && anchor <= end ? [{ date: anchor, key: String(anchor.getTime()) }] : [];
    }
    const out = [];
    for (let n = 0; n < MAX_SCAN; n++) {
      const date = occurrenceAt(anchor, reminder.recurring, n);
      if (date > end) break;
      if (date >= start) out.push({ date: date, key: String(date.getTime()) });
    }
    return out;
  }

  function getNextOccurrence(reminder, after) {
    const anchor = parseDateTime(reminder.date, reminder.time);
    if (!anchor) return null;
    if (reminder.recurring === 'none') return anchor > after ? anchor : null;
    for (let n = 0; n < MAX_SCAN; n++) {
      const date = occurrenceAt(anchor, reminder.recurring, n);
      if (date > after) return date;
    }
    return null;
  }

  function getLastOccurrence(reminder, before) {
    const anchor = parseDateTime(reminder.date, reminder.time);
    if (!anchor || anchor > before) return null;
    if (reminder.recurring === 'none') return anchor;
    let last = anchor;
    for (let n = 1; n < MAX_SCAN; n++) {
      const date = occurrenceAt(anchor, reminder.recurring, n);
      if (date > before) break;
      last = date;
    }
    return last;
  }

  function getEffectiveDue(reminder, now = new Date()) {
    const anchor = parseDateTime(reminder.date, reminder.time);
    if (!anchor) return null;
    if (reminder.recurring === 'none') return anchor;
    if (anchor > now) return anchor;
    return getNextOccurrence(reminder, now) || anchor;
  }

  function getStatus(reminder, now = new Date()) {
    if (reminder.completed) return 'completed';
    const due = getEffectiveDue(reminder, now);
    if (!due) return 'upcoming';
    if (due.getTime() < now.getTime()) return 'overdue';
    if (sameDay(due, now)) return 'today';
    return 'upcoming';
  }

  function getCompletedCount(reminder) {
    return reminder.completed ? 1 : Object.keys(reminder.completedOccurrences || {}).length;
  }

  function recurrenceLabel(value) {
    const found = RECURRENCE.find(function (r) { return r.value === value; });
    return found ? found.label : 'Does not repeat';
  }

  function getStats(now = new Date()) {
    const stats = { total: state.reminders.length, active: 0, overdue: 0, today: 0, upcoming: 0, completed: 0, next7: 0, byCategory: {} };
    const horizon = new Date(now.getTime() + 7 * DAY_MS);
    state.categories.forEach(function (c) { stats.byCategory[c.id] = 0; });
    state.reminders.forEach(function (r) {
      const status = getStatus(r, now);
      stats.byCategory[r.category] = (stats.byCategory[r.category] || 0) + 1;
      if (status === 'completed') {
        stats.completed += getCompletedCount(r);
      } else {
        stats.active++;
        if (status === 'overdue') stats.overdue++;
        else if (status === 'today') stats.today++;
        else stats.upcoming++;
        const due = getEffectiveDue(r, now);
        if (due && due <= horizon) stats.next7++;
      }
    });
    return stats;
  }

  function getFilteredReminders() {
    const now = new Date();
    const f = state.filters;
    const term = f.search.trim().toLowerCase();
    const list = state.reminders.filter(function (r) {
      if (f.status !== 'all' && getStatus(r, now) !== f.status) return false;
      if (f.priority !== 'all' && r.priority !== f.priority) return false;
      if (f.category !== 'all' && r.category !== f.category) return false;
      if (term) {
        const haystack = (r.title + ' ' + r.description + ' ' + getCategory(r.category).name).toLowerCase();
        if (haystack.indexOf(term) === -1) return false;
      }
      return true;
    });

    const dueTime = function (r) {
      const due = getEffectiveDue(r, now);
      return due ? due.getTime() : Number.MAX_SAFE_INTEGER;
    };
    const priorityRank = { high: 0, medium: 1, low: 2 };

    list.sort(function (a, b) {
      switch (f.sort) {
        case 'due-desc': return dueTime(b) - dueTime(a);
        case 'priority': return priorityRank[a.priority] - priorityRank[b.priority] || dueTime(a) - dueTime(b);
        case 'created': return new Date(b.createdAt) - new Date(a.createdAt);
        case 'title': return a.title.localeCompare(b.title);
        default: return dueTime(a) - dueTime(b);
      }
    });
    return list;
  }

  /* ----------------------------------------------------------
     Toast feedback
     ---------------------------------------------------------- */
  function showToast(message, type = 'success') {
    const region = $('#toastRegion');
    if (!region) return;
    const icons = { success: 'check', error: 'alert', info: 'bell', warning: 'clock' };
    const el = document.createElement('div');
    el.className = 'toast ' + (icons[type] ? type : 'info');
    el.innerHTML = '<span class="toast-icon">' + icon(icons[type] || 'bell') + '</span>' +
      '<span>' + escapeHtml(message) + '</span>' +
      '<button type="button" aria-label="Dismiss notification">' + icon('x') + '</button>';
    el.querySelector('button').addEventListener('click', function () { dismissToast(el); });
    region.appendChild(el);
    while (region.children.length > 4) region.removeChild(region.firstElementChild);
    window.setTimeout(function () { dismissToast(el); }, 4200);
    return el;
  }

  function dismissToast(el) {
    if (!el || el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    window.setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
  }

  function withBusy(button, task) {
    if (!button || button.classList.contains('is-busy')) return;
    button.classList.add('is-busy');
    window.setTimeout(function () {
      try { task(); } finally { button.classList.remove('is-busy'); }
    }, 220);
  }

  /* ----------------------------------------------------------
     Reusable markup
     ---------------------------------------------------------- */
  function emptyState(title, message, actionLabel, action) {
    return '<div class="empty-state">' +
      '<div class="empty-icon">' + icon('spark') + '</div>' +
      '<h3>' + escapeHtml(title) + '</h3><p>' + escapeHtml(message) + '</p>' +
      (action ? '<button type="button" class="btn btn-primary btn-sm" data-action="' + action + '">' + escapeHtml(actionLabel) + '</button>' : '') +
      '</div>';
  }

  function dueMeta(reminder, now) {
    const due = getEffectiveDue(reminder, now);
    if (!due) return 'No date';
    return formatDate(due, { month: 'short', day: 'numeric' }) + ' · ' + formatTime(due) +
      ' <span data-relative="' + due.getTime() + '">' + escapeHtml(formatRelative(due, now)) + '</span>';
  }

  function statusBadge(reminder, now) {
    const status = getStatus(reminder, now);
    if (status === 'completed') return '<span class="badge badge-done">' + icon('check') + 'Completed</span>';
    if (reminder.snoozedUntil && new Date(reminder.snoozedUntil) > now) return '<span class="badge badge-snoozed">' + icon('snooze') + 'Snoozed</span>';
    if (status === 'overdue') return '<span class="badge badge-overdue">' + icon('alert') + 'Overdue</span>';
    if (status === 'today') return '<span class="badge badge-today">' + icon('clock') + 'Today</span>';
    return '';
  }

  function reminderRowHTML(reminder, now) {
    const cat = getCategory(reminder.category);
    const status = getStatus(reminder, now);
    const doneCount = getCompletedCount(reminder);
    return '<article class="reminder-row' + (reminder.completed ? ' is-done' : '') + '" style="--row-accent:' + escapeHtml(cat.color) + '" data-id="' + escapeHtml(reminder.id) + '">' +
      '<button type="button" class="check-btn' + (reminder.completed ? ' is-checked' : '') + '" data-action="toggle-complete" data-id="' + escapeHtml(reminder.id) + '" aria-label="' + (reminder.completed ? 'Mark as not completed: ' : 'Mark as completed: ') + escapeHtml(reminder.title) + '" title="Mark complete">' + icon('check') + '</button>' +
      '<div class="reminder-main">' +
        '<div class="reminder-title-row">' +
          '<button type="button" class="reminder-title" data-action="open-detail" data-id="' + escapeHtml(reminder.id) + '">' + escapeHtml(reminder.title) + '</button>' +
          '<span class="badge badge-' + reminder.priority + '">' + icon('flag') + PRIORITIES[reminder.priority].label + '</span>' +
          statusBadge(reminder, now) +
        '</div>' +
        (reminder.description ? '<p class="reminder-desc">' + escapeHtml(reminder.description) + '</p>' : '') +
        '<div class="reminder-meta">' +
          '<span class="meta-item">' + icon('clock') + dueMeta(reminder, now) + '</span>' +
          '<span class="meta-item badge badge-cat"><span class="cat-dot" style="background:' + escapeHtml(cat.color) + '"></span>' + escapeHtml(cat.name) + '</span>' +
          (reminder.recurring !== 'none' ? '<span class="meta-item">' + icon('repeat') + recurrenceLabel(reminder.recurring) + (doneCount ? ' · ' + plural(doneCount, 'cycle') + ' done' : '') + '</span>' : '') +
          (status === 'completed' && reminder.completedAt ? '<span class="meta-item">' + icon('check') + 'Done ' + escapeHtml(formatDate(new Date(reminder.completedAt), { month: 'short', day: 'numeric' })) + '</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="reminder-actions">' +
        (reminder.completed ? '' : '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="snooze" data-id="' + escapeHtml(reminder.id) + '" aria-label="Snooze: ' + escapeHtml(reminder.title) + '" title="Snooze">' + icon('snooze') + '</button>') +
        '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="edit" data-id="' + escapeHtml(reminder.id) + '" aria-label="Edit: ' + escapeHtml(reminder.title) + '" title="Edit">' + icon('edit') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="delete" data-id="' + escapeHtml(reminder.id) + '" aria-label="Delete: ' + escapeHtml(reminder.title) + '" title="Delete">' + icon('trash') + '</button>' +
      '</div>' +
    '</article>';
  }

  /* ----------------------------------------------------------
     View rendering
     ---------------------------------------------------------- */
  function renderDashboard() {
    const now = new Date();
    const stats = getStats(now);
    const active = state.reminders.filter(function (r) { return !r.completed; });
    const sorted = active.slice().sort(function (a, b) {
      const da = getEffectiveDue(a, now), db = getEffectiveDue(b, now);
      return (da ? da.getTime() : Infinity) - (db ? db.getTime() : Infinity);
    });
    const overdue = sorted.filter(function (r) { return getStatus(r, now) === 'overdue'; });
    const upcoming = sorted.filter(function (r) { return getStatus(r, now) !== 'overdue'; }).slice(0, 5);
    const doneTotal = stats.completed;
    const pct = stats.total ? Math.round((doneTotal / (stats.active + doneTotal)) * 100) : 0;
    const hour = now.getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const maxCat = Math.max(1, Object.keys(stats.byCategory).reduce(function (m, k) { return Math.max(m, stats.byCategory[k]); }, 0));

    let html = '<div class="welcome-banner"><div>' +
      '<h2>' + greeting + '.</h2>' +
      '<p>' + (stats.overdue ? 'You have ' + plural(stats.overdue, 'overdue reminder') + ' to catch up on.' : stats.today ? 'You have ' + plural(stats.today, 'reminder') + ' on the calendar today.' : 'Your schedule is clear. Enjoy the calm.') + '</p>' +
      '</div><button type="button" class="btn btn-sm" data-action="new-reminder">' + icon('plus') + 'Quick add</button></div>';

    html += '<div class="stats-grid">' +
      statCard('accent', 'list', stats.active, 'Active reminders') +
      statCard('info', 'clock', stats.today, 'Due today') +
      statCard('danger', 'alert', stats.overdue, 'Overdue') +
      statCard('success', 'check', stats.completed, 'Completed') +
      '</div>';

    html += '<div class="dash-grid"><div class="dash-stack">' +
      '<section class="card"><div class="section-head" style="padding:20px 20px 0"><div><h2>Upcoming</h2><p class="section-sub">Your next ' + plural(upcoming.length, 'item') + '</p></div>' +
      '<button type="button" class="text-btn" data-action="go-reminders">View all ' + icon('arrow-right') + '</button></div>' +
      '<div class="panel-body">' + (upcoming.length ? '<div class="reminder-list">' + upcoming.map(function (r) { return reminderRowHTML(r, now); }).join('') + '</div>' : emptyState('All caught up', 'Nothing is coming up right now. Add a reminder to get started.', 'New reminder', 'new-reminder')) + '</div></section>' +
      '<section class="card"><div class="section-head" style="padding:20px 20px 0"><div><h2>Needs attention</h2><p class="section-sub">Past-due items waiting for you</p></div></div>' +
      '<div class="panel-body">' + (overdue.length ? '<div class="reminder-list">' + overdue.slice(0, 4).map(function (r) { return reminderRowHTML(r, now); }).join('') + '</div>' : emptyState('Nothing overdue', 'You are staying on top of everything. Keep it up!')) + '</div></section>' +
      '</div><div class="dash-stack">' +
      '<section class="card card-pad"><div class="section-head"><div><h2>Progress</h2><p class="section-sub">Completion overview</p></div></div>' +
      '<div class="progress-row"><div class="donut" style="--pct:' + pct + '"><div class="donut-label"><strong>' + pct + '%</strong><span>done</span></div></div>' +
      '<div class="progress-copy"><h3>' + plural(doneTotal, 'task') + ' finished</h3><p>Out of ' + plural(stats.total, 'total reminder') + '</p><div class="progress-track"><span style="width:' + pct + '%"></span></div></div></div></section>' +
      '<section class="card card-pad"><div class="section-head"><div><h2>By category</h2><p class="section-sub">Where your tasks live</p></div></div>' +
      (stats.total ? state.categories.map(function (c) {
        const count = stats.byCategory[c.id] || 0;
        return '<div class="category-bar"><span class="cat-dot" style="background:' + escapeHtml(c.color) + '"></span>' +
          '<span class="category-bar-name">' + escapeHtml(c.name) + '</span>' +
          '<span class="progress-track"><span style="width:' + Math.round((count / maxCat) * 100) + '%;background:' + escapeHtml(c.color) + '"></span></span>' +
          '<span class="category-bar-count">' + count + '</span></div>';
      }).join('') : '<p style="font-size:12px;color:var(--muted);margin:0">No reminders yet.</p>') +
      '</section></div></div>';

    $('#view-dashboard').innerHTML = html;
  }

  function statCard(tone, iconName, value, label) {
    return '<div class="card stat-card"><div class="stat-icon ' + tone + '">' + icon(iconName) + '</div>' +
      '<div class="stat-body"><strong class="stat-value">' + value + '</strong><span class="stat-label">' + label + '</span></div></div>';
  }

  function renderReminders() {
    const options = function (items, selected, allLabel) {
      return '<option value="all">' + allLabel + '</option>' + items.map(function (item) {
        return '<option value="' + escapeHtml(item.value) + '"' + (selected === item.value ? ' selected' : '') + '>' + escapeHtml(item.label) + '</option>';
      }).join('');
    };
    const statusOptions = [
      { value: 'all', label: 'All' }, { value: 'today', label: 'Today' },
      { value: 'upcoming', label: 'Upcoming' }, { value: 'overdue', label: 'Overdue' },
      { value: 'completed', label: 'Completed' }
    ];
    const html = '<div class="toolbar">' +
      '<div class="search-field">' + icon('search') +
        '<input type="search" id="searchInput" placeholder="Search reminders…" value="' + escapeHtml(state.filters.search) + '" aria-label="Search reminders">' +
        (state.filters.search ? '<button type="button" class="search-clear" data-action="clear-search" aria-label="Clear search">' + icon('x') + '</button>' : '') +
      '</div>' +
      '<div class="segmented" role="group" aria-label="Filter by status">' + statusOptions.map(function (o) {
        return '<button type="button" class="' + (state.filters.status === o.value ? 'is-active' : '') + '" data-action="filter-status" data-value="' + o.value + '" aria-pressed="' + (state.filters.status === o.value) + '">' + o.label + '</button>';
      }).join('') + '</div>' +
      '<select class="select-field" id="priorityFilter" aria-label="Filter by priority">' + options(Object.keys(PRIORITIES).map(function (p) { return { value: p, label: PRIORITIES[p].label + ' priority' }; }), state.filters.priority, 'All priorities') + '</select>' +
      '<select class="select-field" id="categoryFilter" aria-label="Filter by category">' + options(state.categories.map(function (c) { return { value: c.id, label: c.name }; }), state.filters.category, 'All categories') + '</select>' +
      '<select class="select-field" id="sortSelect" aria-label="Sort reminders">' +
        [
          { value: 'due-asc', label: 'Due: soonest' }, { value: 'due-desc', label: 'Due: latest' },
          { value: 'priority', label: 'Priority' }, { value: 'created', label: 'Newest first' }, { value: 'title', label: 'Title A–Z' }
        ].map(function (o) { return '<option value="' + o.value + '"' + (state.filters.sort === o.value ? ' selected' : '') + '>' + o.label + '</option>'; }).join('') +
      '</select>' +
      '<span class="toolbar-count" id="reminderCount"></span>' +
      '</div><div id="reminderListInner"></div>';

    $('#view-reminders').innerHTML = html;
    renderReminderList();
  }

  function renderReminderList() {
    const inner = $('#reminderListInner');
    const count = $('#reminderCount');
    if (!inner) return;
    const list = getFilteredReminders();
    const now = new Date();
    if (count) count.textContent = plural(list.length, 'reminder') + (state.reminders.length !== list.length ? ' of ' + state.reminders.length : '');
    if (!list.length) {
      const filtered = state.filters.search || state.filters.status !== 'all' || state.filters.priority !== 'all' || state.filters.category !== 'all';
      inner.innerHTML = filtered
        ? emptyState('No matches', 'Try a different search or clear the filters to see more reminders.', 'Clear filters', 'clear-filters')
        : emptyState('No reminders yet', 'Create your first reminder and it will show up right here.', 'Create reminder', 'new-reminder');
      return;
    }
    inner.innerHTML = '<div class="reminder-list">' + list.map(function (r) { return reminderRowHTML(r, now); }).join('') + '</div>';
  }

  function remindersOnDate(date) {
    const start = startOfDay(date), end = endOfDay(date);
    const out = [];
    state.reminders.forEach(function (r) {
      getOccurrencesInRange(r, start, end).forEach(function (occ) {
        out.push({ reminder: r, date: occ.date, key: occ.key });
      });
    });
    return out.sort(function (a, b) { return a.date - b.date; });
  }

  function renderCalendar() {
    const c = state.calendar;
    const first = new Date(c.year, c.month, 1);
    const gridStart = new Date(c.year, c.month, 1 - first.getDay());
    const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(first);
    const today = new Date();
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    let cells = '';
    for (let i = 0; i < 42; i++) {
      const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const key = toDateInput(date);
      const items = remindersOnDate(date);
      const dots = items.slice(0, 3).map(function (item) {
        return '<span class="cal-dot" style="background:' + escapeHtml(getCategory(item.reminder.category).color) + '"></span>';
      }).join('');
      cells += '<button type="button" class="cal-cell' + (date.getMonth() !== c.month ? ' is-outside' : '') +
        (sameDay(date, today) ? ' is-today' : '') + (c.selected === key ? ' is-selected' : '') +
        '" data-action="select-day" data-date="' + key + '" aria-label="' + escapeHtml(formatDate(date)) + ', ' + plural(items.length, 'reminder') + '">' +
        '<span class="cal-daynum">' + date.getDate() + '</span>' +
        '<span class="cal-dots">' + dots + '</span>' +
        (items.length > 3 ? '<span class="cal-more">+' + (items.length - 3) + ' more</span>' : '') +
        '</button>';
    }

    const html = '<div class="calendar-layout"><section class="card card-pad">' +
      '<div class="calendar-head"><h2>' + monthLabel + '</h2><div class="calendar-nav">' +
      '<button type="button" class="btn btn-icon btn-sm" data-action="cal-prev" aria-label="Previous month">' + icon('chevron-left') + '</button>' +
      '<button type="button" class="btn btn-sm" data-action="cal-today">Today</button>' +
      '<button type="button" class="btn btn-icon btn-sm" data-action="cal-next" aria-label="Next month">' + icon('chevron-right') + '</button>' +
      '</div></div>' +
      '<div class="cal-weekdays">' + weekdays.map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</div>' +
      '<div class="cal-grid">' + cells + '</div></section>' +
      '<aside class="card card-pad day-panel" id="dayPanel"></aside></div>';

    $('#view-calendar').innerHTML = html;
    renderDayPanel();
  }

  function renderDayPanel() {
    const panel = $('#dayPanel');
    if (!panel) return;
    const date = parseDateInput(state.calendar.selected) || new Date();
    const items = remindersOnDate(date);
    const isToday = sameDay(date, new Date());
    panel.innerHTML = '<div class="section-head"><div><h2 class="day-panel-date">' + formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' }) + '</h2>' +
      '<p class="day-panel-sub">' + (isToday ? 'Today · ' : '') + plural(items.length, 'reminder') + '</p></div></div>' +
      (items.length ? items.map(function (item) {
        const r = item.reminder;
        const cat = getCategory(r.category);
        const isDone = r.completed || !!r.completedOccurrences[item.key];
        return '<button type="button" class="mini-row" data-action="open-detail" data-id="' + escapeHtml(r.id) + '">' +
          '<span class="mini-bar" style="background:' + escapeHtml(isDone ? 'var(--success)' : cat.color) + '"></span>' +
          '<span><strong>' + escapeHtml(r.title) + '</strong><span>' + formatTime(item.date) + ' · ' + escapeHtml(cat.name) + (isDone ? ' · done' : '') + '</span></span></button>';
      }).join('') : emptyState('Nothing here', 'No reminders scheduled for this day.', 'Add one', 'new-reminder')) +
      '<button type="button" class="btn btn-block btn-sm" style="margin-top:14px" data-action="new-reminder" data-date="' + escapeHtml(state.calendar.selected) + '">' + icon('plus') + 'Add reminder</button>';
  }

  function renderSettings() {
    const notificationSupported = typeof Notification !== 'undefined';
    const permission = notificationSupported ? Notification.permission : 'unsupported';
    let permissionClass = '', permissionText = '';
    if (!notificationSupported) {
      permissionText = 'This browser does not support desktop notifications. In-app alerts will still work.';
    } else if (permission === 'granted') {
      permissionClass = 'granted';
      permissionText = 'Browser notifications are allowed. You will be alerted even when this tab is in the background.';
    } else if (permission === 'denied') {
      permissionClass = 'denied';
      permissionText = 'Notifications are blocked in your browser settings. Change the site permission to re-enable them.';
    } else {
      permissionText = 'Allow notifications to receive alerts when a reminder is due.';
    }

    const html = '<div class="settings-grid">' +
      '<section class="settings-panel card"><h2>Appearance</h2><p class="panel-hint">Choose how SmartRemind looks on this device.</p>' +
      '<div class="setting-row"><div class="setting-label"><strong>Theme</strong><span>Switch between light and dark.</span></div>' +
      '<div class="theme-options">' +
      themeOption('light', 'Light', 'sun', 'swatch-light') +
      themeOption('dark', 'Dark', 'moon', 'swatch-dark') +
      themeOption('auto', 'Auto', 'settings', 'swatch-auto') +
      '</div></div></section>' +

      '<section class="settings-panel card"><h2>Notifications</h2><p class="panel-hint">Control how you are reminded.</p>' +
      '<div class="setting-row"><div class="setting-label"><strong>Desktop alerts</strong><span>Show a browser notification when due.</span></div>' +
      '<label class="switch"><input type="checkbox" data-setting="notifications"' + (state.settings.notifications ? ' checked' : '') + ' aria-label="Desktop alerts"><span class="switch-slider"></span></label></div>' +
      '<div class="setting-row"><div class="setting-label"><strong>Snooze length</strong><span>Default delay when you snooze.</span></div>' +
      '<select class="select-field" data-setting="snoozeMinutes" aria-label="Default snooze length">' + SNOOZE_OPTIONS.map(function (o) {
        return '<option value="' + o.value + '"' + (state.settings.snoozeMinutes === o.value ? ' selected' : '') + '>' + o.label + '</option>';
      }).join('') + '</select></div>' +
      '<div class="permission-note ' + permissionClass + '">' + permissionText + '</div>' +
      '<div class="data-actions" style="margin-top:12px">' +
      (permission === 'default' ? '<button type="button" class="btn btn-primary btn-sm" data-action="request-permission">Enable notifications</button>' : '') +
      (permission === 'granted' ? '<button type="button" class="btn btn-sm" data-action="test-notification">Send test alert</button>' : '') +
      '</div></section>' +

      '<section class="settings-panel card"><h2>Categories</h2><p class="panel-hint">Organize reminders by area of life.</p>' +
      '<div class="cat-list">' + state.categories.map(function (c) {
        const count = state.reminders.filter(function (r) { return r.category === c.id; }).length;
        return '<div class="cat-item"><span class="cat-dot" style="background:' + escapeHtml(c.color) + '"></span>' +
          '<span class="cat-item-name">' + escapeHtml(c.name) + '</span>' +
          '<span class="cat-item-count">' + count + '</span>' +
          '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="delete-category" data-id="' + escapeHtml(c.id) + '" aria-label="Delete category ' + escapeHtml(c.name) + '">' + icon('trash') + '</button></div>';
      }).join('') + '</div>' +
      '<form id="categoryForm" class="cat-add" novalidate>' +
      '<input type="text" id="newCategoryName" placeholder="New category name" maxlength="30" aria-label="New category name">' +
      '<input type="color" id="newCategoryColor" value="#5b5bd6" aria-label="New category color">' +
      '<button type="submit" class="btn btn-primary btn-sm">' + icon('plus') + 'Add</button></form></section>' +

      '<section class="settings-panel card"><h2>Your data</h2><p class="panel-hint">Everything is stored locally in this browser.</p>' +
      '<div class="data-actions">' +
      '<button type="button" class="btn btn-sm" data-action="export-data">' + icon('download') + 'Export JSON</button>' +
      '<button type="button" class="btn btn-sm" data-action="import-data">' + icon('upload') + 'Import JSON</button>' +
      '<button type="button" class="btn btn-danger btn-sm" data-action="clear-data">' + icon('trash') + 'Clear all data</button>' +
      '</div><div class="permission-note" style="margin-top:14px">' + plural(state.reminders.length, 'reminder') + ' saved locally. Export a backup before clearing or switching browsers.</div>' +
      '</section></div>';

    $('#view-settings').innerHTML = html;
  }

  function themeOption(value, label, iconName, swatch) {
    return '<button type="button" class="theme-option' + (state.settings.theme === value ? ' is-active' : '') + '" data-action="set-theme" data-theme="' + value + '" aria-pressed="' + (state.settings.theme === value) + '">' +
      '<span class="theme-swatch ' + swatch + '">' + icon(iconName) + '</span>' + label + '</button>';
  }

  function renderActiveView(keepFocus) {
    const search = $('#searchInput');
    const focusSearch = keepFocus && search && document.activeElement === search;
    const caret = focusSearch ? search.selectionStart : null;

    VIEWS.forEach(function (view) { $('#view-' + view).hidden = view !== state.view; });
    $$('[data-view]').forEach(function (btn) {
      const active = btn.dataset.view === state.view;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    $('#pageTitle').textContent = VIEW_META[state.view].title;
    $('#pageSubtitle').textContent = VIEW_META[state.view].subtitle;

    switch (state.view) {
      case 'reminders': renderReminders(); break;
      case 'calendar': renderCalendar(); break;
      case 'settings': renderSettings(); break;
      default: renderDashboard();
    }
    updateNavCount();
    updateBell();

    if (focusSearch) {
      const input = $('#searchInput');
      if (input) { input.focus(); if (caret !== null) input.setSelectionRange(caret, caret); }
    }
  }

  function updateNavCount() {
    const count = state.reminders.filter(function (r) { return !r.completed; }).length;
    const badge = $('#navActiveCount');
    if (badge) { badge.textContent = count; badge.hidden = count === 0; }
  }

  function navigate(view) {
    if (!VIEWS.includes(view)) view = 'dashboard';
    if (location.hash === '#' + view) {
      state.view = view;
      renderActiveView();
    } else {
      location.hash = view;
    }
    closeNotificationPanel();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ----------------------------------------------------------
     Notifications
     ---------------------------------------------------------- */
  function permissionStatus() {
    return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  }

  function requestNotificationPermission() {
    if (!('Notification' in window)) {
      showToast('This browser does not support desktop notifications.', 'warning');
      return;
    }
    if (Notification.permission === 'granted') { showToast('Notifications are already enabled.', 'info'); return; }
    if (Notification.permission === 'denied') {
      showToast('Notifications are blocked. Allow them in your browser site settings.', 'warning');
      return;
    }
    try {
      const result = Notification.requestPermission(function (granted) {
        if (granted === 'granted') { showToast('Notifications enabled.', 'success'); renderActiveView(); }
        else showToast('Notifications were not enabled.', 'warning');
      });
      if (result && typeof result.then === 'function') {
        result.then(function (granted) {
          if (granted === 'granted') { showToast('Notifications enabled.', 'success'); renderActiveView(); }
          else showToast('Notifications were not enabled.', 'warning');
        }).catch(function () { showToast('Could not request notification permission.', 'error'); });
      }
    } catch (error) {
      showToast('Could not request notification permission.', 'error');
    }
  }

  function sendBrowserNotification(title, body, reminderId) {
    if (!state.settings.notifications || permissionStatus() !== 'granted') return;
    try {
      const notification = new Notification(title, {
        body: body,
        tag: 'smartremind-' + reminderId,
        renotify: true,
        silent: false
      });
      notification.onclick = function () {
        window.focus();
        navigate('reminders');
        openDetail(reminderId);
        notification.close();
      };
    } catch (error) {
      console.warn('SmartRemind: notification failed', error);
    }
  }

  function pruneNotified(reminder) {
    const cutoff = Date.now() - 30 * DAY_MS;
    const entries = Object.keys(reminder.notified).filter(function (key) {
      return new Date(reminder.notified[key]).getTime() >= cutoff;
    });
    entries.sort(function (a, b) { return new Date(reminder.notified[a]) - new Date(reminder.notified[b]); });
    const keep = entries.slice(-50);
    const next = {};
    keep.forEach(function (key) { next[key] = reminder.notified[key]; });
    reminder.notified = next;
  }

  function checkDue() {
    const now = new Date();
    let changed = false;
    let fired = 0;

    state.reminders.forEach(function (r) {
      if (r.completed) return;
      let snoozeExpired = false;
      if (r.snoozedUntil) {
        const snoozed = new Date(r.snoozedUntil);
        if (!isNaN(snoozed.getTime())) {
          if (snoozed.getTime() > now.getTime()) return;
          r.snoozedUntil = null;
          snoozeExpired = true;
          changed = true;
        } else {
          r.snoozedUntil = null;
          changed = true;
        }
      }

      const occurrence = r.recurring === 'none' ? parseDateTime(r.date, r.time) : getLastOccurrence(r, now);
      if (!occurrence || occurrence.getTime() > now.getTime()) return;
      if (!snoozeExpired && now.getTime() - occurrence.getTime() > DAY_MS) return;

      const key = (snoozeExpired ? 'snooze:' : 'occ:') + occurrence.getTime();
      if (r.notified[key]) return;
      if (fired >= 4) return; // remaining alerts fire on the next tick

      r.notified[key] = now.toISOString();
      fired++;
      changed = true;
      pruneNotified(r);

      const cat = getCategory(r.category);
      const body = (snoozeExpired ? 'Snooze finished — ' : '') +
        formatDate(occurrence, { month: 'short', day: 'numeric' }) + ' at ' + formatTime(occurrence) + ' · ' + cat.name;
      showToast(r.title + ' — ' + (snoozeExpired ? 'snooze is over' : 'it’s time'), 'info');
      sendBrowserNotification(r.title, body, r.id);
    });

    if (changed) {
      saveReminders();
      renderActiveView(true);
    }
    updateRelativeTimes(now);
    updateBell();
  }

  function updateRelativeTimes(now) {
    $$('[data-relative]').forEach(function (el) {
      const date = new Date(Number(el.dataset.relative));
      if (!isNaN(date.getTime())) el.textContent = formatRelative(date, now);
    });
  }

  function updateBell() {
    const badge = $('#bellBadge');
    if (!badge) return;
    const now = new Date();
    const overdue = state.reminders.filter(function (r) { return getStatus(r, now) === 'overdue'; }).length;
    badge.textContent = overdue > 9 ? '9+' : String(overdue);
    badge.hidden = overdue === 0;
    const btn = $('#bellBtn');
    if (btn) btn.setAttribute('aria-label', overdue ? 'Notifications, ' + plural(overdue, 'overdue reminder') : 'Notifications');
    if (state.notifOpen) renderNotificationPanel();
  }

  function renderNotificationPanel() {
    const panel = $('#notificationPanel');
    if (!panel) return;
    const now = new Date();
    const horizon = new Date(now.getTime() + 7 * DAY_MS);
    const items = state.reminders.filter(function (r) {
      if (r.completed) return false;
      const due = getEffectiveDue(r, now);
      return due && due <= horizon;
    }).sort(function (a, b) {
      return getEffectiveDue(a, now) - getEffectiveDue(b, now);
    }).slice(0, 8);
    panel.innerHTML = '<div class="notif-head">Alerts · next 7 days</div>' +
      (items.length ? items.map(function (r) {
        const status = getStatus(r, now);
        const due = getEffectiveDue(r, now);
        const color = status === 'overdue' ? 'var(--danger)' : getCategory(r.category).color;
        return '<button type="button" class="notif-item" data-action="open-detail" data-id="' + escapeHtml(r.id) + '">' +
          '<span class="notif-dot" style="background:' + escapeHtml(color) + '"></span>' +
          '<span><strong>' + escapeHtml(r.title) + '</strong><span>' + (status === 'overdue' ? 'Overdue · ' : '') +
          escapeHtml(formatDate(due, { month: 'short', day: 'numeric' })) + ' · ' + formatTime(due) + '</span></span></button>';
      }).join('') : '<div style="padding:14px 10px;font-size:12px;color:var(--muted)">No alerts in the next 7 days.</div>');
  }

  function toggleNotificationPanel(force) {
    const panel = $('#notificationPanel');
    const btn = $('#bellBtn');
    if (!panel || !btn) return;
    state.notifOpen = typeof force === 'boolean' ? force : !state.notifOpen;
    panel.hidden = !state.notifOpen;
    btn.setAttribute('aria-expanded', String(state.notifOpen));
    if (state.notifOpen) { renderNotificationPanel(); }
  }

  function closeNotificationPanel() {
    if (state.notifOpen) toggleNotificationPanel(false);
  }

  /* ----------------------------------------------------------
     Modal system
     ---------------------------------------------------------- */
  function openModal(html, label) {
    state.lastFocus = document.activeElement;
    const root = $('#modalRoot');
    root.innerHTML = '<div class="modal-overlay" data-action="overlay-close"><div class="modal" role="dialog" aria-modal="true" aria-label="' + escapeHtml(label) + '">' + html + '</div></div>';
    document.body.style.overflow = 'hidden';
    const focusable = $('[autofocus]', root) || $('.modal input, .modal select, .modal textarea, .modal button', root);
    if (focusable) focusable.focus();
  }

  function closeModal() {
    $('#modalRoot').innerHTML = '';
    document.body.style.overflow = '';
    state.detailId = null;
    state.formId = null;
    state.confirmAction = null;
    if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
    state.lastFocus = null;
  }

  function openConfirm(options) {
    state.confirmAction = options.onConfirm;
    openModal('<div class="modal-head"><div><h2>' + escapeHtml(options.title) + '</h2><p>Please confirm this action.</p></div>' +
      '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Close dialog">' + icon('x') + '</button></div>' +
      '<div class="modal-body"><p style="margin:0;font-size:13px;color:var(--muted)">' + escapeHtml(options.message) + '</p></div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-action="close-modal">Cancel</button>' +
      '<button type="button" class="btn ' + (options.danger ? 'btn-danger' : 'btn-primary') + '" data-action="confirm">' + escapeHtml(options.confirmText || 'Confirm') + '</button></div>',
      options.title);
  }

  function openReminderForm(id, prefillDate) {
    const reminder = id ? state.reminders.find(function (r) { return r.id === id; }) : null;
    if (id && !reminder) { showToast('That reminder no longer exists.', 'error'); return; }
    state.formId = reminder ? reminder.id : null;
    const defaults = reminder || {
      title: '', description: '',
      date: prefillDate || toDateInput(new Date()),
      time: '09:00', priority: 'medium',
      category: state.categories[0] ? state.categories[0].id : 'other',
      recurring: 'none'
    };
    const html = '<form id="reminderForm" novalidate>' +
      '<div class="modal-head"><div><h2>' + (reminder ? 'Edit reminder' : 'New reminder') + '</h2><p>' + (reminder ? 'Update the details below.' : 'Add something you do not want to forget.') + '</p></div>' +
      '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Close dialog">' + icon('x') + '</button></div>' +
      '<div class="modal-body"><div class="form-grid">' +
      '<div class="field field-full"><label for="fTitle">Title <span class="req">*</span></label>' +
      '<input type="text" id="fTitle" name="title" maxlength="120" autofocus placeholder="e.g. Review quarterly report" value="' + escapeHtml(defaults.title) + '">' +
      '<span class="field-error" data-error-for="title"></span></div>' +
      '<div class="field field-full"><label for="fDesc">Description</label>' +
      '<textarea id="fDesc" name="description" maxlength="1000" placeholder="Add a few details (optional)">' + escapeHtml(defaults.description) + '</textarea>' +
      '<span class="field-error" data-error-for="description"></span></div>' +
      '<div class="field"><label for="fDate">Date <span class="req">*</span></label>' +
      '<input type="date" id="fDate" name="date" value="' + escapeHtml(defaults.date) + '">' +
      '<span class="field-error" data-error-for="date"></span></div>' +
      '<div class="field"><label for="fTime">Time <span class="req">*</span></label>' +
      '<input type="time" id="fTime" name="time" value="' + escapeHtml(defaults.time) + '">' +
      '<span class="field-error" data-error-for="time"></span></div>' +
      '<div class="field field-full"><div class="quick-dates">' +
      '<button type="button" data-action="quick-date" data-value="today">Today</button>' +
      '<button type="button" data-action="quick-date" data-value="tomorrow">Tomorrow</button>' +
      '<button type="button" data-action="quick-date" data-value="week">Next week</button>' +
      '<button type="button" data-action="quick-date" data-value="month">Next month</button>' +
      '</div></div>' +
      '<div class="field"><span class="field-label">Priority</span><div class="priority-options">' +
      Object.keys(PRIORITIES).map(function (p) {
        return '<label class="priority-option" data-value="' + p + '"><input type="radio" name="priority" value="' + p + '"' + (defaults.priority === p ? ' checked' : '') + '><span>' + PRIORITIES[p].label + '</span></label>';
      }).join('') + '</div></div>' +
      '<div class="field"><label for="fCategory">Category</label><select id="fCategory" name="category">' +
      state.categories.map(function (c) {
        return '<option value="' + escapeHtml(c.id) + '"' + (defaults.category === c.id ? ' selected' : '') + '>' + escapeHtml(c.name) + '</option>';
      }).join('') + '</select><span class="field-error" data-error-for="category"></span></div>' +
      '<div class="field field-full"><label for="fRecurring">Repeat</label><select id="fRecurring" name="recurring">' +
      RECURRENCE.map(function (r) {
        return '<option value="' + r.value + '"' + (defaults.recurring === r.value ? ' selected' : '') + '>' + r.label + '</option>';
      }).join('') + '</select><span class="field-hint">Recurring reminders roll forward after each completed cycle.</span></div>' +
      '</div></div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-action="close-modal">Cancel</button>' +
      '<button type="submit" class="btn btn-primary">' + icon('check') + (reminder ? 'Save changes' : 'Create reminder') + '</button></div>' +
      '</form>';
    openModal(html, reminder ? 'Edit reminder' : 'New reminder');
  }

  function openDetail(id) {
    const r = state.reminders.find(function (item) { return item.id === id; });
    if (!r) { showToast('That reminder no longer exists.', 'error'); return; }
    state.detailId = id;
    const now = new Date();
    const cat = getCategory(r.category);
    const status = getStatus(r, now);
    const due = getEffectiveDue(r, now);
    const cycles = getCompletedCount(r);
    const statusText = status === 'completed' ? 'Completed' : status === 'overdue' ? 'Overdue' : status === 'today' ? 'Today' : 'Upcoming';

    const html = '<div class="modal-head"><div><h2>Reminder details</h2><p>Everything about this task in one place.</p></div>' +
      '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Close dialog">' + icon('x') + '</button></div>' +
      '<div class="modal-body">' +
      '<div class="detail-hero"><div class="detail-hero-icon">' + icon('spark') + '</div><div>' +
      '<h3>' + escapeHtml(r.title) + '</h3><div class="detail-badges">' +
      '<span class="badge badge-' + r.priority + '">' + icon('flag') + PRIORITIES[r.priority].label + '</span>' +
      '<span class="badge badge-cat"><span class="cat-dot" style="background:' + escapeHtml(cat.color) + '"></span>' + escapeHtml(cat.name) + '</span>' +
      '<span class="badge ' + (status === 'completed' ? 'badge-done' : status === 'overdue' ? 'badge-overdue' : 'badge-today') + '">' + statusText + '</span>' +
      '</div></div></div>' +
      (r.description ? '<p class="detail-desc">' + escapeHtml(r.description) + '</p>' : '<p class="detail-desc" style="opacity:.7">No description added.</p>') +
      '<div class="detail-grid">' +
      detailCell('Next due', formatDate(due, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + formatTime(due)) +
      detailCell('Repeats', recurrenceLabel(r.recurring)) +
      detailCell('Created', formatDate(new Date(r.createdAt), { month: 'short', day: 'numeric', year: 'numeric' })) +
      detailCell('Progress', r.completed ? 'Completed' : r.recurring === 'none' ? 'Not done yet' : plural(cycles, 'cycle') + ' completed') +
      '</div>' +
      (r.snoozedUntil && new Date(r.snoozedUntil) > now ? '<div class="permission-note" style="margin-top:12px">Snoozed until ' + escapeHtml(formatDateTimeLong(new Date(r.snoozedUntil))) + '</div>' : '') +
      (!r.completed ? '<div class="field" style="margin-top:16px"><label for="snoozeSelect">Snooze for</label><select id="snoozeSelect">' +
        SNOOZE_OPTIONS.map(function (o) { return '<option value="' + o.value + '"' + (o.value === state.settings.snoozeMinutes ? ' selected' : '') + '>' + o.label + '</option>'; }).join('') +
        '</select></div>' : '') +
      '<div class="detail-actions">' +
      (!r.completed ? '<button type="button" class="btn btn-primary btn-sm" data-action="toggle-complete" data-id="' + escapeHtml(r.id) + '">' + icon('check') + (r.recurring === 'none' ? 'Mark complete' : 'Complete this cycle') + '</button>' : '') +
      (!r.completed ? '<button type="button" class="btn btn-sm" data-action="snooze-from-modal" data-id="' + escapeHtml(r.id) + '">' + icon('snooze') + 'Snooze</button>' : '') +
      (r.completed ? '<button type="button" class="btn btn-sm" data-action="toggle-complete" data-id="' + escapeHtml(r.id) + '">' + icon('x') + 'Mark incomplete</button>' : '') +
      '<button type="button" class="btn btn-sm" data-action="edit" data-id="' + escapeHtml(r.id) + '">' + icon('edit') + 'Edit</button>' +
      '<button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="' + escapeHtml(r.id) + '">' + icon('trash') + 'Delete</button>' +
      '</div></div>';
    openModal(html, 'Reminder details');
  }

  function detailCell(label, value) {
    return '<div class="detail-cell"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value) + '</strong></div>';
  }

  function formatDateTimeLong(date) {
    return formatDate(date, { month: 'short', day: 'numeric' }) + ' at ' + formatTime(date);
  }

  function submitReminderForm(form) {
    const data = new FormData(form);
    const values = {
      title: String(data.get('title') || '').trim(),
      description: String(data.get('description') || '').trim(),
      date: String(data.get('date') || ''),
      time: String(data.get('time') || ''),
      priority: String(data.get('priority') || 'medium'),
      category: String(data.get('category') || ''),
      recurring: String(data.get('recurring') || 'none')
    };
    const errors = {};
    if (!values.title) errors.title = 'Please enter a title.';
    else if (values.title.length > 120) errors.title = 'Keep the title under 120 characters.';
    if (!values.description || values.description.length <= 1000) { /* valid */ }
    else errors.description = 'Keep the description under 1000 characters.';
    if (!parseDateInput(values.date)) errors.date = 'Choose a valid date.';
    if (!parseDateTime(values.date, values.time)) errors.time = 'Choose a valid time.';
    if (!state.categories.some(function (c) { return c.id === values.category; })) errors.category = 'Choose a category.';

    let hasError = false;
    Object.keys(errors).forEach(function (field) {
      hasError = true;
      const slot = $('[data-error-for="' + field + '"]', form);
      if (slot) slot.textContent = errors[field];
      const input = form.elements[field];
      if (input) input.setAttribute('aria-invalid', 'true');
    });
    $$('[data-error-for]', form).forEach(function (slot) {
      if (!errors[slot.dataset.errorFor]) slot.textContent = '';
    });
    $$('input, select, textarea', form).forEach(function (input) {
      if (!errors[input.name]) input.removeAttribute('aria-invalid');
    });
    if (hasError) {
      const first = form.querySelector('[aria-invalid="true"]');
      if (first) first.focus();
      showToast('Please fix the highlighted fields.', 'error');
      return;
    }

    if (state.formId) {
      const r = state.reminders.find(function (item) { return item.id === state.formId; });
      if (r) {
        Object.assign(r, values, { snoozedUntil: null });
        showToast('Reminder updated.', 'success');
      }
    } else {
      state.reminders.push({
        id: uid(),
        title: values.title,
        description: values.description,
        date: values.date,
        time: values.time,
        priority: values.priority,
        category: values.category,
        recurring: values.recurring,
        completed: false,
        completedAt: null,
        notified: {},
        completedOccurrences: {},
        snoozedUntil: null,
        createdAt: new Date().toISOString()
      });
      showToast('Reminder created.', 'success');
    }
    saveReminders();
    closeModal();
    renderActiveView();
    checkDue();
  }

  /* ----------------------------------------------------------
     Actions
     ---------------------------------------------------------- */
  function toggleComplete(id) {
    const r = state.reminders.find(function (item) { return item.id === id; });
    if (!r) return;
    const now = new Date();
    if (r.completed) {
      r.completed = false;
      r.completedAt = null;
      showToast('Reminder reopened.', 'info');
    } else if (r.recurring === 'none') {
      r.completed = true;
      r.completedAt = now.toISOString();
      r.snoozedUntil = null;
      showToast('Nice work — reminder completed.', 'success');
    } else {
      const current = parseDateTime(r.date, r.time);
      const key = current && current <= now ? String(getLastOccurrence(r, now).getTime()) : (current ? String(current.getTime()) : null);
      if (key) r.completedOccurrences[key] = now.toISOString();
      const next = getNextOccurrence(r, now);
      if (next) {
        r.date = toDateInput(next);
        r.time = toTimeInput(next);
      }
      r.snoozedUntil = null;
      showToast('Cycle complete. Next on ' + formatDateTimeLong(next || current) + '.', 'success');
    }
    saveReminders();
    closeModal();
    renderActiveView(true);
    updateBell();
  }

  function snoozeReminder(id, minutes) {
    const r = state.reminders.find(function (item) { return item.id === id; });
    if (!r || r.completed) return;
    const delay = Number(minutes) || state.settings.snoozeMinutes;
    const until = new Date(Date.now() + delay * 60000);
    r.snoozedUntil = until.toISOString();
    saveReminders();
    closeModal();
    renderActiveView(true);
    showToast('Snoozed until ' + formatTime(until) + '.', 'success');
  }

  function deleteReminder(id) {
    const r = state.reminders.find(function (item) { return item.id === id; });
    if (!r) return;
    openConfirm({
      title: 'Delete reminder?',
      message: '“' + r.title + '” will be permanently removed. This cannot be undone.',
      confirmText: 'Delete',
      danger: true,
      onConfirm: function () {
        state.reminders = state.reminders.filter(function (item) { return item.id !== id; });
        saveReminders();
        closeModal();
        renderActiveView(true);
        showToast('Reminder deleted.', 'success');
      }
    });
  }

  function addCategory(name, color) {
    const clean = String(name || '').trim().slice(0, 30);
    if (!clean) { showToast('Enter a category name.', 'error'); return; }
    if (state.categories.some(function (c) { return c.name.toLowerCase() === clean.toLowerCase(); })) {
      showToast('That category already exists.', 'warning');
      return;
    }
    const category = { id: uid(), name: clean, color: /^#[0-9a-f]{6}$/i.test(color) ? color : '#5b5bd6' };
    state.categories.push(category);
    saveCategories();
    renderActiveView();
    showToast('Category added.', 'success');
  }

  function deleteCategory(id) {
    const cat = getCategory(id);
    const count = state.reminders.filter(function (r) { return r.category === id; }).length;
    openConfirm({
      title: 'Delete category?',
      message: '“' + cat.name + '” will be removed.' + (count ? ' ' + plural(count, 'reminder') + ' using it will move to Other.' : ''),
      confirmText: 'Delete',
      danger: true,
      onConfirm: function () {
        state.categories = state.categories.filter(function (c) { return c.id !== id; });
        state.reminders.forEach(function (r) { if (r.category === id) r.category = 'other'; });
        saveCategories();
        saveReminders();
        closeModal();
        renderActiveView();
        showToast('Category removed.', 'success');
      }
    });
  }

  function exportData() {
    const payload = {
      app: 'SmartRemind',
      version: 1,
      exportedAt: new Date().toISOString(),
      reminders: state.reminders,
      categories: state.categories,
      settings: state.settings
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'smartremind-backup-' + toDateInput(new Date()) + '.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast(plural(state.reminders.length, 'reminder') + ' exported.', 'success');
  }

  function importData(file) {
    if (!file) return;
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      showToast('Choose a JSON backup file.', 'error');
      return;
    }
    showToast('Importing backup…', 'info');
    const reader = new FileReader();
    reader.onload = function () {
      let parsed;
      try { parsed = JSON.parse(String(reader.result)); }
      catch (error) { showToast('That file is not valid JSON.', 'error'); return; }

      const source = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.reminders) ? parsed.reminders : null);
      if (!source) { showToast('No reminders found in that file.', 'error'); return; }

      const existingIds = new Set(state.reminders.map(function (r) { return r.id; }));
      let added = 0, skipped = 0;
      source.forEach(function (raw) {
        const reminder = normalizeReminder(raw);
        if (!reminder) { skipped++; return; }
        if (existingIds.has(reminder.id)) reminder.id = uid();
        existingIds.add(reminder.id);
        if (!state.categories.some(function (c) { return c.id === reminder.category; })) reminder.category = 'other';
        reminder.notified = {}; // fresh alerts for imported reminders
        state.reminders.push(reminder);
        added++;
      });

      if (parsed && Array.isArray(parsed.categories)) {
        parsed.categories.map(normalizeCategory).filter(Boolean).forEach(function (cat) {
          if (!state.categories.some(function (c) { return c.id === cat.id || c.name.toLowerCase() === cat.name.toLowerCase(); })) {
            state.categories.push(cat);
          }
        });
      }

      saveReminders();
      saveCategories();
      renderActiveView();
      checkDue();
      showToast('Imported ' + plural(added, 'reminder') + (skipped ? ' · ' + skipped + ' skipped' : '') + '.', 'success');
    };
    reader.onerror = function () { showToast('Could not read that file.', 'error'); };
    reader.readAsText(file);
  }

  function clearAllData() {
    openConfirm({
      title: 'Clear all data?',
      message: 'All reminders and custom categories will be permanently removed from this browser. Export a backup first if you might need them.',
      confirmText: 'Clear everything',
      danger: true,
      onConfirm: function () {
        state.reminders = [];
        state.categories = DEFAULT_CATEGORIES.map(function (c) { return Object.assign({}, c); });
        saveReminders();
        saveCategories();
        closeModal();
        renderActiveView();
        showToast('All data cleared.', 'success');
      }
    });
  }

  function applyTheme() {
    const theme = state.settings.theme;
    let resolved = theme;
    if (theme === 'auto') {
      resolved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = resolved;
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = resolved === 'dark' ? '#0e1016' : '#f6f7fb';
    const iconEl = $('#themeIcon use');
    if (iconEl) iconEl.setAttribute('href', resolved === 'dark' ? '#i-sun' : '#i-moon');
    const btn = $('#themeBtn');
    if (btn) btn.setAttribute('aria-label', resolved === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }

  function toggleTheme() {
    state.settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    saveSettings();
    applyTheme();
    showToast(state.settings.theme === 'dark' ? 'Dark mode on.' : 'Light mode on.', 'info');
    if (state.view === 'settings') renderActiveView();
  }

  /* ----------------------------------------------------------
     Event handling (delegated)
     ---------------------------------------------------------- */
  function handleClick(event) {
    const target = event.target.closest('[data-action]');
    if (!target) {
      const row = event.target.closest('.reminder-row');
      if (row && !event.target.closest('button')) openDetail(row.dataset.id);
      if (!event.target.closest('.notification-wrap')) closeNotificationPanel();
      return;
    }

    const action = target.dataset.action;
    const id = target.dataset.id;

    switch (action) {
      case 'overlay-close':
        if (event.target === target) closeModal();
        break;
      case 'close-modal': closeModal(); break;
      case 'confirm':
        if (typeof state.confirmAction === 'function') state.confirmAction();
        break;
      case 'new-reminder': openReminderForm(null, target.dataset.date); break;
      case 'open-detail': closeNotificationPanel(); openDetail(id); break;
      case 'edit': openReminderForm(id); break;
      case 'delete': deleteReminder(id); break;
      case 'toggle-complete': toggleComplete(id); break;
      case 'snooze': snoozeReminder(id); break;
      case 'snooze-from-modal': {
        const select = $('#snoozeSelect');
        snoozeReminder(id, select ? select.value : state.settings.snoozeMinutes);
        break;
      }
      case 'quick-date': {
        const dateInput = $('#fDate');
        if (!dateInput) break;
        const base = new Date();
        const value = target.dataset.value;
        if (value === 'today') dateInput.value = toDateInput(base);
        if (value === 'tomorrow') dateInput.value = toDateInput(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1));
        if (value === 'week') dateInput.value = toDateInput(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 7));
        if (value === 'month') dateInput.value = toDateInput(new Date(base.getFullYear(), base.getMonth() + 1, base.getDate()));
        dateInput.focus();
        break;
      }
      case 'filter-status':
        state.filters.status = target.dataset.value;
        renderReminders();
        break;
      case 'clear-search':
        state.filters.search = '';
        renderReminders();
        const search = $('#searchInput');
        if (search) search.focus();
        break;
      case 'clear-filters':
        state.filters = { status: 'all', priority: 'all', category: 'all', search: '', sort: 'due-asc' };
        renderReminders();
        break;
      case 'select-day':
        state.calendar.selected = target.dataset.date;
        $$('.cal-cell').forEach(function (cell) { cell.classList.toggle('is-selected', cell.dataset.date === state.calendar.selected); });
        renderDayPanel();
        break;
      case 'cal-prev':
        state.calendar.month--;
        if (state.calendar.month < 0) { state.calendar.month = 11; state.calendar.year--; }
        renderCalendar();
        break;
      case 'cal-next':
        state.calendar.month++;
        if (state.calendar.month > 11) { state.calendar.month = 0; state.calendar.year++; }
        renderCalendar();
        break;
      case 'cal-today':
        state.calendar = { year: new Date().getFullYear(), month: new Date().getMonth(), selected: toDateInput(new Date()) };
        renderCalendar();
        break;
      case 'set-theme':
        state.settings.theme = target.dataset.theme;
        saveSettings();
        applyTheme();
        renderActiveView();
        break;
      case 'request-permission': requestNotificationPermission(); break;
      case 'test-notification':
        sendBrowserNotification('SmartRemind test', 'Notifications are working. You are all set!', 'test');
        showToast('Test alert sent.', 'success');
        break;
      case 'delete-category': deleteCategory(id); break;
      case 'export-data': withBusy(target, exportData); break;
      case 'import-data': $('#importInput').click(); break;
      case 'clear-data': clearAllData(); break;
      case 'go-settings': navigate('settings'); break;
      case 'go-reminders': navigate('reminders'); break;
      default: break;
    }
  }

  function handleChange(event) {
    const el = event.target;
    if (el.id === 'priorityFilter') { state.filters.priority = el.value; renderReminderList(); return; }
    if (el.id === 'categoryFilter') { state.filters.category = el.value; renderReminderList(); return; }
    if (el.id === 'sortSelect') { state.filters.sort = el.value; renderReminderList(); return; }
    if (el.id === 'importInput') {
      importData(el.files && el.files[0]);
      el.value = '';
      return;
    }
    if (el.dataset && el.dataset.setting) {
      const key = el.dataset.setting;
      if (key === 'notifications') {
        state.settings.notifications = el.checked;
        saveSettings();
        showToast(el.checked ? 'In-app alerts enabled.' : 'Desktop alerts turned off.', el.checked ? 'success' : 'info');
        if (el.checked && permissionStatus() === 'default') requestNotificationPermission();
        if (state.view === 'settings') renderActiveView();
      } else if (key === 'snoozeMinutes') {
        state.settings.snoozeMinutes = Number(el.value);
        saveSettings();
        showToast('Default snooze updated.', 'success');
      }
    }
  }

  function handleInput(event) {
    if (event.target.id === 'searchInput') {
      state.filters.search = event.target.value;
      const clear = $('.search-clear', event.target.parentNode);
      if (clear && !state.filters.search) clear.remove();
      if (!clear && state.filters.search) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-clear';
        btn.dataset.action = 'clear-search';
        btn.setAttribute('aria-label', 'Clear search');
        btn.innerHTML = icon('x');
        event.target.parentNode.appendChild(btn);
      }
      renderReminderList();
      const search = $('#searchInput');
      if (search) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
    }
  }

  function handleKeydown(event) {
    if (event.key === 'Escape') {
      if ($('#modalRoot').children.length) { closeModal(); return; }
      if (state.notifOpen) { closeNotificationPanel(); return; }
      return;
    }
    if (event.key === 'Tab' && $('#modalRoot').children.length) {
      const modal = $('.modal', $('#modalRoot'));
      const items = $$('button, input, select, textarea, [href]', modal).filter(function (el) {
        return !el.disabled && el.offsetParent !== null;
      });
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      return;
    }
    const tag = document.activeElement ? document.activeElement.tagName : '';
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.activeElement.isContentEditable;
    if (typing || $('#modalRoot').children.length || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'n' || event.key === 'N') { event.preventDefault(); openReminderForm(); }
    if (event.key === '/') {
      event.preventDefault();
      if (state.view !== 'reminders') navigate('reminders');
      window.setTimeout(function () { const s = $('#searchInput'); if (s) s.focus(); }, 60);
    }
  }

  /* ----------------------------------------------------------
     Boot
     ---------------------------------------------------------- */
  function init() {
    loadData();
    applyTheme();

    document.addEventListener('click', handleClick);
    document.addEventListener('change', handleChange);
    document.addEventListener('input', handleInput);
    document.addEventListener('keydown', handleKeydown);
    document.addEventListener('submit', function (event) {
      if (event.target.id === 'reminderForm') {
        event.preventDefault();
        submitReminderForm(event.target);
      } else if (event.target.id === 'categoryForm') {
        event.preventDefault();
        addCategory($('#newCategoryName').value, $('#newCategoryColor').value);
      }
    });

    $$('[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () { navigate(btn.dataset.view); });
    });
    $('#themeBtn').addEventListener('click', toggleTheme);
    $('#bellBtn').addEventListener('click', function (e) { e.stopPropagation(); toggleNotificationPanel(); });
    document.addEventListener('click', function (e) {
      if (state.notifOpen && !e.target.closest('.notification-wrap')) closeNotificationPanel();
    });

    window.addEventListener('hashchange', function () {
      const view = location.hash.replace('#', '');
      state.view = VIEWS.includes(view) ? view : 'dashboard';
      renderActiveView();
    });

    const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    if (media && typeof media.addEventListener === 'function') {
      media.addEventListener('change', function () { if (state.settings.theme === 'auto') applyTheme(); });
    }

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { checkDue(); updateRelativeTimes(new Date()); }
    });

    const initial = location.hash.replace('#', '');
    state.view = VIEWS.includes(initial) ? initial : 'dashboard';
    renderActiveView();
    checkDue();
    window.setInterval(checkDue, 15000);
    window.setInterval(function () { updateRelativeTimes(new Date()); updateBell(); }, 60000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
