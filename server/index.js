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

// Basic health check endpoint
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    activeUsers: users.size
  });
});

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: CLIENT_URL,
    methods: ["GET", "POST"]
  }
});

// State storage
// socketId -> { username, room }
const users = new Map();
// room -> Array of recent messages (buffer up to 50)
const roomMessages = new Map();

// Helper to get all users in a given room
function getUsersInRoom(room) {
  const roomUserList = [];
  for (const [id, user] of users.entries()) {
    if (user.room === room) {
      roomUserList.push({ id, username: user.username });
    }
  }
  return roomUserList;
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

  // User joins a room
  socket.on("join", ({ username, room = "General" }) => {
    const trimmedUsername = (username || "Anonymous").trim();
    const targetRoom = (room || "General").trim();

    socket.join(targetRoom);
    users.set(socket.id, { username: trimmedUsername, room: targetRoom });

    console.log(`[Join] ${trimmedUsername} joined #${targetRoom} (${socket.id})`);

    // Send recent room history to the newly joined user
    const history = roomMessages.get(targetRoom) || [];
    socket.emit("messageHistory", history);

    // Notify room of new user
    const joinMessage = {
      id: "sys-" + Date.now() + "-" + Math.random().toString(36).substr(2, 5),
      username: "System",
      message: `${trimmedUsername} joined the chat`,
      room: targetRoom,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      system: true
    };

    io.to(targetRoom).emit("receiveMessage", joinMessage);

    // Broadcast updated room user list
    io.to(targetRoom).emit("roomUsers", {
      room: targetRoom,
      users: getUsersInRoom(targetRoom)
    });
  });

  // User sends a chat message
  socket.on("sendMessage", (data) => {
    const user = users.get(socket.id);
    const room = user ? user.room : (data.room || "General");
    const username = user ? user.username : (data.username || "Anonymous");

    if (!data.message || !data.message.trim()) return;

    const messagePayload = {
      id: "msg-" + Date.now() + "-" + Math.random().toString(36).substr(2, 5),
      username,
      message: data.message.trim(),
      room,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      system: false
    };

    // Store in recent room history
    if (!roomMessages.has(room)) {
      roomMessages.set(room, []);
    }
    const history = roomMessages.get(room);
    history.push(messagePayload);
    if (history.length > 100) {
      history.shift();
    }

    console.log(`[Msg] [${room}] ${username}: ${data.message.trim()}`);
    io.to(room).emit("receiveMessage", messagePayload);
  });

  // Typing indicator
  socket.on("typing", (isTyping) => {
    const user = users.get(socket.id);
    if (user) {
      socket.to(user.room).emit("userTyping", {
        username: user.username,
        isTyping: !!isTyping
      });
    }
  });

  // User disconnects
  socket.on("disconnect", () => {
    const user = users.get(socket.id);
    if (user) {
      const { username, room } = user;
      users.delete(socket.id);
      console.log(`[-] ${username} left #${room} (${socket.id})`);

      const leaveMessage = {
        id: "sys-" + Date.now() + "-" + Math.random().toString(36).substr(2, 5),
        username: "System",
        message: `${username} left the chat`,
        room,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        system: true
      };

      io.to(room).emit("receiveMessage", leaveMessage);
      io.to(room).emit("roomUsers", {
        room,
        users: getUsersInRoom(room)
      });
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
  localIps.forEach(ip => {
    console.log(`Network (LAN):    http://${ip}:${PORT}`);
  });
  console.log(`=================================================\n`);
});
