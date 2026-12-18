// Everything is saved on the device in localStorage.
const KEY = 'dt.sessions.v1';
const ACTIVE = 'dt.active.v1';

export function loadSessions() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
}

function writeAll(all) {
  localStorage.setItem(KEY, JSON.stringify(all));
}

export function getSession(id) {
  return loadSessions().find((s) => s.id === id) || null;
}

export function saveSession(session) {
  const all = loadSessions();
  const i = all.findIndex((s) => s.id === session.id);
  if (i >= 0) all[i] = session;
  else all.push(session);
  writeAll(all);
}

export function deleteSession(id) {
  writeAll(loadSessions().filter((s) => s.id !== id));
}

function activeMap() {
  try {
    return JSON.parse(localStorage.getItem(ACTIVE)) || {};
  } catch {
    return {};
  }
}

/** The unfinished session for a mode, if there is one. */
export function getActive(mode) {
  const id = activeMap()[mode];
  if (!id) return null;
  const s = getSession(id);
  return s && !s.done ? s : null;
}

export function setActive(mode, id) {
  const map = activeMap();
  if (id) map[mode] = id;
  else delete map[mode];
  localStorage.setItem(ACTIVE, JSON.stringify(map));
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function exportJSON() {
  return JSON.stringify({ app: 'darts-trainer', version: 1, exported: new Date().toISOString(), sessions: loadSessions() }, null, 1);
}

/** Merges sessions from a backup file. Returns how many were added. */
export function importJSON(text) {
  const data = JSON.parse(text);
  const incoming = Array.isArray(data) ? data : data.sessions;
  if (!Array.isArray(incoming)) throw new Error('Not a Darts Trainer backup file');
  const all = loadSessions();
  const ids = new Set(all.map((s) => s.id));
  let added = 0;
  for (const s of incoming) {
    if (s && typeof s.id === 'string' && typeof s.type === 'string' && Array.isArray(s.darts) && !ids.has(s.id)) {
      all.push(s);
      added++;
    }
  }
  writeAll(all);
  return added;
}
