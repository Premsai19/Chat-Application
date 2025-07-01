import React, { useEffect, useState } from "react";
import io from "socket.io-client";

const socket = io("http://192.168.1.104:5000"); // ✅ IMPORTANT: use your IP

function App() {
  const [username, setUsername] = useState("");
  const [message, setMessage] = useState("");
  const [chat, setChat] = useState([]);
  const [joined, setJoined] = useState(false);

  useEffect(() => {
    socket.on("receiveMessage", (data) => {
      setChat((prev) => [...prev, data]);
    });

    return () => socket.off("receiveMessage");
  }, []);

  const handleJoin = () => {
    socket.emit("join", username);
    setJoined(true);
  };

  const sendMessage = () => {
    if (message.trim() !== "") {
      const data = { username, message };
      socket.emit("sendMessage", data);
      setMessage("");
    }
  };

  return (
    <div style={{ padding: "20px" }}>
      {!joined ? (
        <div>
          <h2>Enter your name</h2>
          <input value={username} onChange={(e) => setUsername(e.target.value)} />
          <button onClick={handleJoin}>Join</button>
        </div>
      ) : (
        <div>
          <h2>Welcome, {username}!</h2>
          <div style={{ height: "300px", overflowY: "auto", border: "1px solid black", padding: "10px" }}>
            {chat.map((msg, index) => (
              <div key={index}><strong>{msg.username}:</strong> {msg.message}</div>
            ))}
          </div>
          <input
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Type message"
          />
          <button onClick={sendMessage}>Send</button>
        </div>
      )}
    </div>
  );
}

export default App;
