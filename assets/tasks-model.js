const SEOUL_FORMAT = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const COLLATOR = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });

export const STATUS_META = {
  OPEN: { label: 'Открыто', css: 'is-open' },
  IN_PROGRESS: { label: 'В работе', css: 'is-in-progress' },
  DONE: { label: 'Выполнено', css: 'is-done' },
};

export const DIMENSION_NAMES = {
  0: 'Верхний мир',
  '-1': 'Нижний мир',
  1: 'Край',
  7: 'Сумеречный лес',
  180: 'Личное пространство',
};

export function dimensionLabel(dim) {
  return DIMENSION_NAMES[String(dim)] || `Измерение ${dim}`;
}

export function normalizeQuery(text) {
  return String(text || '').trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
}

export function formatSeoulDateTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return '';
  return SEOUL_FORMAT.format(date) + ' · Сеул';
}

export function checklistProgress(task) {
  const list = Array.isArray(task?.checklist) ? task.checklist : [];
  const total = list.length;
  const done = list.reduce((acc, item) => acc + (item.checked ? 1 : 0), 0);
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
}

export function collectAssignees(tasks) {
  const names = new Set();
  for (const task of tasks || []) {
    for (const person of task.assignees || []) {
      if (person && person.name) names.add(person.name);
    }
  }
  return Array.from(names).sort((a, b) => COLLATOR.compare(a, b));
}

export function buildTaskTree(tasks) {
  const ordered = [...(tasks || [])].sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
  const byId = new Map(ordered.map(task => [task.id, task]));
  const childrenOf = new Map(ordered.map(task => [task.id, []]));
  const roots = [];

  for (const task of ordered) {
    const pid = task.parent_id;
    if (pid && pid !== task.id && byId.has(pid)) {
      childrenOf.get(pid).push(task);
    } else {
      roots.push(task);
    }
  }
  return { roots, byId, childrenOf };
}

export function taskMatches(task, { status = 'all', assignee = 'all', query = '' } = {}) {
  if (status === 'active') {
    if (task.status !== 'OPEN' && task.status !== 'IN_PROGRESS') return false;
  } else if (status !== 'all' && task.status !== status) {
    return false;
  }

  const assignees = Array.isArray(task.assignees) ? task.assignees : [];
  if (assignee === 'unassigned') {
    if (assignees.length > 0) return false;
  } else if (assignee !== 'all') {
    if (!assignees.some(p => p.name === assignee)) return false;
  }

  const q = normalizeQuery(query);
  if (!q) return true;
  const haystack = [
    task.title,
    task.description,
    task.icon?.name,
    task.track_item?.name,
    task.location?.label,
    ...(assignees.map(p => p.name)),
    ...((task.checklist || []).flatMap(item => [item.title, item.track_item?.name, item.track_ore])),
    ...((task.comments || []).flatMap(c => [c.author, c.text])),
  ].filter(Boolean).join('\n');

  return normalizeQuery(haystack).includes(q);
}

export function filterTaskTree(tasks, filters = {}) {
  const { roots, childrenOf } = buildTaskTree(tasks);
  let matchedCount = 0;

  function visit(task, seen) {
    if (seen.has(task.id)) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(task.id);
    const direct = taskMatches(task, filters);
    if (direct) matchedCount += 1;
    const kids = (childrenOf.get(task.id) || [])
      .map(child => visit(child, nextSeen))
      .filter(Boolean);
    if (!direct && kids.length === 0) return null;
    return { task, direct, children: kids };
  }

  const tree = roots.map(root => visit(root, new Set())).filter(Boolean);
  return { tree, matchedCount };
}
