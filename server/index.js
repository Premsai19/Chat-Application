const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const os = require("os");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || "*";

app.use(cors({
  origin: CLIENT_URL,
  methods: ["GET", "POST"]
}));
app.use(express.json());

const PRESET_ROOMS = ["General", "Tech", "Gaming", "Random"];
const MAX_ROOM_HISTORY = 100;
const MAX_MESSAGE_LENGTH = 2000;

// State storage
// socketId -> { username, room, clientId }
const users = new Map();
// room -> Array of recent messages (buffer up to MAX_ROOM_HISTORY)
const roomMessages = new Map();
// Track all active/created rooms
const knownRooms = new Set(PRESET_ROOMS);

function createId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatTime() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// Basic health check endpoint
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    activeUsers: users.size,
    rooms: getRoomList()
  });
});

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: CLIENT_URL,
    methods: ["GET", "POST"]
  }
});

// Helper to get all users in a given room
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

// Helper to list rooms with live user counts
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

function broadcastRoomList() {
  io.emit("roomList", getRoomList());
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
}

function leaveCurrentRoom(socket, reason = "left") {
  const existing = users.get(socket.id);
  if (!existing) return null;

  const { username, room, clientId } = existing;
  socket.leave(room);
  users.delete(socket.id);

  // Ensure any lingering typing indicator from this user is cleared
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

  knownRooms.add(targetRoom);
  socket.join(targetRoom);
  users.set(socket.id, {
    username: trimmedUsername,
    room: targetRoom,
    clientId: resolvedClientId
  });

  console.log(`[Join] ${trimmedUsername} joined #${targetRoom} (${socket.id})`);

  // Send recent room history to the joining user
  const history = roomMessages.get(targetRoom) || [];
  socket.emit("messageHistory", history);

  // Confirm active room to the joining user
  socket.emit("joinedRoom", {
    room: targetRoom,
    username: trimmedUsername,
    clientId: resolvedClientId
  });

  // Notify room of new user
  const joinMessage = {
    id: createId("sys"),
    username: "System",
    message: `${trimmedUsername} joined the chat`,
    room: targetRoom,
    time: formatTime(),
    system: true
  };

  io.to(targetRoom).emit("receiveMessage", joinMessage);

  // Broadcast updated room user list and global room counts
  io.to(targetRoom).emit("roomUsers", {
    room: targetRoom,
    users: getUsersInRoom(targetRoom)
  });
  broadcastRoomList();
}

// Helper to get local network IP addresses for friendly startup log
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

  // User sends a chat message (optionally replying to another message)
  socket.on("sendMessage", (data = {}) => {
    const user = users.get(socket.id);
    if (!user) return;

    const text = typeof data.message === "string" ? data.message.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
    if (!text) return;

    const { room, username, clientId } = user;
    const history = roomMessages.get(room) || [];

    let replyTo = null;
    if (data.replyTo && data.replyTo.id) {
      const targetMsg = history.find((m) => m.id === data.replyTo.id);
      if (targetMsg) {
        replyTo = {
          id: targetMsg.id,
          username: targetMsg.username,
          message: targetMsg.deleted ? "This message was deleted" : targetMsg.message.slice(0, 120)
        };
      } else if (data.replyTo.username && data.replyTo.message) {
        replyTo = {
          id: String(data.replyTo.id),
          username: String(data.replyTo.username).slice(0, 25),
          message: String(data.replyTo.message).slice(0, 120)
        };
      }
    }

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

  // Edit an existing message authored by this client
  socket.on("editMessage", ({ messageId, newMessage } = {}) => {
    const user = users.get(socket.id);
    if (!user || !messageId) return;

    const text = typeof newMessage === "string" ? newMessage.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
    if (!text) return;

    const history = roomMessages.get(user.room);
    if (!history) return;

    const target = history.find((m) => m.id === messageId);
    if (!target || target.system || target.deleted || target.senderId !== user.clientId) {
      return;
    }

    target.message = text;
    target.edited = true;
    target.editedAt = formatTime();

    io.to(user.room).emit("messageUpdated", target);
  });

  // Delete an existing message authored by this client
  socket.on("deleteMessage", ({ messageId } = {}) => {
    const user = users.get(socket.id);
    if (!user || !messageId) return;

    const history = roomMessages.get(user.room);
    if (!history) return;

    const target = history.find((m) => m.id === messageId);
    if (!target || target.system || target.deleted || target.senderId !== user.clientId) {
      return;
    }

    target.deleted = true;
    target.message = "";
    target.reactions = {};

    io.to(user.room).emit("messageUpdated", target);
  });

  // Toggle an emoji reaction on a message in the current room
  socket.on("toggleReaction", ({ messageId, emoji } = {}) => {
    const user = users.get(socket.id);
    if (!user || !messageId || typeof emoji !== "string") return;

    const cleanEmoji = emoji.trim().slice(0, 12);
    if (!cleanEmoji) return;

    const history = roomMessages.get(user.room);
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

    io.to(user.room).emit("messageUpdated", target);
  });

  // Typing indicator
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

  // User disconnects
  socket.on("disconnect", () => {
    const left = leaveCurrentRoom(socket, "left");
    if (left) {
      console.log(`[-] ${left.username} left #${left.room} (${socket.id})`);
      broadcastRoomList();
    } else {
      console.log(`[-] Socket disconnected: ${socket.id}`);
    }
  });
});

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
