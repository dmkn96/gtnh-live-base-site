import { setUpdateInfo } from './update-info.js?v=1';
import {
  STATUS_META,
  checklistProgress,
  collectAssignees,
  dimensionLabel,
  filterTaskTree,
  formatSeoulDateTime,
} from './tasks-model.js?v=1';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('ru-RU');

let payload = null;
let statusFilter = 'all';
let assigneeFilter = 'all';
let activeRequest = false;
const openComments = new Set();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function syncAssigneeOptions(tasks) {
  const select = $('tasks-assignee');
  const names = collectAssignees(tasks);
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

function renderTaskCard(node) {
  const { task, direct, children } = node;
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
  titleLine.append(
    el('span', `task-badge ${task.status}`, meta.label),
    el('h2', 'task-title', task.title),
  );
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

  if (task.checklist?.length) {
    const progress = checklistProgress(task);
    const box = el('div', 'task-checklist');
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
      li.append(el('span', 'check-mark', item.checked ? '✓' : ''));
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
      list.append(li);
    }
    box.append(head, bar, list);
    card.append(box);
  }

  if (task.comments?.length) {
    const details = el('details', 'task-comments');
    details.open = openComments.has(task.id) || task.comments.length <= 2;
    details.addEventListener('toggle', () => {
      if (!details.isConnected) return;
      if (details.open) openComments.add(task.id);
      else openComments.delete(task.id);
    });
    details.append(el('summary', null, `Комментарии (${task.comments.length})`));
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
      $('tasks-empty-text').textContent = 'Добавьте задачи в TaskNH внутри игры — они появятся на этой странице в следующем часовом обновлении.';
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

async function refresh() {
  if (activeRequest) return;
  activeRequest = true;
  try {
    const response = await fetch('api/v1/tasks.json', { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('http');
    const data = await response.json();
    if (data.schema !== 1 || !Array.isArray(data.tasks) || !['ready', 'stale', 'unavailable'].includes(data.status)) {
      throw new Error('schema');
    }
    payload = data;
    setUpdateInfo('tasks', data.observed_at, data.status);
    $('tasks-list').setAttribute('aria-busy', 'false');
    $('tasks-led').className = 'status-led ' + (data.status === 'ready' ? 'ready' : 'stale');
    $('tasks-notice').hidden = data.status === 'ready';
    $('tasks-notice').textContent = data.status === 'stale'
      ? 'Обновление задержалось. Показан последний сохранённый список задач.'
      : 'Список задач пока недоступен.';
    const savedLabel = $('tasks-saved-at');
    if (data.saved_at) {
      savedLabel.hidden = false;
      savedLabel.textContent = `Файл TaskNH сохранён: ${formatSeoulDateTime(data.saved_at)}`;
    } else {
      savedLabel.hidden = true;
    }
    updateSummary(data.counts);
    syncAssigneeOptions(data.tasks);
    render();
  } catch {
    $('tasks-list').setAttribute('aria-busy', 'false');
    setUpdateInfo('tasks', undefined, 'error');
    $('tasks-led').className = 'status-led stale';
    $('tasks-notice').hidden = false;
    $('tasks-notice').textContent = payload
      ? 'Не удалось обновить задачи. Показан предыдущий снимок.'
      : 'Не удалось загрузить задачи. Повторим автоматически.';
  } finally {
    activeRequest = false;
  }
}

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

document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60 * 1000);
refresh();
