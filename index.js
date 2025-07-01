const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();
app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*", // allow all origins for testing
    methods: ["GET", "POST"]
  }
});

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  socket.on("join", (username) => {
    socket.username = username;
    console.log(`${username} joined.`);
  });

  socket.on("sendMessage", (data) => {
    console.log("Message received:", data);
    io.emit("receiveMessage", data); // send to all
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.username || socket.id);
  });
});

server.listen(5000, () => {
  console.log("Server running on http://192.168.1.104:5000");
});
