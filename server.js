const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { redisClient, connectRedis } = require("./redis");

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer);

const PORT = 3000;
const HISTORY_LIMIT = 50;

// Отдаём браузерную часть приложения.
app.use(express.static("public"));

// Приводим имя комнаты к безопасному ключу.
function normalizeRoomName(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9_-]/g, "")
    .slice(0, 30);
}

// Сохраняем последние сообщения комнаты в Redis.
async function saveRoomMessage(room, message) {
  const key = `chat:room:${room}:messages`;

  await redisClient.rPush(key, JSON.stringify(message));
  await redisClient.lTrim(key, -HISTORY_LIMIT, -1);
}

// Получаем историю комнаты.
async function getRoomHistory(room) {
  const key = `chat:room:${room}:messages`;
  const rawMessages = await redisClient.lRange(key, 0, -1);

  return rawMessages
    .map((item) => {
      try {
        return JSON.parse(item);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// Возвращаем список подключённых пользователей.
function getOnlineUsers() {
  const users = [];

  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.username) {
      users.push(socket.data.username);
    }
  }

  return [...new Set(users)].sort((a, b) => a.localeCompare(b, "ru"));
}

// Рассылаем актуальный список пользователей всем клиентам.
function broadcastUsers() {
  io.emit("users:update", getOnlineUsers());
}

// Общая функция создания сообщения.
function createMessage({ type, from, text, room = null, to = null }) {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    type,
    from,
    text,
    room,
    to,
    createdAt: new Date().toISOString(),
  };
}

io.on("connection", (socket) => {
  console.log(`Клиент подключён: ${socket.id}`);

  // Регистрация имени пользователя.
  socket.on("user:register", async (rawUsername, callback) => {
    const username = String(rawUsername ?? "").trim().slice(0, 24);

    if (username.length < 2) {
      callback?.({ ok: false, error: "Имя должно содержать минимум 2 символа." });
      return;
    }

    const usernameTaken = getOnlineUsers().some(
      (name) => name.toLowerCase() === username.toLowerCase(),
    );

    if (usernameTaken) {
      callback?.({ ok: false, error: "Это имя уже используется." });
      return;
    }

    socket.data.username = username;

    // Персональная комната позволяет отправлять сообщение
    // только конкретному пользователю.
    socket.join(`user:${username}`);

    // Каждый пользователь автоматически входит в общий чат.
    socket.join("general");

    const generalHistory = await getRoomHistory("general");

    callback?.({
      ok: true,
      username,
      room: "general",
      history: generalHistory,
    });

    socket.to("general").emit("system:message", {
      text: `${username} подключился к общему чату.`,
      createdAt: new Date().toISOString(),
    });

    broadcastUsers();
  });

  // Коллективная рассылка сообщения в выбранную комнату.
  socket.on("room:message", async (payload, callback) => {
    const username = socket.data.username;

    if (!username) {
      callback?.({ ok: false, error: "Сначала войдите в чат." });
      return;
    }

    const room = normalizeRoomName(payload?.room);
    const text = String(payload?.text ?? "").trim().slice(0, 1000);

    if (!room || !text) {
      callback?.({ ok: false, error: "Не указана комната или текст." });
      return;
    }

    const message = createMessage({
      type: "room",
      from: username,
      text,
      room,
    });

    await saveRoomMessage(room, message);

    // Сообщение получают все пользователи комнаты.
    io.to(room).emit("room:message", message);

    callback?.({ ok: true });
  });

  // Создание/подключение к групповому чату.
  socket.on("room:join", async (rawRoom, callback) => {
    const username = socket.data.username;

    if (!username) {
      callback?.({ ok: false, error: "Сначала войдите в чат." });
      return;
    }

    const room = normalizeRoomName(rawRoom);

    if (room.length < 2) {
      callback?.({ ok: false, error: "Название группы слишком короткое." });
      return;
    }

    socket.join(room);

    const history = await getRoomHistory(room);

    callback?.({
      ok: true,
      room,
      history,
    });

    socket.to(room).emit("system:message", {
      text: `${username} присоединился к группе «${room}».`,
      createdAt: new Date().toISOString(),
    });
  });

  // Личное сообщение конкретному адресату.
  socket.on("private:message", (payload, callback) => {
    const username = socket.data.username;
    const recipient = String(payload?.to ?? "").trim();
    const text = String(payload?.text ?? "").trim().slice(0, 1000);

    if (!username) {
      callback?.({ ok: false, error: "Сначала войдите в чат." });
      return;
    }

    if (!recipient || !text) {
      callback?.({ ok: false, error: "Укажите получателя и сообщение." });
      return;
    }

    const recipientExists = getOnlineUsers().includes(recipient);

    if (!recipientExists) {
      callback?.({ ok: false, error: "Пользователь сейчас не в сети." });
      return;
    }

    const message = createMessage({
      type: "private",
      from: username,
      to: recipient,
      text,
    });

    // Получает только комната выбранного пользователя.
    io.to(`user:${recipient}`).emit("private:message", message);

    // Отправителю тоже показываем его сообщение.
    socket.emit("private:message", message);

    callback?.({ ok: true });
  });

  socket.on("disconnect", () => {
    if (socket.data.username) {
      console.log(`Пользователь отключён: ${socket.data.username}`);
    }

    broadcastUsers();
  });
});

async function start() {
  try {
    // Redis запускается раньше HTTP-сервера,
    // чтобы история сообщений была доступна сразу.
    await connectRedis();

    httpServer.listen(PORT, () => {
      console.log(`Чат запущен: http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Не удалось запустить приложение:", error.message);
    process.exit(1);
  }
}

start();
