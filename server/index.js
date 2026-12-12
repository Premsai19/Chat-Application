const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const os = require("os");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || "*";
const DATA_FILE = process.env.CHAT_DATA_FILE || path.join(__dirname, "data", "chat-store.json");

app.use(cors({
  origin: CLIENT_URL,
  methods: ["GET", "POST"]
}));
app.use(express.json());

const PRESET_ROOMS = ["General", "Tech", "Gaming", "Random"];
const MAX_ROOM_HISTORY = 100;
const MAX_DM_HISTORY = 100;
const MAX_MESSAGE_LENGTH = 2000;

// State storage
// socketId -> { username, room, clientId }
const users = new Map();
// room -> Array of recent messages (buffer up to MAX_ROOM_HISTORY)
const roomMessages = new Map();
// dmKey (sorted "clientA::clientB") -> Array of recent DM messages
const dmMessages = new Map();
// Track all active/created rooms
const knownRooms = new Set(PRESET_ROOMS);

let saveTimer = null;

function loadStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed.rooms)) {
      for (const r of parsed.rooms) {
        if (typeof r === "string" && r.trim()) {
          knownRooms.add(r.trim());
        }
      }
    }

    if (parsed.roomMessages && typeof parsed.roomMessages === "object") {
      for (const [roomName, msgs] of Object.entries(parsed.roomMessages)) {
        if (Array.isArray(msgs)) {
          knownRooms.add(roomName);
          roomMessages.set(roomName, msgs.slice(-MAX_ROOM_HISTORY));
        }
      }
    }

    if (parsed.dmMessages && typeof parsed.dmMessages === "object") {
      for (const [dmKey, msgs] of Object.entries(parsed.dmMessages)) {
        if (Array.isArray(msgs)) {
          dmMessages.set(dmKey, msgs.slice(-MAX_DM_HISTORY));
        }
      }
    }

    console.log(`[Store] Loaded persisted history from ${DATA_FILE}`);
  } catch (err) {
    console.error("[Store] Failed to load chat store:", err.message);
  }
}

function writeStoreSync() {
  try {
    const dir = path.dirname(DATA_FILE);
    fs.mkdirSync(dir, { recursive: true });
    const payload = {
      rooms: Array.from(knownRooms),
      roomMessages: Object.fromEntries(roomMessages.entries()),
      dmMessages: Object.fromEntries(dmMessages.entries())
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(payload, null, 2), "utf8");
  } catch (err) {
    console.error("[Store] Failed to save chat store:", err.message);
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeStoreSync();
  }, 250);
}

loadStore();

function createId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatTime() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function getDmKey(clientA, clientB) {
  return [String(clientA), String(clientB)].sort().join("::");
}

function isDmParticipant(dmKey, clientId) {
  if (!dmKey || !clientId) return false;
  const parts = dmKey.split("::");
  return parts.length === 2 && (parts[0] === clientId || parts[1] === clientId);
}

// Basic health check endpoint
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    activeUsers: users.size,
    rooms: getRoomList(),
    persistedRooms: roomMessages.size,
    persistedDms: dmMessages.size
  });
});

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: CLIENT_URL,
    methods: ["GET", "POST"]
  }
});

function getUsersInRoom(room) {
  const roomUserList = [];
  for (const [id, user] of users.entries()) {
    if (user.room === room) {
      roomUserList.push({
        id,
        clientId: user.clientId,
        username: user.username
      });
    }
  }
  return roomUserList;
}

function getAllOnlineUsers() {
  const byClientId = new Map();
  for (const [id, user] of users.entries()) {
    byClientId.set(user.clientId, {
      id,
      clientId: user.clientId,
      username: user.username,
      room: user.room
    });
  }
  return Array.from(byClientId.values()).sort((a, b) =>
    a.username.localeCompare(b.username)
  );
}

