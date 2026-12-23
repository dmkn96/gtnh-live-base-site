import { setUpdateInfo } from './update-info.js?v=1';
import {
  STATUS_META,
  checklistProgress,
  collectAssignees,
  dimensionLabel,
  filterTaskTree,
  formatSeoulDateTime,
} from './tasks-model.js?v=2';

const LIVE_API_BASE = 'https://kappadebian13.tail544d6d.ts.net/api/v1/tasks';
const TOKEN_STORAGE_KEY = 'gtnh-tasknh-auth-v1';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('ru-RU');

let payload = null;
let liveMode = false;
let writable = false;
let teamMembers = ['BankaIIuBa', 'r3bey'];
let authToken = null;
let authUser = null;
let editingTaskId = null;
let statusFilter = 'all';
let assigneeFilter = 'all';
let activeRequest = false;
let mutating = false;
const openComments = new Set();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function loadSavedAuth() {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.token === 'string' && typeof parsed.user === 'string') {
      authToken = parsed.token;
      authUser = parsed.user;
    }
  } catch { /* ignore storage errors */ }
}

function saveAuth(token, user) {
  authToken = token;
  authUser = user;
  try {
    if (token && user) {
      localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({ token, user }));
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch { /* ignore storage errors */ }
}

function canEdit() {
  return Boolean(authToken && authUser && liveMode && writable);
}

function updateAuthBar() {
  const pill = $('live-mode-pill');
  if (liveMode && writable) {
    pill.textContent = 'Живая связь · сервер онлайн';
    pill.className = 'mode-pill is-live';
    $('tasks-cadence').textContent = 'Живое обновление · ~15 сек';
  } else if (liveMode && !writable) {
    pill.textContent = 'Сервер игры офлайн · просмотр';
    pill.className = 'mode-pill is-offline';
    $('tasks-cadence').textContent = 'Сервер офлайн · только просмотр';
  } else {
    pill.textContent = 'Часовой снимок · просмотр';
    pill.className = 'mode-pill';
    $('tasks-cadence').textContent = 'Раз в час · в начале часа';
  }

  const loggedIn = Boolean(authToken && authUser);
  $('auth-open-btn').hidden = loggedIn;
  $('auth-user-pill').hidden = !loggedIn;
  $('auth-logout-btn').hidden = !loggedIn;
  $('task-new-btn').hidden = !loggedIn;
  $('task-new-btn').disabled = !canEdit() || mutating;
  if (loggedIn) {
    $('auth-user-pill').textContent = `Редактор: ${authUser}`;
  }
}

function syncAssigneeOptions(tasks) {
  const select = $('tasks-assignee');
  const names = Array.from(new Set([...teamMembers, ...collectAssignees(tasks)]));
  const current = assigneeFilter;
  select.replaceChildren(
    new Option('Все исполнители', 'all'),
    new Option('Без исполнителя', 'unassigned'),
    ...names.map(name => new Option(name, name)),
  );
  if (current === 'all' || current === 'unassigned' || names.includes(current)) {
    select.value = current;
  } else {
    assigneeFilter = 'all';
    select.value = 'all';
  }
}

function updateSummary(counts) {
  const total = counts?.total || 0;
  const done = counts?.done || 0;
  $('count-total').textContent = number.format(total);
  $('count-open').textContent = number.format(counts?.open || 0);
  $('count-progress').textContent = number.format(counts?.in_progress || 0);
  $('count-done').textContent = number.format(done);
  const bar = $('tasks-progress');
  bar.max = Math.max(total, 1);
  bar.value = done;
}

function showNotice(text) {
  const box = $('tasks-notice');
  if (!text) {
    box.hidden = true;
    box.textContent = '';
  } else {
    box.hidden = false;
    box.textContent = text;
  }
}

function applySnapshot(data, isLive) {
  payload = data;
  liveMode = isLive;
  writable = Boolean(isLive && data.writable);
  if (Array.isArray(data.team_members) && data.team_members.length) {
    teamMembers = data.team_members;
  }
  setUpdateInfo('tasks', data.observed_at, data.status);
  $('tasks-list').setAttribute('aria-busy', 'false');
  $('tasks-led').className = 'status-led ' + (data.status === 'ready' ? 'ready' : 'stale');
  if (data.status === 'stale') {
    showNotice('Обновление задержалось. Показан последний сохранённый список задач.');
  } else if (data.status === 'unavailable') {
    showNotice('Список задач пока недоступен.');
  } else {
    showNotice('');
  }
  const savedLabel = $('tasks-saved-at');
  if (data.saved_at) {
    savedLabel.hidden = false;
    savedLabel.textContent = `Синхронизировано с TaskNH: ${formatSeoulDateTime(data.saved_at)}`;
  } else {
    savedLabel.hidden = true;
  }
  updateAuthBar();
  updateSummary(data.counts);
  syncAssigneeOptions(data.tasks);
  render();
}

async function sendMutation(body) {
  if (!authToken) {
    openAuthDialog();
    return null;
  }
  mutating = true;
  updateAuthBar();
  showNotice('Сохраняем изменение в игре…');
  try {
    const response = await fetch(`${LIVE_API_BASE}/mutate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    const data = await response.json().catch(() => ({ ok: false, error: 'Некорректный ответ сервера' }));
    if (response.status === 401) {
      saveAuth(null, null);
      updateAuthBar();
      showNotice('Сессия истекла — войдите снова по паролю.');
      openAuthDialog();
      return null;
    }
    if (!response.ok || !data.ok) {
      showNotice(data.error || 'Не удалось сохранить изменение.');
      return null;
    }
    if (data.snapshot) {
      applySnapshot(data.snapshot, true);
    } else {
      await refresh();
    }
    return data;
  } catch {
    showNotice('Нет связи с сервером TaskNH. Попробуйте через несколько секунд.');
    return null;
  } finally {
    mutating = false;
    updateAuthBar();
  }
}

function openAuthDialog() {
  $('auth-error').hidden = true;
  $('auth-password').value = '';
  $('auth-dialog').showModal();
  $('auth-password').focus();
}

function openEditorDialog(task = null) {
  editingTaskId = task ? task.id : null;
  $('editor-dialog-title').textContent = task ? 'Редактировать задачу' : 'Новая задача';
  $('editor-title').value = task ? task.title : '';
  $('editor-description').value = task ? task.description : '';
  $('editor-status').value = task ? task.status : 'OPEN';
  $('editor-complete-checklist').checked = Boolean(task?.complete_on_checklist);
  $('editor-checklist-wrap').hidden = Boolean(task);
  $('editor-checklist').value = '';
  $('editor-error').hidden = true;

  const parentSelect = $('editor-parent');
  const tasks = payload?.tasks || [];
  parentSelect.replaceChildren(
    new Option('Нет (корневая задача)', ''),
    ...tasks.filter(t => !task || t.id !== task.id).map(t => new Option(t.title, t.id)),
  );
  parentSelect.value = task?.parent_id || '';

  const assigneesBox = $('editor-assignees');
  const currentSet = new Set((task?.assignees || []).map(a => a.name));
  const members = Array.from(new Set([...teamMembers, ...currentSet]));
  assigneesBox.replaceChildren(
    ...members.map(name => {
      const label = el('label', 'dialog-checkbox');
      const input = el('input');
      input.type = 'checkbox';
      input.name = 'assignee';
      input.value = name;
      input.checked = currentSet.has(name);
      label.append(input, document.createTextNode(name));
      return label;
    }),
  );

  $('task-editor-dialog').showModal();
  $('editor-title').focus();
}

function renderTaskCard(node) {
  const { task, direct, children } = node;
  const editable = canEdit();
  const branch = el('div', 'task-branch');
  const meta = STATUS_META[task.status] || STATUS_META.OPEN;
  const card = el('article', `task-card ${meta.css}${direct ? '' : ' is-context-only'}`);
  card.dataset.taskId = task.id;

  const header = el('div', 'task-header');
  if (task.icon?.icon) {
    const img = el('img', 'task-icon');
    img.src = task.icon.icon;
    img.alt = task.icon.name || '';
    img.title = task.icon.name || '';
    img.width = 28;
    img.height = 28;
    img.loading = 'lazy';
    header.append(img);
  }

  const titleWrap = el('div', 'task-title-wrap');
  const titleLine = el('div', 'task-title-line');
  if (editable) {
    const sel = el('select', `status-select ${task.status}`);
    sel.setAttribute('aria-label', `Статус задачи ${task.title}`);
    sel.append(
      new Option('Открыто', 'OPEN'),
      new Option('В работе', 'IN_PROGRESS'),
      new Option('Выполнено', 'DONE'),
    );
    sel.value = task.status;
    sel.addEventListener('change', () => {
      sendMutation({ op: 'set_status', task_id: task.id, status: sel.value });
    });
    titleLine.append(sel);
  } else {
    titleLine.append(el('span', `task-badge ${task.status}`, meta.label));
  }
  titleLine.append(el('h2', 'task-title', task.title));

  if (task.assignees?.length) {
    const assigneesEl = el('div', 'task-assignees');
    for (const person of task.assignees) {
      const chip = el('span', 'assignee-chip');
      chip.append(el('span', 'assignee-dot'), document.createTextNode(person.name));
      if (person.assigned_at) {
        chip.title = `Назначен: ${formatSeoulDateTime(person.assigned_at)}`;
      }
      assigneesEl.append(chip);
    }
    titleLine.append(assigneesEl);
  }
  titleWrap.append(titleLine);

  if (editable) {
    const actions = el('div', 'task-card-actions');
    const isMine = (task.assignees || []).some(a => a.name === authUser);
    const assignBtn = el('button', 'tasks-btn tasks-btn-sm', isMine ? 'Снять с себя' : 'Взять себе');
    assignBtn.type = 'button';
    assignBtn.addEventListener('click', () => {
      sendMutation({ op: 'toggle_assign', task_id: task.id, target: authUser });
    });

    const editBtn = el('button', 'tasks-btn tasks-btn-sm', 'Изменить');
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => openEditorDialog(task));

    const delBtn = el('button', 'tasks-btn tasks-btn-sm tasks-btn-danger', 'Удалить');
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => {
      if (window.confirm(`Удалить задачу «${task.title}» из игры?`)) {
        sendMutation({ op: 'delete', task_id: task.id });
      }
    });

    actions.append(assignBtn, editBtn, delBtn);
    titleWrap.append(actions);
  }

  header.append(titleWrap);
  card.append(header);

  if (task.description) {
    card.append(el('p', 'task-description', task.description));
  }

  const hasMeta = Boolean(task.track_item || task.location || task.complete_on_checklist);
  if (hasMeta) {
    const metaRow = el('div', 'task-meta');
    if (task.track_item) {
      const pill = el('span', 'meta-pill');
      pill.title = 'Задача автоматически завершится при получении этого предмета в игре';
      if (task.track_item.icon) {
        const img = el('img');
        img.src = task.track_item.icon;
        img.alt = '';
        img.width = 16;
        img.height = 16;
        img.loading = 'lazy';
        pill.append(img);
      }
      pill.append(
        el('span', 'meta-pill-label', 'Предмет:'),
        el('span', 'meta-pill-strong', `${task.track_item.name} ×${number.format(task.track_item.count)}`),
      );
      metaRow.append(pill);
    }

    if (task.location) {
      const loc = task.location;
      const pill = el('span', 'meta-pill');
      const coords = `${loc.x}, ${loc.y}, ${loc.z}`;
      const dimText = dimensionLabel(loc.dimension);
      const text = loc.label ? `${loc.label} · ${dimText} (${coords})` : `${dimText} · ${coords}`;
      pill.append(el('span', 'meta-pill-label', 'Точка:'), el('span', 'meta-pill-strong', text));
      const copyBtn = el('button', 'coord-copy-btn', 'Копировать');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(`${loc.x} ${loc.y} ${loc.z}`);
          copyBtn.textContent = 'Скопировано';
          setTimeout(() => { copyBtn.textContent = 'Копировать'; }, 1600);
        } catch {
          copyBtn.textContent = 'Недоступно';
          setTimeout(() => { copyBtn.textContent = 'Копировать'; }, 1600);
        }
      });
      pill.append(copyBtn);
      metaRow.append(pill);
    }

    if (task.complete_on_checklist && task.checklist?.length) {
      const pill = el('span', 'meta-pill');
      pill.append(el('span', 'meta-pill-label', 'Автозавершение по чеклисту'));
      metaRow.append(pill);
    }
    card.append(metaRow);
  }

  if (task.checklist?.length || editable) {
    const progress = checklistProgress(task);
    const box = el('div', 'task-checklist');
    if (task.checklist?.length) {
      const head = el('div', 'checklist-head');
      head.append(
        el('span', null, 'Чеклист'),
        el('span', null, `${progress.done} из ${progress.total} (${progress.percent}%)`),
      );
      const bar = el('progress', 'checklist-bar');
      bar.max = Math.max(progress.total, 1);
      bar.value = progress.done;

      const list = el('ul', 'checklist-items');
      for (const item of task.checklist) {
        const li = el('li', `checklist-item${item.checked ? ' is-checked' : ''}`);
        if (editable) {
          const chk = el('button', 'check-mark check-mark-btn', item.checked ? '✓' : '');
          chk.type = 'button';
          chk.setAttribute('aria-pressed', String(item.checked));
          chk.setAttribute('aria-label', `${item.checked ? 'Снять отметку' : 'Отметить'}: ${item.title}`);
          chk.addEventListener('click', () => {
            sendMutation({ op: 'toggle_checklist', task_id: task.id, item_id: item.id, checked: !item.checked });
          });
          li.append(chk);
        } else {
          li.append(el('span', 'check-mark', item.checked ? '✓' : ''));
        }
        const body = el('span', 'checklist-body');
        body.append(document.createTextNode(item.title));
        if (item.track_item) {
          const badge = el('span', 'checklist-track');
          if (item.track_item.icon) {
            const img = el('img');
            img.src = item.track_item.icon;
            img.alt = '';
            img.width = 14;
            img.height = 14;
            img.loading = 'lazy';
            badge.append(img);
          }
          badge.append(document.createTextNode(`${item.track_item.name} ×${number.format(item.track_item.count)}`));
          body.append(badge);
        } else if (item.track_ore) {
          body.append(el('span', 'checklist-track', `ore:${item.track_ore}`));
        }
        li.append(body);
        if (editable) {
          const rmBtn = el('button', 'check-del-btn', '×');
          rmBtn.type = 'button';
          rmBtn.title = 'Удалить пункт';
          rmBtn.addEventListener('click', () => {
            sendMutation({ op: 'remove_checklist', task_id: task.id, item_id: item.id });
          });
          li.append(rmBtn);
        }
        list.append(li);
      }
      box.append(head, bar, list);
    }

    if (editable) {
      const form = el('form', 'inline-add-form');
      const input = el('input');
      input.type = 'text';
      input.maxLength = 500;
      input.placeholder = '+ Добавить пункт чеклиста…';
      const btn = el('button', 'tasks-btn tasks-btn-sm', '+');
      btn.type = 'submit';
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        const ok = await sendMutation({ op: 'add_checklist', task_id: task.id, title: text });
        if (ok) input.value = '';
      });
      form.append(input, btn);
      box.append(form);
    }
    card.append(box);
  }

  if (task.comments?.length || editable) {
    const details = el('details', 'task-comments');
    details.open = openComments.has(task.id) || (task.comments?.length > 0 && task.comments.length <= 2);
    details.addEventListener('toggle', () => {
      if (!details.isConnected) return;
      if (details.open) openComments.add(task.id);
      else openComments.delete(task.id);
    });
    details.append(el('summary', null, `Комментарии (${task.comments?.length || 0})`));
    if (task.comments?.length) {
      const list = el('ul', 'comment-list');
      for (const comment of task.comments) {
        const li = el('li', 'comment-item');
        const head = el('div', 'comment-head');
        head.append(el('span', 'comment-author', comment.author));
        if (comment.at) {
          head.append(el('span', 'comment-date', formatSeoulDateTime(comment.at)));
        }
        li.append(head, el('p', 'comment-text', comment.text));
        list.append(li);
      }
      details.append(list);
    }
    if (editable) {
      const form = el('form', 'inline-add-form');
      const input = el('input');
      input.type = 'text';
      input.maxLength = 5000;
      input.placeholder = `Комментарий от ${authUser}…`;
      const btn = el('button', 'tasks-btn tasks-btn-sm', 'Отправить');
      btn.type = 'submit';
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        openComments.add(task.id);
        const ok = await sendMutation({ op: 'add_comment', task_id: task.id, text });
        if (ok) input.value = '';
      });
      form.append(input, btn);
      details.append(form);
    }
    card.append(details);
  }

  branch.append(card);
  if (children.length) {
    const kidsWrap = el('div', 'task-children');
    for (const child of children) {
      kidsWrap.append(renderTaskCard(child));
    }
    branch.append(kidsWrap);
  }
  return branch;
}

function render() {
  const listEl = $('tasks-list');
  const emptyEl = $('tasks-empty');
  if (!payload) return;

  const query = $('tasks-search').value;
  const tasks = payload.tasks || [];
  const hasFilters = statusFilter !== 'all' || assigneeFilter !== 'all' || Boolean(query.trim());
  const { tree } = filterTaskTree(tasks, { status: statusFilter, assignee: assigneeFilter, query });

  const fragment = document.createDocumentFragment();
  for (const node of tree) {
    fragment.append(renderTaskCard(node));
  }
  listEl.replaceChildren(fragment);

  if (payload.status === 'unavailable') {
    emptyEl.hidden = true;
    return;
  }

  if (tree.length === 0) {
    emptyEl.hidden = false;
    if (tasks.length === 0) {
      $('tasks-empty-title').textContent = 'В игровом списке пока нет задач';
      $('tasks-empty-text').textContent = canEdit()
        ? 'Нажмите «+ Новая задача» сверху, чтобы добавить первую задачу прямо в игру.'
        : 'Добавьте задачу в TaskNH внутри игры или войдите по паролю сверху, чтобы создать её прямо с сайта.';
      $('tasks-reset').hidden = true;
    } else {
      $('tasks-empty-title').textContent = 'По выбранным фильтрам ничего не найдено';
      $('tasks-empty-text').textContent = 'Попробуйте изменить статус, исполнителя или поисковый запрос.';
      $('tasks-reset').hidden = !hasFilters;
    }
  } else {
    emptyEl.hidden = true;
  }
}

async function verifySavedToken() {
  if (!authToken) return;
  try {
    const response = await fetch(`${LIVE_API_BASE}/me`, {
      headers: { Authorization: `Bearer ${authToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401) {
      saveAuth(null, null);
    } else if (response.ok) {
      const info = await response.json();
      if (info.ok && info.user) {
        saveAuth(authToken, info.user);
      }
    }
  } catch { /* keep cached token when offline */ }
  updateAuthBar();
}

async function fetchJson(url, timeoutMs) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error('http');
  const data = await response.json();
  if (data.schema !== 1 || !Array.isArray(data.tasks) || !['ready', 'stale', 'unavailable'].includes(data.status)) {
    throw new Error('schema');
  }
  return data;
}

async function refresh() {
  if (activeRequest || mutating) return;
  activeRequest = true;
  try {
    try {
      const live = await fetchJson(LIVE_API_BASE, 5000);
      applySnapshot(live, true);
      return;
    } catch {
      // Fallback to static hourly snapshot on GitHub Pages.
    }
    const staticData = await fetchJson('api/v1/tasks.json', 15000);
    applySnapshot(staticData, false);
  } catch {
    $('tasks-list').setAttribute('aria-busy', 'false');
    setUpdateInfo('tasks', undefined, 'error');
    $('tasks-led').className = 'status-led stale';
    showNotice(payload
      ? 'Не удалось обновить задачи. Показан предыдущий снимок.'
      : 'Не удалось загрузить задачи. Повторим автоматически.');
  } finally {
    activeRequest = false;
  }
}

// Event bindings
for (const button of document.querySelectorAll('#status-tabs .status-tab')) {
  button.addEventListener('click', () => {
    statusFilter = button.dataset.status || 'all';
    for (const tab of document.querySelectorAll('#status-tabs .status-tab')) {
      tab.setAttribute('aria-pressed', String(tab === button));
    }
    render();
  });
}

$('tasks-search').addEventListener('input', render);
$('tasks-assignee').addEventListener('change', () => {
  assigneeFilter = $('tasks-assignee').value;
  render();
});
$('tasks-reset').addEventListener('click', () => {
  statusFilter = 'all';
  assigneeFilter = 'all';
  $('tasks-search').value = '';
  $('tasks-assignee').value = 'all';
  for (const tab of document.querySelectorAll('#status-tabs .status-tab')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.status === 'all'));
  }
  render();
});

