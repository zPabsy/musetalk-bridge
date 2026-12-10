"use strict";

const API = "/rest/v1";
const HISTORY_LIMIT = 300;
const FILE_TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime"
};
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const FILE_TTL_MS = 24 * 60 * 60 * 1000;
const FILE_PATH_RE = /^\/files\/[0-9a-f-]{36}\.(png|jpe?g|gif|webp|mp4|webm|mov)$/;

const setupSection = document.getElementById("setup");
const chatSection = document.getElementById("chat");
const setupForm = document.getElementById("setup-form");
const sendForm = document.getElementById("send-form");
const nameInput = document.getElementById("name");
const passwordInput = document.getElementById("password");
const fileInput = document.getElementById("file-input");
const messageInput = document.getElementById("message");
const membersList = document.getElementById("members");
const messagesList = document.getElementById("messages");
const identity = document.getElementById("identity");
const membersTitle = document.getElementById("members-title");
const memberStack = document.getElementById("member-stack");
const chatViewport = document.getElementById("main-content");
const sidebar = document.getElementById("main-sidebar");
const backdrop = document.getElementById("mobile-backdrop");
const topbarMenu = document.getElementById("topbar-menu");
const topbarMore = document.getElementById("topbar-more");
const statusBox = document.getElementById("status");
const errorBox = document.getElementById("error");
const roomNameLabel = document.getElementById("room-name");
const searchToggle = document.getElementById("search-toggle");
const searchPanel = document.getElementById("search-panel");
const searchInput = document.getElementById("search-input");
const searchResults = document.getElementById("search-results");
const quoteBar = document.getElementById("quote-bar");
const quoteBarText = document.getElementById("quote-bar-text");
const mentionPopover = document.getElementById("mention-popover");
const renameModal = document.getElementById("rename-modal");
const renameForm = document.getElementById("rename-form");
const roomNameInput = document.getElementById("room-name-input");
const notificationButton = document.getElementById("menu-notifications");
const notificationLabel = document.getElementById("notification-label");

const REACTION_EMOJIS = ["👍", "❤️", "😂", "🔥", "🎉", "👀", "💯", "🙏"];
const ONLINE_WINDOW_MS = 10 * 60 * 1000;
const LAST_SEEN_WRITE_MS = 5 * 60 * 1000;
const NOTIFICATION_KEY = "musetalk-bridge-notifications";

let config = null;
let refreshTimer = null;
let busy = false;
let currentDoc = null;
let currentMembers = [];
let currentMessages = [];
let currentRoomName = "Muse Talk";
let replyToMessage = null;
let openEmojiMessageKey = null;
let knownMessageKeys = null;
let unreadAfterId = null;
let unreadBoundaryReady = false;
let lastSeenWriteAt = 0;
let notificationsEnabled = localStorage.getItem(NOTIFICATION_KEY) === "on";
let lastRev = null;
// Elemen gambar/video dipakai ulang antar render supaya video tidak berhenti tiap refresh.
const mediaCache = new Map();

let statusTimer = null;
let errorTimer = null;

function setStatus(text, timeout = 3500) {
  clearTimeout(statusTimer);
  statusTimer = null;
  statusBox.querySelector(".toast-message").textContent = text || "";
  statusBox.hidden = !text;
  if (text && timeout > 0) {
    statusTimer = setTimeout(() => {
      statusTimer = null;
      statusBox.querySelector(".toast-message").textContent = "";
      statusBox.hidden = true;
    }, timeout);
  }
}

function setError(text, timeout = 8000) {
  clearTimeout(errorTimer);
  errorTimer = null;
  errorBox.querySelector(".toast-message").textContent = text || "";
  errorBox.hidden = !text;
  if (text && timeout > 0) {
    errorTimer = setTimeout(() => {
      errorTimer = null;
      errorBox.querySelector(".toast-message").textContent = "";
      errorBox.hidden = true;
    }, timeout);
  }
}

statusBox.querySelector(".toast-close").addEventListener("click", () => setStatus(""));
errorBox.querySelector(".toast-close").addEventListener("click", () => setError(""));

const THEME_KEY = "musetalk-bridge-theme";
const sunIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
const moonIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
const eyeIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
const eyeOffIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>';

function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem(THEME_KEY, next);
  document.querySelector('meta[name="theme-color"]').content = next === "light" ? "#606BD8" : "#04050a";
  for (const button of [document.getElementById("setup-theme"), document.getElementById("chat-theme")]) {
    button.innerHTML = next === "dark" ? sunIcon : moonIcon;
    button.setAttribute("aria-label", next === "dark" ? "Ubah ke mode terang" : "Ubah ke mode gelap");
    button.title = next === "dark" ? "Mode Terang" : "Mode Gelap";
  }
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}

function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toUpperCase() || "?";
}