function getRoomList() {
  const counts = new Map();
  for (const roomName of knownRooms) {
    counts.set(roomName, 0);
  }
  for (const user of users.values()) {
    counts.set(user.room, (counts.get(user.room) || 0) + 1);
  }

  const presetSet = new Set(PRESET_ROOMS);
  const presetList = PRESET_ROOMS.map((name) => ({
    name,
    userCount: counts.get(name) || 0,
    isPreset: true
  }));

  const customList = Array.from(counts.entries())
    .filter(([name]) => !presetSet.has(name))
    .filter(([name, count]) => count > 0 || (roomMessages.get(name)?.length || 0) > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, userCount]) => ({
      name,
      userCount,
      isPreset: false
    }));

  return [...presetList, ...customList];
}

function broadcastGlobalState() {
  io.emit("roomList", getRoomList());
  io.emit("onlineDirectory", getAllOnlineUsers());
}

function emitToClientId(targetClientId, event, payload) {
  for (const [socketId, user] of users.entries()) {
    if (user.clientId === targetClientId) {
      io.to(socketId).emit(event, payload);
    }
  }
}

function emitToDmParticipants(dmKey, event, payload) {
  const [partA, partB] = dmKey.split("::");
  emitToClientId(partA, event, payload);
  if (partB && partB !== partA) {
    emitToClientId(partB, event, payload);
  }
}

function appendRoomMessage(room, messagePayload) {
  if (!roomMessages.has(room)) {
    roomMessages.set(room, []);
  }
  const history = roomMessages.get(room);
  history.push(messagePayload);
  if (history.length > MAX_ROOM_HISTORY) {
    history.shift();
  }
  scheduleSave();
}

function appendDmMessage(dmKey, messagePayload) {
  if (!dmMessages.has(dmKey)) {
    dmMessages.set(dmKey, []);
  }
  const history = dmMessages.get(dmKey);
  history.push(messagePayload);
  if (history.length > MAX_DM_HISTORY) {
    history.shift();
  }
  scheduleSave();
}

function buildReplySnapshot(history, replyToInput) {
  if (!replyToInput || !replyToInput.id) return null;
  const targetMsg = history.find((m) => m.id === replyToInput.id);
  if (targetMsg) {
    return {
      id: targetMsg.id,
      username: targetMsg.username,
      message: targetMsg.deleted ? "This message was deleted" : targetMsg.message.slice(0, 120)
    };
  }
  if (replyToInput.username && replyToInput.message) {
    return {
      id: String(replyToInput.id),
      username: String(replyToInput.username).slice(0, 25),
      message: String(replyToInput.message).slice(0, 120)
    };
  }
  return null;
}

function leaveCurrentRoom(socket, reason = "left") {
  const existing = users.get(socket.id);
  if (!existing) return null;

  const { username, room, clientId } = existing;
  socket.leave(room);
  users.delete(socket.id);

  socket.to(room).emit("userTyping", {
    clientId,
    username,
    isTyping: false
  });

  const leaveText = reason === "switched"
    ? `${username} moved to another room`
    : `${username} left the chat`;

  const leaveMessage = {
    id: createId("sys"),
    username: "System",
    message: leaveText,
    room,
    time: formatTime(),
    system: true
  };

  io.to(room).emit("receiveMessage", leaveMessage);
  io.to(room).emit("roomUsers", {
    room,
    users: getUsersInRoom(room)
  });

  return existing;
}

function joinTargetRoom(socket, username, room, clientId) {
  const trimmedUsername = (username || "Anonymous").trim().slice(0, 25) || "Anonymous";
  const targetRoom = (room || "General").trim().slice(0, 24) || "General";
  const resolvedClientId = (clientId || socket.id).toString().slice(0, 64);

  const isNewRoom = !knownRooms.has(targetRoom);
  knownRooms.add(targetRoom);
  if (isNewRoom) scheduleSave();

  socket.join(targetRoom);
  users.set(socket.id, {
    username: trimmedUsername,
    room: targetRoom,
    clientId: resolvedClientId
  });

  console.log(`[Join] ${trimmedUsername} joined #${targetRoom} (${socket.id})`);

  const history = roomMessages.get(targetRoom) || [];
  socket.emit("messageHistory", history);

  socket.emit("joinedRoom", {
    room: targetRoom,
    username: trimmedUsername,
    clientId: resolvedClientId
  });

  const joinMessage = {
    id: createId("sys"),
    username: "System",
    message: `${trimmedUsername} joined the chat`,
    room: targetRoom,
    time: formatTime(),
    system: true
  };

  io.to(targetRoom).emit("receiveMessage", joinMessage);
  io.to(targetRoom).emit("roomUsers", {
    room: targetRoom,
    users: getUsersInRoom(targetRoom)
  });
  broadcastGlobalState();
}

