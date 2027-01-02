const THEME_KEY = (__ORBIT_MAINNET__ ? 'mainnet_' : '') + 'orbit_theme';
const THEMES = [
  ['cosmos', 'Космос / Cosmos', '#060a18'],
  ['light', 'Светлая / Light', '#f5f6f8'],
  ['dark', 'Тёмная / Dark', '#181818'],
];

function normalizeTheme(value) {
  return THEMES.some(([id]) => id === value) ? value : 'cosmos';
}

function savedTheme() {
  try { return normalizeTheme(localStorage.getItem(THEME_KEY)); }
  catch { return 'cosmos'; }
}

function applyTheme(value) {
  const theme = THEMES.find(([id]) => id === normalizeTheme(value));
  document.documentElement.setAttribute('data-theme', theme[0]);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme[2]);
  const select = document.getElementById('orbit-theme');
  if (select) select.value = theme[0];
}

export function initTheme() {
  applyTheme(savedTheme());

  document.addEventListener('change', event => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || select.id !== 'orbit-theme') return;
    const value = normalizeTheme(select.value);
    const note = document.getElementById('orbit-theme-note');
    let saved = true;
    try {
      if (value === 'cosmos') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, value);
    } catch {
      saved = false;
    }
    if (saved) applyTheme(value);
    else select.value = normalizeTheme(document.documentElement.getAttribute('data-theme'));
    if (note) note.textContent = saved ? note.dataset.default : note.dataset.error;
  });

  window.addEventListener('storage', event => {
    if (event.key === THEME_KEY || event.key === null) applyTheme(savedTheme());
  });
}

export function themeSettings() {
  const current = normalizeTheme(document.documentElement.getAttribute('data-theme'));
  const ru = String(navigator.language || '').toLowerCase().startsWith('ru');
  const saved = ru ? 'Тема хранится только на этом устройстве.' : 'Your theme is saved only on this device.';
  const error = ru ? 'Не удалось сохранить настройку в этом браузере.' : 'Could not save this setting in this browser.';
  return '<div class="card" id="orbit-theme-settings" style="margin-top:12px">' +
    '<label class="label-field" for="orbit-theme" style="margin-top:0">Тема / Theme</label>' +
    '<select class="input" id="orbit-theme">' +
    THEMES.map(([id, label]) => '<option value="' + id + '"' + (id === current ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select>' +
    '<p class="small muted" id="orbit-theme-note" role="status" style="margin:8px 0 0" data-default="' + saved + '" data-error="' + error + '">' + saved + '</p></div>';
}

initTheme();