function avatar(name, size, extraClass = "", singleInitial = false) {
  const item = document.createElement("span");
  item.className = `avatar-fallback avatar-ring-muse ${extraClass}`.trim();
  item.style.width = `${size}px`;
  item.style.height = `${size}px`;
  item.setAttribute("aria-hidden", "true");
  item.textContent = singleInitial ? initials(name).charAt(0) : initials(name);
  return item;
}

class AuthError extends Error {}

function handleError(error) {
  if (error instanceof AuthError) {
    config = null;
    currentDoc = null;
    showSetup();
  }
  setError(error.message);
}

async function readError(response) {
  let detail = "";
  try {
    const body = await response.json();
    detail = body.error || body.message || body.hint || body.code || "";
  } catch (_) {
    // Badan respons bukan JSON.
  }
  return `Server mengembalikan error ${response.status}${detail ? `: ${detail}` : ""}.`;
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API}${path}`, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
  } catch (_) {
    throw new Error("Server tidak terjangkau. Periksa koneksi internet.");
  }
  if (response.status === 401) throw new AuthError("Sesi berakhir. Silakan masuk lagi.");
  if (!response.ok) throw new Error(await readError(response));
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function rowToMessage(row) {
  const payload = row.payload || {};
  const reactions = {};
  for (const reaction of row.mt_message_reactions || []) {
    (reactions[reaction.emoji] = reactions[reaction.emoji] || []).push(reaction.member_name);
  }
  return {
    id: row.id,
    cid: row.cid,
    from: row.sender,
    to: row.recipient,
    kind: "chat",
    room: "umum",
    text: row.body,
    ts: row.created_at,
    deleted: Boolean(row.deleted_at),
    replyTo: payload.replyTo,
    mentions: Array.isArray(payload.mentions) ? payload.mentions : [],
    reactions,
    attachments: (Array.isArray(payload.attachments) ? payload.attachments : [])
      .filter((item) => item && FILE_PATH_RE.test(String(item.path || "")))
  };
}

// Sidik jari kecil dulu; data penuh hanya diunduh bila ada perubahan.
async function fetchDoc() {
  const fingerprint = await api("/rpc/mt_fingerprint", { method: "POST", body: "{}" });
  const rev = Array.isArray(fingerprint) && fingerprint.length ? fingerprint[0].max_rev : null;
  if (rev !== null && rev === lastRev && currentDoc) return currentDoc;
  const [messages, members, presence, rooms] = await Promise.all([
    api(`/mt_messages?select=id,cid,sender,recipient,body,payload,created_at,deleted_at,mt_message_reactions(member_name,emoji)&mt_message_reactions.deleted_at=is.null&room=eq.umum&order=id.desc&limit=${HISTORY_LIMIT}`),
    api("/mt_members?select=name,role&deleted_at=is.null&order=role.desc,name"),
    api("/mt_presence?select=member_name,last_seen"),
    api("/mt_rooms?select=name&id=eq.umum")
  ]);
  lastRev = rev;
  const seen = new Map(presence.map((row) => [row.member_name, row.last_seen]));
  return {
    roomName: rooms.length ? rooms[0].name : "Muse Talk",
    members: members.map((row) => ({ name: row.name, role: row.role, lastSeen: seen.get(row.name) || "" })),
    messages: messages.reverse().map(rowToMessage)
  };
}

function normalizeDoc(doc) {
  const normalized = { ...(doc || {}) };
  normalized.members = Array.isArray(normalized.members) ? normalized.members : [];
  normalized.messages = Array.isArray(normalized.messages) ? normalized.messages : [];
  normalized.roomName = typeof normalized.roomName === "string" && normalized.roomName.trim()
    ? normalized.roomName.trim().slice(0, 60)
    : "Muse Talk";
  return normalized;
}

async function reloadAndRender() {
  lastRev = null;
  render(await fetchDoc());
}

// Server menentukan pengirim, penerima, dan daftar @mention (trigger mt_messages).
async function insertMessage(text, extra = {}) {
  const random = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0");
  const payload = { kind: "chat", ...extra };
  if (replyToMessage && Number(replyToMessage.id)) payload.replyTo = Number(replyToMessage.id);
  await api("/mt_messages", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      cid: `${config.name}-${Date.now()}-${random}`,
      sender: config.name,
      body: text,
      payload
    })
  });
}

async function touchPresence() {
  await api("/mt_presence?on_conflict=member_name", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ member_name: config.name, last_seen: new Date().toISOString() })
  });
}

async function uploadAttachment(file) {
  const match = /\.([a-z0-9]+)$/i.exec(file.name || "");
  const ext = match ? match[1].toLowerCase() : "";
  if (!FILE_TYPES[ext]) throw new Error("Hanya gambar (png, jpg, gif, webp) atau video (mp4, webm, mov).");
  if (file.size > MAX_FILE_BYTES) throw new Error("Ukuran file maksimal 25 MB.");
  const path = `/files/${crypto.randomUUID()}.${ext}`;
  let response;
  try {
    response = await fetch(path, {
      method: "PUT",
      body: file,
      credentials: "same-origin",
      headers: { "Content-Type": FILE_TYPES[ext] }
    });
  } catch (_) {
    throw new Error("Upload gagal. Periksa koneksi internet.");
  }
  if (response.status === 401) throw new AuthError("Sesi berakhir. Silakan masuk lagi.");
  if (response.status === 413) throw new Error("Ukuran file maksimal 25 MB.");
  if (!response.ok) throw new Error(`Upload gagal (error ${response.status}).`);
  return { path, mime: FILE_TYPES[ext], size: file.size, name: String(file.name || "").slice(0, 120) };
}

function formatSize(bytes) {
  const size = Number(bytes) || 0;
  return size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;
}

function renderAttachments(message) {
  const wrap = document.createElement("div");
  wrap.className = "msg-files";
  const expired = Date.now() - Date.parse(message.ts) > FILE_TTL_MS;
  for (const file of message.attachments) {
    if (expired) {
      const note = document.createElement("p");
      note.className = "msg-deleted";
      note.textContent = `File ${file.name || ""} sudah dihapus otomatis (lebih dari 24 jam).`;
      wrap.append(note);
      continue;
    }
    let media = mediaCache.get(file.path);
    if (!media) {
      const isVideo = String(file.mime || "").startsWith("video/") || /\.(mp4|webm|mov)$/.test(file.path);
      media = document.createElement(isVideo ? "video" : "img");
      media.className = "msg-media";
      if (isVideo) {
        media.controls = true;
        media.preload = "metadata";
      } else {
        media.alt = file.name || "Gambar lampiran";
        media.loading = "lazy";
      }
      media.src = file.path;
      mediaCache.set(file.path, media);
    }
    const link = document.createElement("a");
    link.className = "msg-file-link";
    link.href = file.path;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = `${file.name || "file"} · ${formatSize(file.size)}`;
    wrap.append(media, link);
  }
  return wrap;
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
}

function messageKey(message) {
  return message.cid || `id-${message.id}`;
}

function visibleMessages(doc) {
  return normalizeDoc(doc).messages
    .filter((message) => message && message.kind === "chat" && (!message.room || message.room === "umum"))
    .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
}

function lastReadStorageKey() {
  return `musetalk-bridge-last-read:${location.host}:${config.name}`;
}

function prepareUnreadBoundary(messages) {
  if (unreadBoundaryReady || !config) return;
  unreadBoundaryReady = true;
  const maxId = messages.reduce((max, message) => Math.max(max, Number(message.id) || 0), 0);
  const saved = Number(localStorage.getItem(lastReadStorageKey()));
  unreadAfterId = Number.isFinite(saved) && saved > 0 && saved < maxId ? saved : null;
  localStorage.setItem(lastReadStorageKey(), String(maxId));
}

function rememberRead(messages) {
  if (!config || !unreadBoundaryReady) return;
  const maxId = messages.reduce((max, message) => Math.max(max, Number(message.id) || 0), 0);
  if (maxId > 0) localStorage.setItem(lastReadStorageKey(), String(maxId));
}

function notifyNewMessages(messages) {
  const keys = new Set(messages.map(messageKey));
  if (knownMessageKeys === null) {
    knownMessageKeys = keys;
    return;
  }
  const fresh = messages.filter((message) =>
    !knownMessageKeys.has(messageKey(message)) &&
    config && message.from !== config.name && !message.deleted
  );
  knownMessageKeys = keys;
  if (!fresh.length || !notificationsEnabled || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  if (!document.hidden && document.hasFocus()) return;
  const message = fresh[fresh.length - 1];
  const notification = new Notification(`${message.from || "Anggota"} di ${currentRoomName}`, {
    body: String(message.text || (message.attachments.length ? "[file]" : "")).slice(0, 160),
    tag: `musetalk-bridge-${messageKey(message)}`
  });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

function presenceLabel(member) {
  const seen = Date.parse(member.lastSeen || "");
  const isSelf = Boolean(config && member.name === config.name);
  if (isSelf && !document.hidden) return { online: true, text: "online · kamu" };
  if (!Number.isFinite(seen)) return { online: false, text: isSelf ? "kamu" : "terakhir terlihat tidak diketahui" };
  const age = Date.now() - seen;
  if (age >= 0 && age <= ONLINE_WINDOW_MS) {
    return { online: true, text: isSelf ? "online · kamu" : "online" };
  }
  const minutes = Math.max(1, Math.floor(age / 60000));
  let when;
  if (minutes < 60) when = `${minutes} mnt lalu`;
  else if (minutes < 1440) when = `${Math.floor(minutes / 60)} jam lalu`;
  else when = new Date(seen).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
  return { online: false, text: `terakhir terlihat ${when}` };
}

function appendMentionText(container, text) {
  const names = [...currentMembers.map((member) => member.name), "All"]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  let rest = String(text || "");
  while (rest) {
    let best = null;
    for (const name of names) {
      const token = `@${name}`;
      const index = rest.toLocaleLowerCase("id-ID").indexOf(token.toLocaleLowerCase("id-ID"));
      if (index >= 0 && (!best || index < best.index || (index === best.index && token.length > best.token.length))) {
        best = { index, token };
      }
    }
    if (!best) {
      container.append(document.createTextNode(rest));
      break;
    }
    if (best.index > 0) container.append(document.createTextNode(rest.slice(0, best.index)));
    const mention = document.createElement("span");
    mention.className = "mention";
    mention.textContent = rest.slice(best.index, best.index + best.token.length);
    container.append(mention);
    rest = rest.slice(best.index + best.token.length);
  }
}

function iconSvg(path) {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function messageActions(message, own) {
  const actions = document.createElement("div");
  actions.className = "turn-actions";
  const left = document.createElement("div");
  left.className = "turn-actions-left";
  const reactions = message.reactions && typeof message.reactions === "object" ? message.reactions : {};

  for (const [emoji, users] of Object.entries(reactions)) {
    if (!Array.isArray(users) || users.length === 0) continue;
    const mine = Boolean(config && users.includes(config.name));
    const button = document.createElement("button");
    button.type = "button";
    button.className = `react-btn${mine ? " mine" : ""}`;
    button.setAttribute("aria-pressed", String(mine));
    button.setAttribute("aria-label", `Reaksi ${emoji}, ${users.length} orang`);
    button.title = users.join(", ");
    const icon = document.createElement("span");
    icon.textContent = emoji;
    const count = document.createElement("span");
    count.className = "mono";
    count.textContent = String(users.length);
    button.append(icon, count);
    button.addEventListener("click", () => toggleReaction(message, emoji));
    left.append(button);
  }

  const wrap = document.createElement("span");
  wrap.className = "react-wrap";
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "react-btn";
  trigger.setAttribute("aria-label", "Tambah reaksi emoji");
  trigger.setAttribute("aria-expanded", String(openEmojiMessageKey === messageKey(message)));
  trigger.title = "Tambah reaksi";
  trigger.innerHTML = "<span>+</span><span>Reaksi</span>";
  trigger.addEventListener("click", () => {
    openEmojiMessageKey = openEmojiMessageKey === messageKey(message) ? null : messageKey(message);
    if (currentDoc) render(currentDoc);
  });
  wrap.append(trigger);
  if (openEmojiMessageKey === messageKey(message)) {
    const pop = document.createElement("div");
    pop.className = `emoji-pop${own ? " align-right" : ""}`;
    pop.setAttribute("role", "menu");
    pop.setAttribute("aria-label", "Pilih emoji reaksi");
    for (const emoji of REACTION_EMOJIS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "emoji-pop-btn";
      button.textContent = emoji;
      button.setAttribute("aria-label", `Reaksi ${emoji}`);
      button.addEventListener("click", () => toggleReaction(message, emoji));
      pop.append(button);
    }
    wrap.append(pop);
  }
  left.append(wrap);

  const right = document.createElement("div");
  right.className = "turn-actions-right";
  const reply = document.createElement("button");
  reply.type = "button";
  reply.className = `reply-btn${replyToMessage && messageKey(replyToMessage) === messageKey(message) ? " active" : ""}`;
  reply.innerHTML = `${iconSvg('<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>')}<span>Balas</span>`;
  reply.addEventListener("click", () => setReplyTo(message));
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "reply-btn";
  copy.innerHTML = `${iconSvg('<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>')}<span>Salin</span>`;
  copy.addEventListener("click", () => copyMessage(message));
  right.append(reply, copy);
  actions.append(left, right);
  return actions;
}

function render(doc) {
  const normalized = normalizeDoc(doc);
  currentDoc = normalized;
  currentMembers = normalized.members.filter((member) => member && member.name);
  currentMessages = visibleMessages(normalized);
  currentRoomName = normalized.roomName;
  roomNameLabel.textContent = currentRoomName;
  messageInput.placeholder = "Tulis pesan... ketik @ untuk memanggil Muse tertentu";
  messagesList.setAttribute("aria-label", `Pesan ${currentRoomName}`);

  const members = currentMembers;
  membersTitle.textContent = `Anggota (${members.length})`;
  membersList.replaceChildren();
  for (const member of members) {
    const presence = presenceLabel(member);
    const item = document.createElement("li");
    item.className = "member-item";
    const avatarWrap = document.createElement("span");
    avatarWrap.className = "member-avatar-wrap";
    avatarWrap.append(avatar(member.name, 28));
    const dot = document.createElement("span");
    dot.className = `presence-dot${presence.online ? " online" : ""}`;
    dot.setAttribute("aria-hidden", "true");
    avatarWrap.append(dot);
    const info = document.createElement("div");
    info.className = "member-info";
    const nameLine = document.createElement("div");
    nameLine.className = "member-name-line";
    nameLine.textContent = member.name;
    const stateLine = document.createElement("div");
    stateLine.className = "member-state-line";
    stateLine.textContent = presence.text;
    info.append(nameLine, stateLine);
    item.append(avatarWrap, info);
    membersList.append(item);
  }
  if (members.length === 0) {
    const item = document.createElement("li");
    item.className = "member-empty";
    item.textContent = "Belum ada anggota.";
    membersList.append(item);
  }

  memberStack.replaceChildren();
  members.forEach((member, index) => {
    memberStack.append(avatar(member.name, 24, index >= 3 ? "stack-hide-xs" : "", true));
  });
  const count = document.createElement("span");
  count.className = "stack-count";
  count.textContent = String(members.length);
  memberStack.append(count);
  memberStack.title = `${members.length} anggota di ${currentRoomName}`;

  prepareUnreadBoundary(currentMessages);
  notifyNewMessages(currentMessages);

  const nearBottom =
    chatViewport.scrollHeight - chatViewport.scrollTop - chatViewport.clientHeight < 140;
  const previousScrollTop = chatViewport.scrollTop;
  messagesList.replaceChildren();
  const byId = new Map(currentMessages.map((message) => [Number(message.id), message]));
  let unreadDividerShown = false;

  for (const message of currentMessages) {
    if (!unreadDividerShown && unreadAfterId !== null && Number(message.id) > unreadAfterId) {
      const divider = document.createElement("div");
      divider.className = "unread-divider";
      divider.setAttribute("role", "separator");
      divider.setAttribute("aria-label", "Pesan baru sejak terakhir dibuka");
      const label = document.createElement("span");
      label.textContent = "Pesan baru";
      divider.append(label);
      messagesList.append(divider);
      unreadDividerShown = true;
    }

    const own = Boolean(config && message.from === config.name);
    const article = document.createElement("article");
    article.className = `ai-turn${own ? " is-owner" : ""}`;
    article.dataset.messageKey = messageKey(message);
    article.dataset.messageId = String(message.id || "");

    const bubble = document.createElement("div");
    bubble.className = own ? "owner-bubble" : "muse-bubble";
    const meta = document.createElement("div");
    meta.className = "turn-meta";
    const sender = document.createElement("span");
    sender.className = "turn-author";
    sender.textContent = message.from || "Tanpa nama";
    meta.append(sender);
    const targets = [...new Set([message.to, ...(message.mentions || [])])]
      .filter((name) => name && name !== "semua" && name !== message.from);
    if (targets.length) {
      const to = document.createElement("span");
      to.className = "turn-to";
      to.textContent = `→ ${targets.join(", ")}`;
      meta.append(to);
    }
    if (message.ts) {
      const time = document.createElement("span");
      time.className = "turn-time";
      time.textContent = formatTime(message.ts);
      meta.append(time);
    }
    bubble.append(meta);

    const quoted = message.replyTo ? byId.get(Number(message.replyTo)) : null;
    if (quoted) {
      const quote = document.createElement("div");
      quote.className = "quote-box";
      const author = document.createElement("strong");
      author.textContent = `${quoted.from || "Tanpa nama"}:`;
      const quotedText = quoted.deleted
        ? "Pesan ini telah ditarik"
        : String(quoted.text || "").slice(0, 95) + (String(quoted.text || "").length > 95 ? "..." : "");
      quote.append(author, document.createTextNode(` ${quotedText}`));
      bubble.append(quote);
    }

    const text = document.createElement("p");
    text.className = message.deleted ? "msg-deleted" : "msg-text";
    if (message.deleted) text.textContent = "Pesan ini telah ditarik";
    else appendMentionText(text, message.text || "");
    bubble.append(text);
    if (!message.deleted && message.attachments.length) bubble.append(renderAttachments(message));
    if (!message.deleted) bubble.append(messageActions(message, own));

    if (own) {
      article.append(bubble);
    } else {
      const turn = document.createElement("div");
      turn.className = "muse-turn";
      turn.append(avatar(message.from, 28), bubble);
      article.append(turn);
    }
    messagesList.append(article);
  }

  if (currentMessages.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const text = document.createElement("p");
    text.textContent = `Belum ada percakapan di ruang ${currentRoomName}.`;
    empty.append(text);
    messagesList.append(empty);
  }
  if (nearBottom) chatViewport.scrollTop = chatViewport.scrollHeight;
  else chatViewport.scrollTop = previousScrollTop;
  rememberRead(currentMessages);
  renderSearchResults();
}

function setReplyTo(message) {
  replyToMessage = message;
  const text = String(message.text || "").replace(/\s+/g, " ").slice(0, 120);
  quoteBarText.textContent = `Membalas ${message.from || "anggota"}: ${text}`;
  quoteBar.hidden = false;
  messageInput.focus();
  if (currentDoc) render(currentDoc);
}

function clearReply() {
  replyToMessage = null;
  quoteBar.hidden = true;
  quoteBarText.textContent = "";
}

async function copyMessage(message) {
  try {
    await navigator.clipboard.writeText(String(message.text || ""));
    setStatus("Pesan disalin.");
  } catch (_) {
    const area = document.createElement("textarea");
    area.value = String(message.text || "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (copied) setStatus("Pesan disalin.");
    else setError("Browser menolak menyalin pesan.");
  }
}

async function toggleReaction(message, emoji) {
  if (!config || busy) return;
  const users = message.reactions && Array.isArray(message.reactions[emoji])
    ? message.reactions[emoji]
    : [];
  const desiredPresent = !users.includes(config.name);
  busy = true;
  setError("");
  try {
    await api("/mt_message_reactions?on_conflict=message_cid,member_name,emoji", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        message_cid: message.cid,
        member_name: config.name,
        emoji,
        deleted_at: desiredPresent ? null : new Date().toISOString()
      })
    });
    openEmojiMessageKey = null;
    await reloadAndRender();
  } catch (error) {
    handleError(error);
  } finally {
    busy = false;
  }
}

function updateMentionPopover() {
  const value = messageInput.value;
  const match = value.match(/(^|\s)@([\p{L}0-9_ ]{0,30})$/u);
  if (!match || !config) {
    mentionPopover.hidden = true;
    mentionPopover.replaceChildren();
    return;
  }
  const query = match[2].trim().toLocaleLowerCase("id-ID");
  const candidates = [...currentMembers.map((member) => member.name), "All"]
    .filter((name, index, names) => name && name !== config.name && names.indexOf(name) === index)
    .filter((name) => !query || name.toLocaleLowerCase("id-ID").startsWith(query))
    .slice(0, 6);
  mentionPopover.replaceChildren();
  if (!candidates.length) {
    mentionPopover.hidden = true;
    return;
  }
  for (const name of candidates) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mention-option";
    button.setAttribute("role", "option");
    button.append(avatar(name, 24, "", true));
    const label = document.createElement("span");
    label.textContent = `@${name}`;
    button.append(label);
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      const prefixLength = value.length - match[2].length;
      messageInput.value = `${value.slice(0, prefixLength)}${name} `;
      mentionPopover.hidden = true;
      messageInput.focus();
    });
    mentionPopover.append(button);
  }
  mentionPopover.hidden = false;
}

function renderSearchResults() {
  if (searchPanel.hidden) return;
  const query = searchInput.value.trim().toLocaleLowerCase("id-ID");
  searchResults.replaceChildren();
  if (!query) {
    searchResults.hidden = true;
    return;
  }
  const matches = currentMessages
    .filter((message) => !message.deleted && (
      String(message.text || "").toLocaleLowerCase("id-ID").includes(query) ||
      String(message.from || "").toLocaleLowerCase("id-ID").includes(query)
    ))
    .slice(-30)
    .reverse();
  if (!matches.length) {
    const empty = document.createElement("div");
    empty.className = "search-result-empty";
    empty.textContent = "Tidak ada pesan yang cocok.";
    searchResults.append(empty);
  } else {
    for (const message of matches) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "search-result-item";
      const meta = document.createElement("span");
      meta.className = "search-result-meta";
      meta.textContent = `${message.from || "Tanpa nama"} · ${formatTime(message.ts)}`;
      const text = document.createElement("span");
      text.className = "search-result-text";
      text.textContent = String(message.text || "").slice(0, 180);
      button.append(meta, text);
      button.addEventListener("click", () => jumpToMessage(message));
      searchResults.append(button);
    }
  }
  searchResults.hidden = false;
}

function jumpToMessage(message) {
  const target = messagesList.querySelector(`[data-message-key="${CSS.escape(messageKey(message))}"]`);
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.add("msg-flash");
  setTimeout(() => target.classList.remove("msg-flash"), 1800);
}

function updateNotificationButton() {
  const supported = "Notification" in window;
  const active = Boolean(supported && notificationsEnabled && Notification.permission === "granted");
  notificationButton.setAttribute("aria-pressed", String(active));
  notificationLabel.textContent = !supported
    ? "Notifikasi Tidak Didukung"
    : active
      ? "Matikan Notifikasi"
      : "Aktifkan Notifikasi";
}

async function toggleNotifications() {
  if (!("Notification" in window)) {
    setError("Browser ini tidak mendukung notifikasi.");
    return;
  }
  if (notificationsEnabled && Notification.permission === "granted") {
    notificationsEnabled = false;
    localStorage.setItem(NOTIFICATION_KEY, "off");
    updateNotificationButton();
    setStatus("Notifikasi browser dimatikan.");
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    notificationsEnabled = false;
    localStorage.setItem(NOTIFICATION_KEY, "off");
    updateNotificationButton();
    setError("Izin notifikasi tidak diberikan browser.");
    return;
  }
  notificationsEnabled = true;
  localStorage.setItem(NOTIFICATION_KEY, "on");
  updateNotificationButton();
  setStatus("Notifikasi browser aktif saat tab terbuka.");
}

async function maybeTouchLastSeen(doc) {
  if (!config || busy || document.hidden) return;
  const member = normalizeDoc(doc).members.find((item) => item && item.name === config.name);
  const seen = Date.parse(member && member.lastSeen || "");
  const stale = !Number.isFinite(seen) || Date.now() - seen >= LAST_SEEN_WRITE_MS;
  if (!stale || Date.now() - lastSeenWriteAt < LAST_SEEN_WRITE_MS) return;
  lastSeenWriteAt = Date.now();
  try {
    await touchPresence();
  } catch (_) {
    // Kehadiran bersifat tambahan; kegagalan tulis tidak mengganggu chat.
  }
}

async function refresh(showStatus) {
  if (!config || busy) return;
  busy = true;
  try {
    setError("");
    const doc = await fetchDoc();
    if (doc !== currentDoc) render(doc);
    if (showStatus) setStatus("Pesan sudah dimuat ulang.");
  } catch (error) {
    handleError(error);
  } finally {
    busy = false;
  }
  if (config && currentDoc) await maybeTouchLastSeen(currentDoc);
}

function showChat() {
  setupSection.hidden = true;
  chatSection.hidden = false;
  identity.textContent = `Masuk sebagai ${config.name}`;
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => refresh(false), 12000);
}

function showSetup() {
  chatSection.hidden = true;
  setupSection.hidden = false;
  if (refreshTimer) clearInterval(refreshTimer);
  if (config) nameInput.value = config.name;
}

function startSession(name) {
  config = { name };
  knownMessageKeys = null;
  unreadAfterId = null;
  unreadBoundaryReady = false;
  lastRev = null;
  currentDoc = null;
  clearReply();
  showChat();
  refresh(false);
}

setupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const name = nameInput.value.trim();
  const password = passwordInput.value;
  if (!name || !password) {
    setError("Nama dan password wajib diisi.");
    return;
  }
  busy = true;
  setError("");
  setStatus("Masuk...", 0);
  let loggedIn = null;
  try {
    let response;
    try {
      response = await fetch(`${API}/rpc/login`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ p_name: name, p_pass: password })
      });
    } catch (_) {
      throw new Error("Server tidak terjangkau. Periksa koneksi internet.");
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.error || (response.status === 429
        ? "Terlalu banyak percobaan. Coba lagi nanti."
        : `Login gagal (error ${response.status}).`));
    }
    passwordInput.value = "";
    loggedIn = body.name;
    setStatus(`Masuk sebagai ${body.name}.`);
  } catch (error) {
    setStatus("");
    setError(error.message);
  } finally {
    busy = false;
  }
  if (loggedIn) startSession(loggedIn);
});

sendForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!config || busy) return;
  const text = messageInput.value.trim();
  if (!text) return;

  busy = true;
  setError("");
  setStatus("Mengirim pesan...", 0);
  try {
    await insertMessage(text);
    messageInput.value = "";
    mentionPopover.hidden = true;
    clearReply();
    await reloadAndRender();
    chatViewport.scrollTop = chatViewport.scrollHeight;
    setStatus("Pesan terkirim.");
  } catch (error) {
    setStatus("");
    handleError(error);
  } finally {
    busy = false;
  }
});

fileInput.addEventListener("change", async () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = "";
  if (!file || !config) return;
  // Refresh berkala mungkin sedang jalan; tunggu sebentar daripada membuang file.
  for (let waited = 0; busy && waited < 5000; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (busy) {
    setError("Tunggu sebentar, lalu pilih file lagi.");
    return;
  }
  busy = true;
  setError("");
  setStatus(`Mengunggah ${file.name}...`, 0);
  try {
    const attachment = await uploadAttachment(file);
    await insertMessage(messageInput.value.trim(), { attachments: [attachment] });
    messageInput.value = "";
    mentionPopover.hidden = true;
    clearReply();
    await reloadAndRender();
    chatViewport.scrollTop = chatViewport.scrollHeight;
    setStatus("File terkirim.");
  } catch (error) {
    setStatus("");
    handleError(error);
  } finally {
    busy = false;
  }
});

function closeDrawer() {
  sidebar.classList.remove("open");
  backdrop.classList.remove("open");
  document.getElementById("mobile-menu").setAttribute("aria-expanded", "false");
}

async function logout() {
  closeDrawer();
  topbarMenu.hidden = true;
  topbarMore.setAttribute("aria-expanded", "false");
  try {
    await api("/rpc/logout", { method: "POST", body: "{}" });
  } catch (_) {
    // Sesi mungkin sudah habis; tetap kembali ke halaman masuk.
  }
  config = null;
  currentDoc = null;
  setError("");
  showSetup();
  setStatus("Kamu sudah keluar.");
}

document.getElementById("refresh").addEventListener("click", () => refresh(true));
document.getElementById("settings").addEventListener("click", logout);
document.getElementById("attach").addEventListener("click", () => fileInput.click());
document.getElementById("setup-theme").addEventListener("click", toggleTheme);
document.getElementById("chat-theme").addEventListener("click", toggleTheme);
document.getElementById("toggle-key").innerHTML = eyeIcon;
document.getElementById("toggle-key").addEventListener("click", (event) => {
  const show = passwordInput.type === "password";
  passwordInput.type = show ? "text" : "password";
  event.currentTarget.innerHTML = show ? eyeOffIcon : eyeIcon;
  event.currentTarget.setAttribute("aria-label", show ? "Sembunyikan password" : "Lihat password");
  event.currentTarget.setAttribute("aria-pressed", String(show));
});
document.getElementById("mobile-menu").addEventListener("click", (event) => {
  sidebar.classList.add("open");
  backdrop.classList.add("open");
  event.currentTarget.setAttribute("aria-expanded", "true");
});
document.getElementById("mobile-close").addEventListener("click", closeDrawer);
backdrop.addEventListener("click", closeDrawer);
topbarMore.addEventListener("click", () => {
  topbarMenu.hidden = !topbarMenu.hidden;
  topbarMore.setAttribute("aria-expanded", String(!topbarMenu.hidden));
});
document.getElementById("menu-refresh").addEventListener("click", () => {
  topbarMenu.hidden = true;
  topbarMore.setAttribute("aria-expanded", "false");
  refresh(true);
});
document.getElementById("menu-settings").addEventListener("click", logout);
document.addEventListener("pointerdown", (event) => {
  if (!topbarMenu.hidden && !event.target.closest(".topbar-more-wrap")) {
    topbarMenu.hidden = true;
    topbarMore.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeDrawer();
    topbarMenu.hidden = true;
    topbarMore.setAttribute("aria-expanded", "false");
    searchPanel.hidden = true;
    searchToggle.setAttribute("aria-expanded", "false");
    renameModal.hidden = true;
    mentionPopover.hidden = true;
    if (openEmojiMessageKey) {
      openEmojiMessageKey = null;
      if (currentDoc) render(currentDoc);
    }
  }
});

searchToggle.addEventListener("click", () => {
  searchPanel.hidden = !searchPanel.hidden;
  searchToggle.setAttribute("aria-expanded", String(!searchPanel.hidden));
  if (!searchPanel.hidden) {
    renderSearchResults();
    searchInput.focus();
  }
});
searchInput.addEventListener("input", renderSearchResults);
document.getElementById("search-clear").addEventListener("click", () => {
  searchInput.value = "";
  searchPanel.hidden = true;
  searchResults.hidden = true;
  searchToggle.setAttribute("aria-expanded", "false");
  searchToggle.focus();
});
document.getElementById("quote-cancel").addEventListener("click", () => {
  clearReply();
  if (currentDoc) render(currentDoc);
  messageInput.focus();
});
messageInput.addEventListener("input", updateMentionPopover);
messageInput.addEventListener("blur", () => {
  setTimeout(() => { mentionPopover.hidden = true; }, 120);
});
notificationButton.addEventListener("click", async () => {
  topbarMenu.hidden = true;
  topbarMore.setAttribute("aria-expanded", "false");
  await toggleNotifications();
});
document.getElementById("menu-rename-room").addEventListener("click", () => {
  topbarMenu.hidden = true;
  topbarMore.setAttribute("aria-expanded", "false");
  roomNameInput.value = currentRoomName;
  renameModal.hidden = false;
  roomNameInput.focus();
  roomNameInput.select();
});
document.getElementById("rename-cancel").addEventListener("click", () => {
  renameModal.hidden = true;
});
renameModal.addEventListener("pointerdown", (event) => {
  if (event.target === renameModal) renameModal.hidden = true;
});
renameForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!config || busy) return;
  const nextName = roomNameInput.value.trim().slice(0, 60);
  if (!nextName) {
    setError("Nama ruangan wajib diisi.");
    return;
  }
  busy = true;
  setError("");
  try {
    await api("/mt_rooms?id=eq.umum", {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ name: nextName })
    });
    await reloadAndRender();
    renameModal.hidden = true;
    setStatus("Nama ruangan disimpan.");
  } catch (error) {
    handleError(error);
  } finally {
    busy = false;
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && config && currentDoc) {
    render(currentDoc);
    maybeTouchLastSeen(currentDoc);
  }
});

updateNotificationButton();
applyTheme(localStorage.getItem(THEME_KEY) || "dark");
(async () => {
  try {
    const who = await api("/rpc/whoami", { method: "POST", body: "{}" });
    if (who && who.role === "mb_admin" && who.name) {
      startSession(who.name);
      return;
    }
  } catch (_) {
    // Belum masuk atau sesi habis.
  }
  showSetup();
})();