function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === "IPv4" && !iface.internal) {
        addresses.push(iface.address);
      }
    }
  }
  return addresses;
}

io.on("connection", (socket) => {
  console.log(`[+] Socket connected: ${socket.id}`);
  socket.emit("roomList", getRoomList());
  socket.emit("onlineDirectory", getAllOnlineUsers());

  // User joins a room initially (or re-joins cleanly)
  socket.on("join", ({ username, room = "General", clientId } = {}) => {
    const existing = users.get(socket.id);
    if (existing) {
      if (existing.room === (room || "General").trim()) {
        return;
      }
      leaveCurrentRoom(socket, "switched");
    }
    joinTargetRoom(socket, username, room, clientId);
  });

  // Switch rooms in-app without disconnecting
  socket.on("switchRoom", ({ room } = {}) => {
    const existing = users.get(socket.id);
    if (!existing) return;

    const targetRoom = (room || "General").trim().slice(0, 24);
    if (!targetRoom || targetRoom === existing.room) return;

    leaveCurrentRoom(socket, "switched");
    joinTargetRoom(socket, existing.username, targetRoom, existing.clientId);
  });

  // User sends a room message
  socket.on("sendMessage", (data = {}) => {
    const user = users.get(socket.id);
    if (!user) return;

    const text = typeof data.message === "string" ? data.message.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
    if (!text) return;

    const { room, username, clientId } = user;
    const history = roomMessages.get(room) || [];
    const replyTo = buildReplySnapshot(history, data.replyTo);

    const messagePayload = {
      id: createId("msg"),
      senderId: clientId,
      username,
      message: text,
      room,
      time: formatTime(),
      system: false,
      edited: false,
      deleted: false,
      replyTo,
      reactions: {}
    };

    appendRoomMessage(room, messagePayload);
    console.log(`[Msg] [${room}] ${username}: ${text}`);
    io.to(room).emit("receiveMessage", messagePayload);
  });

  // Open a 1-on-1 DM conversation and receive persisted DM history
  socket.on("openDm", ({ targetClientId } = {}) => {
    const user = users.get(socket.id);
    if (!user || !targetClientId || targetClientId === user.clientId) return;

    const dmKey = getDmKey(user.clientId, targetClientId);
    const history = dmMessages.get(dmKey) || [];
    socket.emit("dmHistory", {
      dmKey,
      targetClientId,
      messages: history
    });
  });

  // Send a 1-on-1 private Direct Message
  socket.on("sendDm", (data = {}) => {
    const user = users.get(socket.id);
    if (!user || !data.targetClientId || data.targetClientId === user.clientId) return;

    const text = typeof data.message === "string" ? data.message.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
    if (!text) return;

    const targetClientId = String(data.targetClientId);
    const dmKey = getDmKey(user.clientId, targetClientId);
    const history = dmMessages.get(dmKey) || [];
    const replyTo = buildReplySnapshot(history, data.replyTo);

    const dmPayload = {
      id: createId("dm"),
      dmKey,
      senderId: user.clientId,
      recipientId: targetClientId,
      username: user.username,
      recipientUsername: (data.targetUsername || "").toString().slice(0, 25),
      message: text,
      time: formatTime(),
      system: false,
      edited: false,
      deleted: false,
      replyTo,
      reactions: {}
    };

    appendDmMessage(dmKey, dmPayload);
    emitToDmParticipants(dmKey, "receiveDm", { dmKey, message: dmPayload });
  });

  // Edit an existing room or DM message authored by this client
  socket.on("editMessage", ({ messageId, newMessage, dmKey } = {}) => {
    const user = users.get(socket.id);
    if (!user || !messageId) return;

    const text = typeof newMessage === "string" ? newMessage.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
    if (!text) return;

    const isDm = typeof dmKey === "string" && isDmParticipant(dmKey, user.clientId);
    const history = isDm ? dmMessages.get(dmKey) : roomMessages.get(user.room);
    if (!history) return;

    const target = history.find((m) => m.id === messageId);
    if (!target || target.system || target.deleted || target.senderId !== user.clientId) {
      return;
    }

    target.message = text;
    target.edited = true;
    target.editedAt = formatTime();
    scheduleSave();

    if (isDm) {
      emitToDmParticipants(dmKey, "dmMessageUpdated", { dmKey, message: target });
    } else {
      io.to(user.room).emit("messageUpdated", target);
    }
  });

  // Delete an existing room or DM message authored by this client
  socket.on("deleteMessage", ({ messageId, dmKey } = {}) => {
    const user = users.get(socket.id);
    if (!user || !messageId) return;

    const isDm = typeof dmKey === "string" && isDmParticipant(dmKey, user.clientId);
    const history = isDm ? dmMessages.get(dmKey) : roomMessages.get(user.room);
    if (!history) return;

    const target = history.find((m) => m.id === messageId);
    if (!target || target.system || target.deleted || target.senderId !== user.clientId) {
      return;
    }

    target.deleted = true;
    target.message = "";
    target.reactions = {};
    scheduleSave();

    if (isDm) {
      emitToDmParticipants(dmKey, "dmMessageUpdated", { dmKey, message: target });
    } else {
      io.to(user.room).emit("messageUpdated", target);
    }
  });

  // Toggle an emoji reaction on a room or DM message
  socket.on("toggleReaction", ({ messageId, emoji, dmKey } = {}) => {
    const user = users.get(socket.id);
    if (!user || !messageId || typeof emoji !== "string") return;

    const cleanEmoji = emoji.trim().slice(0, 12);
    if (!cleanEmoji) return;

    const isDm = typeof dmKey === "string" && isDmParticipant(dmKey, user.clientId);
    const history = isDm ? dmMessages.get(dmKey) : roomMessages.get(user.room);
    if (!history) return;

    const target = history.find((m) => m.id === messageId);
    if (!target || target.system || target.deleted) return;

    if (!target.reactions) {
      target.reactions = {};
    }

    const existingReactors = target.reactions[cleanEmoji] || [];
    const idx = existingReactors.findIndex((r) => r.clientId === user.clientId);

    if (idx >= 0) {
      existingReactors.splice(idx, 1);
      if (existingReactors.length === 0) {
        delete target.reactions[cleanEmoji];
      } else {
        target.reactions[cleanEmoji] = existingReactors;
      }
    } else {
      target.reactions[cleanEmoji] = [
        ...existingReactors,
        { clientId: user.clientId, username: user.username }
      ];
    }

    scheduleSave();

    if (isDm) {
      emitToDmParticipants(dmKey, "dmMessageUpdated", { dmKey, message: target });
    } else {
      io.to(user.room).emit("messageUpdated", target);
    }
  });

  // Typing indicator for rooms
  socket.on("typing", (isTyping) => {
    const user = users.get(socket.id);
    if (user) {
      socket.to(user.room).emit("userTyping", {
        clientId: user.clientId,
        username: user.username,
        isTyping: !!isTyping
      });
    }
  });

  // Typing indicator for DMs
  socket.on("dmTyping", ({ targetClientId, isTyping } = {}) => {
    const user = users.get(socket.id);
    if (!user || !targetClientId) return;
    emitToClientId(targetClientId, "userDmTyping", {
      clientId: user.clientId,
      username: user.username,
      isTyping: !!isTyping
    });
  });

  // User disconnects
  socket.on("disconnect", () => {
    const left = leaveCurrentRoom(socket, "left");
    if (left) {
      console.log(`[-] ${left.username} left #${left.room} (${socket.id})`);
      broadcastGlobalState();
    } else {
      console.log(`[-] Socket disconnected: ${socket.id}`);
    }
  });
});

function gracefulShutdown() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeStoreSync();
  process.exit(0);
}

process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n=================================================`);
  console.log(`🚀 Chat Server running on port ${PORT}`);
  console.log(`Local:            http://localhost:${PORT}`);
  const localIps = getLocalIpAddresses();
  localIps.forEach((ip) => {
    console.log(`Network (LAN):    http://${ip}:${PORT}`);
  });
  console.log(`=================================================\n`);
});
