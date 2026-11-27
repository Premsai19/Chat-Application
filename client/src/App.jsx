import React, { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';

// Generate consistent avatar color based on username
function getAvatarColor(name) {
  if (!name) return '#6366f1';
  const colors = [
    'linear-gradient(135deg, #ef4444, #f97316)',
    'linear-gradient(135deg, #f59e0b, #eab308)',
    'linear-gradient(135deg, #10b981, #14b8a6)',
    'linear-gradient(135deg, #06b6d4, #3b82f6)',
    'linear-gradient(135deg, #6366f1, #8b5cf6)',
    'linear-gradient(135deg, #ec4899, #f43f5e)',
    'linear-gradient(135deg, #8b5cf6, #d946ef)',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % colors.length;
  return colors[index];
}

const PRESET_ROOMS = ['General', 'Tech', 'Gaming', 'Random'];
const QUICK_EMOJIS = ['😀', '🔥', '👍', '❤️', '🎉', '🚀', '😂', '👋'];

export default function App() {
  // Join form state
  const [username, setUsername] = useState('');
  const [room, setRoom] = useState('General');
  const [customRoom, setCustomRoom] = useState('');
  const [serverUrl, setServerUrl] = useState(() => {
    const host = window.location.hostname || 'localhost';
    return `http://${host}:5000`;
  });
  const [showServerSettings, setShowServerSettings] = useState(false);
  const [joined, setJoined] = useState(false);

  // Chat state
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [typingUsers, setTypingUsers] = useState(new Set());
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const messagesEndRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const inputRef = useRef(null);

  // Scroll chat to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, typingUsers]);

  // Handle Join Room
  const handleJoin = (e) => {
    e?.preventDefault();
    const finalUser = username.trim();
    const finalRoom = (customRoom.trim() || room || 'General').trim();

    if (!finalUser) {
      alert('Please enter your name');
      return;
    }

    // Connect socket
    const newSocket = io(serverUrl, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      timeout: 10000
    });

    newSocket.on('connect', () => {
      setIsConnected(true);
      newSocket.emit('join', { username: finalUser, room: finalRoom });
    });

    newSocket.on('disconnect', () => {
      setIsConnected(false);
    });

    newSocket.on('connect_error', (err) => {
      console.error('Socket connection error:', err);
      setIsConnected(false);
    });

    newSocket.on('messageHistory', (history) => {
      setMessages(history);
    });

    newSocket.on('receiveMessage', (msg) => {
      setMessages((prev) => [...prev, msg]);
    });

    newSocket.on('roomUsers', (data) => {
      setOnlineUsers(data.users || []);
    });

    newSocket.on('userTyping', ({ username: typingUser, isTyping }) => {
      setTypingUsers((prev) => {
        const next = new Set(prev);
        if (isTyping) {
          next.add(typingUser);
        } else {
          next.delete(typingUser);
        }
        return next;
      });
    });

    setSocket(newSocket);
    setRoom(finalRoom);
    setJoined(true);
  };

  // Handle Leave Room
  const handleLeave = () => {
    if (socket) {
      socket.disconnect();
    }
    setSocket(null);
    setJoined(false);
    setMessages([]);
    setOnlineUsers([]);
    setTypingUsers(new Set());
    setIsConnected(false);
  };

  // Handle sending message
  const handleSendMessage = (e) => {
    e?.preventDefault();
    if (!message.trim() || !socket) return;

    socket.emit('sendMessage', { message: message.trim(), room });
    setMessage('');

    // Clear typing notification
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    socket.emit('typing', false);
    inputRef.current?.focus();
  };

  // Handle input change and typing indicator
  const handleInputChange = (e) => {
    setMessage(e.target.value);

    if (!socket) return;

    socket.emit('typing', true);

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('typing', false);
    }, 1500);
  };

  const handleAddEmoji = (emoji) => {
    setMessage((prev) => prev + emoji);
    inputRef.current?.focus();
  };

  // Render Join View
  if (!joined) {
    return (
      <div className="join-container">
        <div className="join-card">
          <div className="join-header">
            <div className="join-icon-badge">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
              </svg>
            </div>
            <h1>Modern Chat</h1>
            <p>Connect and chat in real-time with your team</p>
          </div>

          <form onSubmit={handleJoin}>
            <div className="form-group">
              <label>Your Username</label>
              <input
                className="input-field"
                type="text"
                placeholder="e.g. Alex, Maya, John..."
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={25}
                required
                autoFocus
              />
            </div>

            <div className="form-group">
              <label>Select Room</label>
              <div className="room-chips">
                {PRESET_ROOMS.map((r) => (
                  <button
                    type="button"
                    key={r}
                    className={`room-chip ${room === r && !customRoom ? 'active' : ''}`}
                    onClick={() => {
                      setRoom(r);
                      setCustomRoom('');
                    }}
                  >
                    #{r}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <label>Or Custom Room</label>
              <input
                className="input-field"
                type="text"
                placeholder="Enter custom room name..."
                value={customRoom}
                onChange={(e) => {
                  setCustomRoom(e.target.value);
                  if (e.target.value) setRoom(e.target.value);
                }}
                maxLength={20}
              />
            </div>

            <button
              type="button"
              className="settings-toggle"
              onClick={() => setShowServerSettings(!showServerSettings)}
            >
              <span>⚙️ {showServerSettings ? 'Hide' : 'Server Connection Settings'}</span>
            </button>

            {showServerSettings && (
              <div className="form-group" style={{ animation: 'fadeIn 0.2s ease-out' }}>
                <label>Backend Server URL</label>
                <input
                  className="input-field"
                  type="text"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://localhost:5000"
                />
                <small style={{ color: 'var(--text-muted)', fontSize: '0.75rem', marginTop: '4px', display: 'block' }}>
                  Autodetects local LAN address for multi-device testing.
                </small>
              </div>
            )}

            <button type="submit" className="btn-primary">
              <span>Join #{customRoom || room}</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="5" y1="12" x2="19" y2="12"></line>
                <polyline points="12 5 19 12 12 19"></polyline>
              </svg>
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Render Main Chat View
  return (
    <div className="chat-layout">
      {/* Sidebar */}
      <aside className={`chat-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <div className="brand">
            <div className="brand-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
              </svg>
            </div>
            <span>ChatApp 3.0</span>
          </div>
        </div>

        <div className="sidebar-section">
          <div className="sidebar-title">Active Room</div>
          <div className="room-badge">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="4" y1="9" x2="20" y2="9"></line>
              <line x1="4" y1="15" x2="20" y2="15"></line>
              <line x1="10" y1="3" x2="8" y2="21"></line>
              <line x1="16" y1="3" x2="14" y2="21"></line>
            </svg>
            <span>{room}</span>
          </div>

          <div className="sidebar-title">
            <span>Online Members</span>
            <span style={{ color: 'var(--success)' }}>{onlineUsers.length}</span>
          </div>

          <div className="user-list">
            {onlineUsers.map((u) => {
              const isMe = u.username === username;
              return (
                <div key={u.id} className="user-item">
                  <div
                    className="user-avatar"
                    style={{ background: getAvatarColor(u.username) }}
                  >
                    {u.username.substring(0, 2).toUpperCase()}
                    <span className="online-dot" />
                  </div>
                  <span className="user-name">{u.username}</span>
                  {isMe && <span className="you-tag">YOU</span>}
                </div>
              );
            })}
          </div>
        </div>

        <div className="sidebar-footer">
          <button className="btn-secondary" onClick={handleLeave}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
              <polyline points="16 17 21 12 16 7"></polyline>
              <line x1="21" y1="12" x2="9" y2="12"></line>
            </svg>
            <span>Leave Room</span>
          </button>
        </div>
      </aside>

      {/* Main Chat Area */}
      <main className="chat-main">
        {/* Header */}
        <header className="chat-header">
          <div className="chat-header-info">
            <button
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title="Toggle Members"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="12" x2="21" y2="12"></line>
                <line x1="3" y1="6" x2="21" y2="6"></line>
                <line x1="3" y1="18" x2="21" y2="18"></line>
              </svg>
            </button>
            <div className="chat-header-title">
              <span className="room-name">#{room}</span>
              <span className="room-users-count">({onlineUsers.length} online)</span>
            </div>
          </div>

          <div className="status-indicator">
            <span className={`status-dot ${isConnected ? '' : 'disconnected'}`} />
            <span>{isConnected ? 'Connected' : 'Reconnecting...'}</span>
          </div>
        </header>

        {/* Message Feed */}
        <div className="message-feed">
          <div className="welcome-banner">
            <h3>Welcome to #{room}!</h3>
            <p>This is the start of the #{room} channel. Say hello to everyone!</p>
          </div>

          {messages.map((msg) => {
            if (msg.system) {
              return (
                <div key={msg.id} className="message-row system">
                  <div className="system-pill">
                    {msg.message} • {msg.time}
                  </div>
                </div>
              );
            }

            const isMe = msg.username === username;
            return (
              <div key={msg.id} className={`message-row ${isMe ? 'me' : 'other'}`}>
                {!isMe && (
                  <div
                    className="user-avatar"
                    style={{ background: getAvatarColor(msg.username) }}
                    title={msg.username}
                  >
                    {msg.username.substring(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="message-bubble">
                  <div className="bubble-meta">
                    {!isMe && <span className="message-author">{msg.username}</span>}
                    <span className="message-time">{msg.time}</span>
                  </div>
                  <div className="bubble-content">{msg.message}</div>
                </div>
              </div>
            );
          })}
          <div ref={messagesEndRef} />
        </div>

        {/* Typing indicator */}
        <div className="typing-indicator-bar">
          {typingUsers.size > 0 && (
            <>
              <div className="typing-dots">
                <span className="typing-dot" />
                <span className="typing-dot" />
                <span className="typing-dot" />
              </div>
              <span>
                {Array.from(typingUsers).join(', ')}{' '}
                {typingUsers.size === 1 ? 'is' : 'are'} typing...
              </span>
            </>
          )}
        </div>

        {/* Quick Emoji Toolbar */}
        <div className="emoji-toolbar">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="emoji-btn"
              onClick={() => handleAddEmoji(emoji)}
              title="Add emoji"
            >
              {emoji}
            </button>
          ))}
        </div>

        {/* Input Bar */}
        <div className="chat-input-wrapper">
          <form className="input-form" onSubmit={handleSendMessage}>
            <input
              ref={inputRef}
              className="chat-input"
              type="text"
              placeholder={`Message #${room}...`}
              value={message}
              onChange={handleInputChange}
              disabled={!isConnected}
              autoFocus
            />
            <button
              type="submit"
              className="send-btn"
              disabled={!message.trim() || !isConnected}
            >
              <span>Send</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="22" y1="2" x2="11" y2="13"></line>
                <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
              </svg>
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
