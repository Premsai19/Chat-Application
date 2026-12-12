# 💬 Chat Application

A modern, fast, full-stack real-time chat application built with **React**, **Vite**, **Express**, and **Socket.IO**. Supports multi-room channels, live active user rosters, typing indicators, recent message history, and seamless local area network (LAN) multi-device testing.

---

## ✨ Features

- ⚡ **Real-Time Communication**: Instant messaging powered by WebSockets via Socket.IO.
- 🏷️ **Multi-Room & In-App Channel Switching**: Switch between preset rooms (`#General`, `#Tech`, `#Gaming`, `#Random`) or create/join custom rooms directly from the sidebar with live room user counts.
- 💬 **Replies, Reactions, Edit & Delete**: Reply to specific messages with clickable jump-to-original quotes, toggle emoji reactions (`👍`, `❤️`, `😂`, `😮`, `🎉`, `🔥`), edit your own messages inline, and delete messages in real time.
- ✉️ **Direct Messages (1-on-1)**: Start private conversations with any online user from the sidebar with live unread badge counters, typing indicators, replies, reactions, edit, and delete.
- 💾 **Persistent Chat History**: Custom rooms, channel messages, and DM threads are persisted to disk (`server/data/chat-store.json`) and restored across server restarts.
- 🌓 **Dark/Light Theme & Alerts**: Instant dark/light theme toggle, clickable URL links, optional sound chimes, and browser notifications.
- 👥 **Live Online User List**: See real-time active participants inside each chat room with custom gradient avatars.
- ⌨️ **Live Typing Indicators**: Visual feedback when members are actively typing messages (automatically cleared on room switch or disconnect).
- 📜 **Message History Buffer**: Newly joined users receive up to 100 recent messages sent in that channel.
- 🔔 **System Announcements**: Alerts when members join, switch rooms, or leave a channel.
- 😀 **Quick Emoji Toolbar**: Instant emoji insertion (`😀`, `🔥`, `👍`, `❤️`, `🎉`, `🚀`, `😂`, `👋`).
- 📱 **Mobile Responsive & Modern UI**: Sleek dark-mode aesthetic with glassmorphism, responsive sidebar drawer, and smooth auto-scrolling.
- 🌐 **Zero-Config LAN Support**: Automatically detects your computer's local IP (`window.location.hostname`) so you and your friends can test from phones, laptops, and tablets on the same Wi-Fi network without manually editing code!
- 🪟 **Portable Windows Launchers**: Double-click `.bat` scripts with relative pathing that run anywhere.

---

## 🏗️ Project Architecture

```
Chat-Application/
├── client/                     # Frontend (React 18 + Vite)
│   ├── public/                 # Static assets & favicons
│   ├── src/
│   │   ├── App.jsx             # Main chat application component
│   │   ├── main.jsx            # React root mount
│   │   └── index.css           # Modern dark-theme stylesheet
│   ├── index.html              # HTML entrypoint
│   ├── vite.config.js          # Vite config (configured for LAN access on 0.0.0.0)
│   ├── .env.example            # Client environment variables
│   └── package.json            # Frontend dependencies & scripts
│
├── server/                     # Backend (Node.js + Express + Socket.IO)
│   ├── index.js                # Socket.IO & Express server with room logic
│   ├── .env.example            # Server environment variables
│   └── package.json            # Backend dependencies & scripts
│
├── start-all.bat               # Windows 1-click launcher for both client & server
├── start-server.bat            # Windows launcher for backend server only
├── start-client.bat            # Windows launcher for frontend client only
├── package.json                # Monorepo root orchestrator
└── README.md                   # Documentation
```

---

## 🚀 Quick Start

### 1. Prerequisites
- **Node.js**: v18.0.0 or higher
- **npm**: v8.0.0 or higher

### 2. Installation
Install dependencies for both frontend and backend:

```bash
# From the root folder:
npm run install:all
```

*Or install individually:*
```bash
cd server && npm install
cd ../client && npm install
```

### 3. Running the Application

#### Option A: One Command (Recommended)
From the root folder, run:
```bash
npm run dev
```
This runs both the backend server and frontend client concurrently with colored console output!

#### Option B: Windows 1-Click Launchers
Simply double-click **`start-all.bat`** in the repository root folder. It will open two console windows:
- Backend: `http://localhost:5000`
- Frontend: `http://localhost:3000`

---

## 📱 Testing on Mobile & Multiple Devices (Wi-Fi / LAN)

Because the client and server listen on `0.0.0.0`, any device on your Wi-Fi network can join:

1. Look at the server startup logs in your terminal. It will print your local LAN IP (e.g. `http://192.168.1.50:5000`).
2. Open your phone or another laptop connected to the same Wi-Fi.
3. Open a browser and navigate to:
   ```
   http://YOUR_COMPUTER_IP:3000
   ```
   *(e.g., `http://192.168.1.50:3000`)*
4. Enter your username, pick a room, and start chatting across devices in real time!

---

## 🛠️ Configuration & Environment

### Server (`server/.env`)
| Variable | Default | Description |
|---|---|---|
| `PORT` | `5000` | Port for Express & Socket.IO server |
| `CLIENT_URL` | `*` | Allowed CORS origin for Socket.IO |

### Client (`client/.env`)
| Variable | Default | Description |
|---|---|---|
| `VITE_SERVER_URL` | `http://<current-host>:5000` | Backend API URL (auto-detects hostname) |

---

## 📜 Available Scripts

From the repository root:
- `npm run dev`: Concurrently start both backend server and frontend client in dev mode.
- `npm run server`: Start the backend server (`node index.js`).
- `npm run server:dev`: Start the backend server with auto-reload (`node --watch index.js`).
- `npm run client`: Start Vite development server for the frontend.
- `npm run build`: Build the frontend client for production (`client/dist`).

---

## 📄 License
This project is open source and available under the [MIT License](LICENSE).
