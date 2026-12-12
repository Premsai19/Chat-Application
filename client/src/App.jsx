import React, { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';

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
  return colors[Math.abs(hash) % colors.length];
}

function getOrCreateTabClientId() {
  const storageKey = 'chat_tab_client_id';
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    return `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function makeDmKey(idA, idB) {
  return [String(idA), String(idB)].sort().join('::');
}

function playNotificationSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
    osc.onended = () => ctx.close().catch(() => {});
  } catch {
    // Audio playback may be blocked prior to user interaction
  }
}

function renderMessageText(text) {
  if (!text) return null;
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRegex);
  return parts.map((part, idx) => {
    if (/^https?:\/\/[^\s]+$/.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="message-link"
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const PRESET_ROOMS = ['General', 'Tech', 'Gaming', 'Random'];
const QUICK_EMOJIS = ['😀', '🔥', '👍', '❤️', '🎉', '🚀', '😂', '👋'];
const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '🎉', '🔥'];

export default function App() {
  const clientIdRef = useRef(getOrCreateTabClientId());
  const clientId = clientIdRef.current;

  // Theme & Notification preferences
  const [theme, setTheme] = useState(() => {
    try {
      return window.localStorage.getItem('chat_theme') || 'dark';
    } catch {
      return 'dark';
    }
  });
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    try {
      return window.localStorage.getItem('chat_notifications') !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('chat_theme', theme);
    } catch {
      // ignore storage failure
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem('chat_notifications', String(notificationsEnabled));
    } catch {
      // ignore storage failure
    }
  }, [notificationsEnabled]);

  // Join form state
  const [username, setUsername] = useState('');
  const [room, setRoom] = useState('General');
  const [customRoom, setCustomRoom] = useState('');
  const [serverUrl, setServerUrl] = useState(() => {
    const envUrl = import.meta.env.VITE_SERVER_URL;
    if (envUrl) return envUrl;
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
  const [onlineDirectory, setOnlineDirectory] = useState([]);
  const [roomList, setRoomList] = useState(
    PRESET_ROOMS.map((name) => ({ name, userCount: 0, isPreset: true }))
  );
  const [newRoomInput, setNewRoomInput] = useState('');
  const [typingUsers, setTypingUsers] = useState({});
  const [dmTypingUsers, setDmTypingUsers] = useState({});
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Active conversation: room vs 1-on-1 DM
  const [activeView, setActiveView] = useState({ type: 'room', room: 'General' });
  const [dmThreads, setDmThreads] = useState({});
  const [unreadDms, setUnreadDms] = useState({});
  const [knownPeers, setKnownPeers] = useState({});

  // Interactive message action states
  const [replyingTo, setReplyingTo] = useState(null);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editingText, setEditingText] = useState('');
  const [openReactionForId, setOpenReactionForId] = useState(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState(null);

  const messagesEndRef = useRef(null);
  const messageRefs = useRef({});
  const typingTimeoutRef = useRef(null);
  const highlightTimeoutRef = useRef(null);
  const inputRef = useRef(null);
  const prevLastMessageIdRef = useRef(null);

  // Refs for socket event callbacks so they always read fresh state
  const activeViewRef = useRef(activeView);
  const notificationsEnabledRef = useRef(notificationsEnabled);
  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);
  useEffect(() => {
    notificationsEnabledRef.current = notificationsEnabled;
  }, [notificationsEnabled]);

  const activeDmKey =
    activeView.type === 'dm' ? makeDmKey(clientId, activeView.targetClientId) : null;
  const displayedMessages =
    activeView.type === 'dm' ? dmThreads[activeDmKey] || [] : messages;

  const lastMsgId =
    displayedMessages.length > 0
      ? displayedMessages[displayedMessages.length - 1].id
      : null;

  const activeTypingNames =
    activeView.type === 'dm'
      ? dmTypingUsers[activeView.targetClientId]
        ? [activeView.targetUsername]
        : []
      : Object.values(typingUsers);

  useEffect(() => {
    if (lastMsgId && lastMsgId !== prevLastMessageIdRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    prevLastMessageIdRef.current = lastMsgId;
  }, [lastMsgId, activeView]);

  useEffect(() => {
    if (activeTypingNames.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeTypingNames.length]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
      if (socket) socket.disconnect();
    };
  }, [socket]);

  useEffect(() => {
    if (!openReactionForId) return;
    const handleDocClick = () => setOpenReactionForId(null);
    document.addEventListener('click', handleDocClick);
    return () => document.removeEventListener('click', handleDocClick);
  }, [openReactionForId]);

  const triggerAlert = (title, body) => {
    if (!notificationsEnabledRef.current) return;
    playNotificationSound();
    if (
      document.hidden &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(title, { body });
      } catch {
        // ignore notification failure
      }
    }
  };

  const handleToggleNotifications = async () => {
    const next = !notificationsEnabled;
    setNotificationsEnabled(next);
    if (
      next &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default'
    ) {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore permission failure
      }
    }
  };

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const resetInteractionState = () => {
    setReplyingTo(null);
    setEditingMessageId(null);
    setEditingText('');
    setOpenReactionForId(null);
    setHighlightedMsgId(null);
    prevLastMessageIdRef.current = null;
  };

  // Handle Join Room
  const handleJoin = (e) => {
    e?.preventDefault();
    const finalUser = username.trim();
    const finalRoom = (customRoom.trim() || room || 'General').trim();

    if (!finalUser) {
      alert('Please enter your name');
      return;
    }

    if (socket) {
      socket.disconnect();
    }

    const newSocket = io(serverUrl, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      timeout: 10000
    });

    newSocket.on('connect', () => {
      setIsConnected(true);
      newSocket.emit('join', {
        username: finalUser,
        room: finalRoom,
        clientId
      });
    });

    newSocket.on('disconnect', () => {
      setIsConnected(false);
    });

    newSocket.on('connect_error', (err) => {
      console.error('Socket connection error:', err);
      setIsConnected(false);
    });

    newSocket.on('joinedRoom', ({ room: activeRoom }) => {
      if (activeRoom) {
        setRoom(activeRoom);
      }
    });

    newSocket.on('roomList', (rooms) => {
      if (Array.isArray(rooms)) {
        setRoomList(rooms);
      }
    });

    newSocket.on('onlineDirectory', (list) => {
      if (!Array.isArray(list)) return;
      const others = list.filter((u) => u.clientId !== clientId);
      setOnlineDirectory(others);
      setKnownPeers((prev) => {
        const next = { ...prev };
        others.forEach((u) => {
          next[u.clientId] = u.username;
        });
        return next;
      });
    });

    newSocket.on('messageHistory', (history) => {
      setMessages(Array.isArray(history) ? history : []);
    });

    newSocket.on('receiveMessage', (msg) => {
      setMessages((prev) => [...prev, msg]);
      const view = activeViewRef.current;
      const fromOther = !msg.system && msg.senderId !== clientId;
      if (fromOther && (document.hidden || view.type !== 'room')) {
        triggerAlert(`#${msg.room} — ${msg.username}`, msg.message);
      }
    });

    newSocket.on('messageUpdated', (updatedMsg) => {
      if (!updatedMsg?.id) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === updatedMsg.id ? updatedMsg : m))
      );
    });

    newSocket.on('dmHistory', ({ dmKey, messages: history }) => {
      if (!dmKey) return;
      setDmThreads((prev) => ({
        ...prev,
        [dmKey]: Array.isArray(history) ? history : []
      }));
    });

    newSocket.on('receiveDm', ({ dmKey, message: dmMsg }) => {
      if (!dmKey || !dmMsg) return;
      setDmThreads((prev) => ({
        ...prev,
        [dmKey]: [...(prev[dmKey] || []), dmMsg]
      }));

      if (dmMsg.senderId !== clientId) {
        setKnownPeers((prev) => ({
          ...prev,
          [dmMsg.senderId]: dmMsg.username
        }));
        const view = activeViewRef.current;
        const viewingThisDm =
          view.type === 'dm' && view.targetClientId === dmMsg.senderId;

        if (!viewingThisDm) {
          setUnreadDms((prev) => ({
            ...prev,
            [dmMsg.senderId]: (prev[dmMsg.senderId] || 0) + 1
          }));
        }
        if (!viewingThisDm || document.hidden) {
          triggerAlert(`Direct Message from ${dmMsg.username}`, dmMsg.message);
        }
      }
    });

    newSocket.on('dmMessageUpdated', ({ dmKey, message: updatedMsg }) => {
      if (!dmKey || !updatedMsg?.id) return;
      setDmThreads((prev) => ({
        ...prev,
        [dmKey]: (prev[dmKey] || []).map((m) =>
          m.id === updatedMsg.id ? updatedMsg : m
        )
      }));
    });

    newSocket.on('roomUsers', (data) => {
      setOnlineUsers(data.users || []);
    });

    newSocket.on('userTyping', ({ clientId: typingClientId, username: typingUser, isTyping }) => {
      const key = typingClientId || typingUser;
      setTypingUsers((prev) => {
        const next = { ...prev };
        if (isTyping) {
          next[key] = typingUser;
        } else {
          delete next[key];
        }
        return next;
      });
    });

    newSocket.on('userDmTyping', ({ clientId: typingClientId, isTyping }) => {
      if (!typingClientId) return;
      setDmTypingUsers((prev) => {
        const next = { ...prev };
        if (isTyping) {
          next[typingClientId] = true;
        } else {
          delete next[typingClientId];
        }
        return next;
      });
    });

    resetInteractionState();
    setTypingUsers({});
    setDmTypingUsers({});
    setDmThreads({});
    setUnreadDms({});
    setSocket(newSocket);
    setRoom(finalRoom);
    setActiveView({ type: 'room', room: finalRoom });
    setJoined(true);
  };

  // Switch back to a room channel
  const handleSwitchRoom = (targetRoom) => {
    const cleanRoom = (targetRoom || '').trim();
    if (!cleanRoom || !socket || !isConnected) return;

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    if (activeView.type === 'dm') {
      socket.emit('dmTyping', {
        targetClientId: activeView.targetClientId,
        isTyping: false
      });
    } else {
      socket.emit('typing', false);
    }

    resetInteractionState();
    setActiveView({ type: 'room', room: cleanRoom });
    setSidebarOpen(false);

    if (cleanRoom !== room) {
      setTypingUsers({});
      setMessages([]);
      setOnlineUsers([]);
      setRoom(cleanRoom);
      socket.emit('switchRoom', { room: cleanRoom });
    }
    inputRef.current?.focus();
  };

  // Open 1-on-1 Direct Message chat
  const handleOpenDm = (targetClientId, targetUsername) => {
    if (!targetClientId || targetClientId === clientId || !socket || !isConnected) return;

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    if (activeView.type === 'room') {
      socket.emit('typing', false);
    } else {
      socket.emit('dmTyping', {
        targetClientId: activeView.targetClientId,
        isTyping: false
      });
    }

    resetInteractionState();
    setKnownPeers((prev) => ({ ...prev, [targetClientId]: targetUsername }));
    setUnreadDms((prev) => {
      const next = { ...prev };
      delete next[targetClientId];
      return next;
    });
    setActiveView({
      type: 'dm',
      targetClientId,
      targetUsername
    });
    setSidebarOpen(false);
    socket.emit('openDm', { targetClientId });
    inputRef.current?.focus();
  };

  const handleCreateAndSwitchRoom = (e) => {
    e.preventDefault();
    const cleanRoom = newRoomInput.trim();
    if (!cleanRoom) return;
    setNewRoomInput('');
    handleSwitchRoom(cleanRoom);
  };

  const handleLeave = () => {
    if (socket) {
      socket.disconnect();
    }
    setSocket(null);
    setJoined(false);
    setMessages([]);
    setOnlineUsers([]);
    setOnlineDirectory([]);
    setTypingUsers({});
    setDmTypingUsers({});
    setDmThreads({});
    setUnreadDms({});
    resetInteractionState();
    setIsConnected(false);
  };

  const handleSendMessage = (e) => {
    e?.preventDefault();
    if (!message.trim() || !socket || !isConnected) return;

    const replyPayload = replyingTo
      ? {
          id: replyingTo.id,
          username: replyingTo.username,
          message: replyingTo.message
        }
      : null;

    if (activeView.type === 'dm') {
      socket.emit('sendDm', {
        targetClientId: activeView.targetClientId,
        targetUsername: activeView.targetUsername,
        message: message.trim(),
        replyTo: replyPayload
      });
      socket.emit('dmTyping', {
        targetClientId: activeView.targetClientId,
        isTyping: false
      });
    } else {
      socket.emit('sendMessage', {
        message: message.trim(),
        room,
        replyTo: replyPayload
      });
      socket.emit('typing', false);
    }

    setMessage('');
    setReplyingTo(null);
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    inputRef.current?.focus();
  };

  const handleInputChange = (e) => {
    setMessage(e.target.value);
    if (!socket || !isConnected) return;

    if (activeView.type === 'dm') {
      socket.emit('dmTyping', {
        targetClientId: activeView.targetClientId,
        isTyping: true
      });
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socket.emit('dmTyping', {
          targetClientId: activeView.targetClientId,
          isTyping: false
        });
      }, 1500);
    } else {
      socket.emit('typing', true);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socket.emit('typing', false);
      }, 1500);
    }
  };

  const handleAddEmoji = (emoji) => {
    setMessage((prev) => prev + emoji);
    inputRef.current?.focus();
  };

  const handleStartReply = (msg) => {
    setReplyingTo({
      id: msg.id,
      username: msg.username,
      message: msg.message
    });
    setOpenReactionForId(null);
    inputRef.current?.focus();
  };

  const handleStartEdit = (msg) => {
    setEditingMessageId(msg.id);
    setEditingText(msg.message);
    setOpenReactionForId(null);
  };

  const handleCancelEdit = () => {
    setEditingMessageId(null);
    setEditingText('');
  };

  const handleSaveEdit = (e, messageId) => {
    e?.preventDefault();
    const trimmed = editingText.trim();
    if (!trimmed || !socket || !isConnected) return;

    socket.emit('editMessage', {
      messageId,
      newMessage: trimmed,
      dmKey: activeDmKey
    });
    setEditingMessageId(null);
    setEditingText('');
  };

  const handleDeleteMessage = (messageId) => {
    if (!socket || !isConnected) return;
    socket.emit('deleteMessage', { messageId, dmKey: activeDmKey });
    if (editingMessageId === messageId) handleCancelEdit();
    if (replyingTo?.id === messageId) setReplyingTo(null);
  };

  const handleToggleReaction = (messageId, emoji) => {
    if (!socket || !isConnected) return;
    socket.emit('toggleReaction', { messageId, emoji, dmKey: activeDmKey });
    setOpenReactionForId(null);
  };

  const handleJumpToMessage = (targetId) => {
    const el = messageRefs.current[targetId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current);
    highlightTimeoutRef.current = setTimeout(() => {
      setHighlightedMsgId(null);
    }, 1600);
  };

  // Merge online directory with any offline peers that have unread/open DM history
  const dmContactsMap = new Map();
  onlineDirectory.forEach((u) => {
    dmContactsMap.set(u.clientId, {
      clientId: u.clientId,
      username: u.username,
      room: u.room,
      online: true
    });
  });
  Object.keys(unreadDms).forEach((peerId) => {
    if (!dmContactsMap.has(peerId)) {
      dmContactsMap.set(peerId, {
        clientId: peerId,
        username: knownPeers[peerId] || 'User',
        room: null,
        online: false
      });
    }
  });
  const dmContacts = Array.from(dmContactsMap.values());
  const totalUnreadDms = Object.values(unreadDms).reduce((acc, n) => acc + n, 0);

  // Render Join View
  if (!joined) {
    return (
      <div className="join-container">
        <button
          type="button"
          className="theme-fab"
          onClick={handleToggleTheme}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
        >
          {theme === 'dark' ? '☀️ Light' : '🌙 Dark'}
        </button>

        <div className="join-card">
          <div className="join-header">
            <div className="join-icon-badge">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
              </svg>
            </div>
            <h1>Chat Application</h1>
            <p>Connect and chat in real-time with channels &amp; direct messages</p>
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
                maxLength={24}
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
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`chat-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <div className="brand">
            <div className="brand-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
              </svg>
            </div>
            <span>Chat Application</span>
          </div>
        </div>

        <div className="sidebar-section">
          <div className="sidebar-title">
            <span>Channels</span>
            <span>{roomList.length}</span>
          </div>

          <div className="room-list">
            {roomList.map((r) => {
              const isActive = activeView.type === 'room' && r.name === room;
              return (
                <button
                  key={r.name}
                  type="button"
                  className={`room-nav-item ${isActive ? 'active' : ''}`}
                  onClick={() => handleSwitchRoom(r.name)}
                >
                  <span className="room-nav-name">
                    <span className="room-hash">#</span>
                    {r.name}
                  </span>
                  {r.userCount > 0 && (
                    <span className="room-count-pill">{r.userCount}</span>
                  )}
                </button>
              );
            })}
          </div>

          <form className="quick-room-form" onSubmit={handleCreateAndSwitchRoom}>
            <input
              type="text"
              className="quick-room-input"
              placeholder="New or custom room..."
              value={newRoomInput}
              onChange={(e) => setNewRoomInput(e.target.value)}
              maxLength={24}
            />
            <button
              type="submit"
              className="quick-room-btn"
              disabled={!newRoomInput.trim() || !isConnected}
              title="Join or create room"
            >
              +
            </button>
          </form>

          {/* Direct Messages Section */}
          <div className="sidebar-title" style={{ marginTop: '20px' }}>
            <span>Direct Messages</span>
            {totalUnreadDms > 0 ? (
              <span className="unread-badge">{totalUnreadDms}</span>
            ) : (
              <span>{dmContacts.length}</span>
            )}
          </div>

          <div className="dm-list">
            {dmContacts.length === 0 ? (
              <div className="dm-empty">No other users online yet</div>
            ) : (
              dmContacts.map((peer) => {
                const isActiveDm =
                  activeView.type === 'dm' &&
                  activeView.targetClientId === peer.clientId;
                const unread = unreadDms[peer.clientId] || 0;
                return (
                  <button
                    key={peer.clientId}
                    type="button"
                    className={`dm-nav-item ${isActiveDm ? 'active' : ''}`}
                    onClick={() => handleOpenDm(peer.clientId, peer.username)}
                  >
                    <div
                      className="user-avatar dm-avatar"
                      style={{ background: getAvatarColor(peer.username) }}
                    >
                      {peer.username.substring(0, 2).toUpperCase()}
                      {peer.online && <span className="online-dot" />}
                    </div>
                    <div className="dm-peer-info">
                      <span className="dm-peer-name">{peer.username}</span>
                      {peer.room && (
                        <span className="dm-peer-room">in #{peer.room}</span>
                      )}
                    </div>
                    {unread > 0 && <span className="unread-badge">{unread}</span>}
                  </button>
                );
              })
            )}
          </div>

          <div className="sidebar-title" style={{ marginTop: '20px' }}>
            <span>Online in #{room}</span>
            <span style={{ color: 'var(--success)' }}>{onlineUsers.length}</span>
          </div>

          <div className="user-list">
            {onlineUsers.map((u) => {
              const isMe = u.clientId ? u.clientId === clientId : u.username === username;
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
                  {isMe ? (
                    <span className="you-tag">YOU</span>
                  ) : (
                    <button
                      type="button"
                      className="dm-quick-btn"
                      title={`Message ${u.username}`}
                      onClick={() => handleOpenDm(u.clientId, u.username)}
                    >
                      DM
                    </button>
                  )}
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
            <span>Disconnect</span>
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
              title="Toggle Channels & Members"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="12" x2="21" y2="12"></line>
                <line x1="3" y1="6" x2="21" y2="6"></line>
                <line x1="3" y1="18" x2="21" y2="18"></line>
              </svg>
            </button>
            <div className="chat-header-title">
              {activeView.type === 'dm' ? (
                <>
                  <span className="room-name">@{activeView.targetUsername}</span>
                  <span className="room-users-count">Direct Message</span>
                </>
              ) : (
                <>
                  <span className="room-name">#{room}</span>
                  <span className="room-users-count">({onlineUsers.length} online)</span>
                </>
              )}
            </div>
          </div>

          <div className="header-controls">
            <button
              type="button"
              className={`header-icon-btn ${notificationsEnabled ? 'active' : ''}`}
              onClick={handleToggleNotifications}
              title={notificationsEnabled ? 'Notifications enabled' : 'Notifications muted'}
            >
              {notificationsEnabled ? '🔔' : '🔕'}
            </button>

            <button
              type="button"
              className="header-icon-btn"
              onClick={handleToggleTheme}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>

            <div className="status-indicator">
              <span className={`status-dot ${isConnected ? '' : 'disconnected'}`} />
              <span>{isConnected ? 'Connected' : 'Reconnecting...'}</span>
            </div>
          </div>
        </header>

        {/* Message Feed */}
        <div className="message-feed">
          <div className="welcome-banner">
            {activeView.type === 'dm' ? (
              <>
                <h3>Direct Message with @{activeView.targetUsername}</h3>
                <p>Private 1-on-1 conversation. Only you and {activeView.targetUsername} can see these messages.</p>
              </>
            ) : (
              <>
                <h3>Welcome to #{room}!</h3>
                <p>This is the start of the #{room} channel. React, reply, edit, DM teammates, or switch rooms anytime.</p>
              </>
            )}
          </div>

          {displayedMessages.map((msg) => {
            if (msg.system) {
              return (
                <div key={msg.id} className="message-row system">
                  <div className="system-pill">
                    {msg.message} • {msg.time}
                  </div>
                </div>
              );
            }

            const isMe = msg.senderId ? msg.senderId === clientId : msg.username === username;
            const isEditing = editingMessageId === msg.id;
            const reactionEntries = Object.entries(msg.reactions || {}).filter(
              ([, reactors]) => Array.isArray(reactors) && reactors.length > 0
            );

            const liveReplyTarget = msg.replyTo?.id
              ? displayedMessages.find((m) => m.id === msg.replyTo.id)
              : null;
            const replyText = liveReplyTarget?.deleted
              ? 'This message was deleted'
              : msg.replyTo?.message;

            return (
              <div
                key={msg.id}
                ref={(el) => {
                  if (el) messageRefs.current[msg.id] = el;
                  else delete messageRefs.current[msg.id];
                }}
                className={`message-row ${isMe ? 'me' : 'other'} ${
                  highlightedMsgId === msg.id ? 'highlighted' : ''
                }`}
              >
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
                    {msg.edited && !msg.deleted && (
                      <span className="edited-badge">(edited)</span>
                    )}
                  </div>

                  <div className="bubble-wrapper">
                    {!msg.deleted && !isEditing && (
                      <div
                        className={`message-actions ${
                          openReactionForId === msg.id ? 'visible' : ''
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="msg-action-btn"
                          title="React"
                          onClick={() =>
                            setOpenReactionForId((prev) => (prev === msg.id ? null : msg.id))
                          }
                        >
                          😊
                        </button>
                        <button
                          type="button"
                          className="msg-action-btn"
                          title="Reply"
                          onClick={() => handleStartReply(msg)}
                        >
                          ↩
                        </button>
                        {isMe && (
                          <>
                            <button
                              type="button"
                              className="msg-action-btn"
                              title="Edit"
                              onClick={() => handleStartEdit(msg)}
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="msg-action-btn danger"
                              title="Delete"
                              onClick={() => handleDeleteMessage(msg.id)}
                            >
                              🗑
                            </button>
                          </>
                        )}

                        {openReactionForId === msg.id && (
                          <div className="reaction-picker">
                            {REACTION_EMOJIS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                className="reaction-picker-btn"
                                onClick={() => handleToggleReaction(msg.id, emoji)}
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {msg.deleted ? (
                      <div className="bubble-content deleted">
                        This message was deleted
                      </div>
                    ) : isEditing ? (
                      <form
                        className="edit-message-form"
                        onSubmit={(e) => handleSaveEdit(e, msg.id)}
                      >
                        <input
                          type="text"
                          className="edit-message-input"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') handleCancelEdit();
                          }}
                          autoFocus
                        />
                        <div className="edit-message-actions">
                          <button type="submit" className="edit-save-btn" disabled={!editingText.trim()}>
                            Save
                          </button>
                          <button type="button" className="edit-cancel-btn" onClick={handleCancelEdit}>
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="bubble-content">
                        {msg.replyTo && (
                          <button
                            type="button"
                            className="reply-quote"
                            onClick={() => handleJumpToMessage(msg.replyTo.id)}
                            title="Jump to original message"
                          >
                            <span className="reply-quote-author">{msg.replyTo.username}</span>
                            <span className="reply-quote-text">{replyText}</span>
                          </button>
                        )}
                        <span>{renderMessageText(msg.message)}</span>
                      </div>
                    )}
                  </div>

                  {!msg.deleted && reactionEntries.length > 0 && (
                    <div className={`reaction-bar ${isMe ? 'me' : 'other'}`}>
                      {reactionEntries.map(([emoji, reactors]) => {
                        const reactedByMe = reactors.some((r) => r.clientId === clientId);
                        const title = reactors.map((r) => r.username).join(', ');
                        return (
                          <button
                            key={emoji}
                            type="button"
                            className={`reaction-pill ${reactedByMe ? 'active' : ''}`}
                            onClick={() => handleToggleReaction(msg.id, emoji)}
                            title={title}
                          >
                            <span>{emoji}</span>
                            <span className="reaction-count">{reactors.length}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={messagesEndRef} />
        </div>

        {/* Typing indicator */}
        <div className="typing-indicator-bar">
          {activeTypingNames.length > 0 && (
            <>
              <div className="typing-dots">
                <span className="typing-dot" />
                <span className="typing-dot" />
                <span className="typing-dot" />
              </div>
              <span>
                {activeTypingNames.join(', ')}{' '}
                {activeTypingNames.length === 1 ? 'is' : 'are'} typing...
              </span>
            </>
          )}
        </div>

        {/* Reply Preview Banner */}
        {replyingTo && (
          <div className="reply-preview-bar">
            <div className="reply-preview-info">
              <span className="reply-preview-label">
                Replying to <strong>{replyingTo.username}</strong>
              </span>
              <span className="reply-preview-text">{replyingTo.message}</span>
            </div>
            <button
              type="button"
              className="reply-cancel-btn"
              onClick={() => setReplyingTo(null)}
              title="Cancel reply"
            >
              ✕
            </button>
          </div>
        )}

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
              placeholder={
                replyingTo
                  ? `Reply to ${replyingTo.username}...`
                  : activeView.type === 'dm'
                  ? `Message @${activeView.targetUsername}...`
                  : `Message #${room}...`
              }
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