$('auth-open-btn').addEventListener('click', openAuthDialog);
$('auth-close-btn').addEventListener('click', () => $('auth-dialog').close());
$('auth-cancel-btn').addEventListener('click', () => $('auth-dialog').close());
$('auth-logout-btn').addEventListener('click', () => {
  saveAuth(null, null);
  updateAuthBar();
  render();
});

$('auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  const password = $('auth-password').value;
  const errEl = $('auth-error');
  errEl.hidden = true;
  $('auth-submit-btn').disabled = true;
  try {
    const response = await fetch(`${LIVE_API_BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await response.json().catch(() => ({ ok: false, error: 'Ошибка ответа сервера' }));
    if (!response.ok || !data.ok) {
      errEl.textContent = data.error || 'Неверный пароль';
      errEl.hidden = false;
      return;
    }
    saveAuth(data.token, data.user);
    $('auth-dialog').close();
    updateAuthBar();
    render();
  } catch {
    errEl.textContent = 'Нет связи с живым API сервера. Убедитесь, что сервер и Tailscale Funnel запущены.';
    errEl.hidden = false;
  } finally {
    $('auth-submit-btn').disabled = false;
  }
});

$('task-new-btn').addEventListener('click', () => openEditorDialog(null));
$('editor-close-btn').addEventListener('click', () => $('task-editor-dialog').close());
$('editor-cancel-btn').addEventListener('click', () => $('task-editor-dialog').close());

$('task-editor-form').addEventListener('submit', async e => {
  e.preventDefault();
  const title = $('editor-title').value.trim();
  const errEl = $('editor-error');
  errEl.hidden = true;
  if (!title) {
    errEl.textContent = 'Введите название задачи';
    errEl.hidden = false;
    return;
  }
  const assignees = Array.from(document.querySelectorAll('#editor-assignees input[type=checkbox]:checked')).map(i => i.value);
  const parentVal = $('editor-parent').value || null;
  const common = {
    title,
    description: $('editor-description').value,
    status: $('editor-status').value,
    parent_id: parentVal,
    assignees,
    complete_on_checklist: $('editor-complete-checklist').checked,
  };
  let body;
  if (editingTaskId) {
    body = { op: 'update', task_id: editingTaskId, ...common };
  } else {
    const checklist = $('editor-checklist').value
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
      .map(t => ({ title: t, checked: false }));
    body = { op: 'create', ...common, checklist };
  }
  $('editor-submit-btn').disabled = true;
  try {
    const res = await sendMutation(body);
    if (res && res.ok) {
      $('task-editor-dialog').close();
    } else {
      errEl.textContent = $('tasks-notice').textContent || 'Не удалось сохранить задачу';
      errEl.hidden = false;
    }
  } finally {
    $('editor-submit-btn').disabled = false;
  }
});

loadSavedAuth();
updateAuthBar();
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => {
  if (!document.hidden && !$('task-editor-dialog').open && !$('auth-dialog').open) {
    refresh();
  }
}, 15 * 1000);
verifySavedToken();
refresh();
