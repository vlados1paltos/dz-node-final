const socket = io();

const loginScreen = document.getElementById("loginScreen");
const chatScreen = document.getElementById("chatScreen");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const currentUserElement = document.getElementById("currentUser");

const messagesElement = document.getElementById("messages");
const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const messageError = document.getElementById("messageError");

const chatModeElement = document.getElementById("chatMode");
const chatTitleElement = document.getElementById("chatTitle");
const generalRoomButton = document.getElementById("generalRoomButton");

const roomForm = document.getElementById("roomForm");
const roomNameInput = document.getElementById("roomName");
const roomList = document.getElementById("roomList");
const userList = document.getElementById("userList");

let currentUsername = "";
let currentMode = "room";
let currentRoom = "general";
let privateRecipient = "";
const joinedRooms = new Set(["general"]);

function formatTime(isoString) {
  return new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(isoString));
}

function clearMessages() {
  messagesElement.replaceChildren();
}

function addSystemMessage(data) {
  const element = document.createElement("div");
  element.className = "system-message";
  element.textContent = `${data.text} · ${formatTime(data.createdAt)}`;
  messagesElement.append(element);
  messagesElement.scrollTop = messagesElement.scrollHeight;
}

function addMessage(message) {
  const wrapper = document.createElement("article");
  const isOwn = message.from === currentUsername;

  wrapper.className = `message ${isOwn ? "own" : ""}`;

  const meta = document.createElement("div");
  meta.className = "message-meta";

  const author = document.createElement("strong");
  author.textContent = isOwn ? "Вы" : message.from;

  const time = document.createElement("time");
  time.dateTime = message.createdAt;
  time.textContent = formatTime(message.createdAt);

  const body = document.createElement("p");
  body.textContent = message.text;

  meta.append(author, time);
  wrapper.append(meta, body);

  messagesElement.append(wrapper);
  messagesElement.scrollTop = messagesElement.scrollHeight;
}

function showHistory(history) {
  clearMessages();

  if (!history.length) {
    addSystemMessage({
      text: "Здесь пока нет сообщений.",
      createdAt: new Date().toISOString(),
    });
    return;
  }

  history.forEach(addMessage);
}

function setActiveNavigation(activeElement) {
  document
    .querySelectorAll(".nav-item, .room-button, .user-button")
    .forEach((element) => element.classList.remove("active"));

  activeElement?.classList.add("active");
}

function openGeneralRoom() {
  currentMode = "room";
  currentRoom = "general";
  privateRecipient = "";

  chatModeElement.textContent = "Коллективный чат";
  chatTitleElement.textContent = "# Общий чат";
  messageInput.placeholder = "Сообщение для всех участников…";

  setActiveNavigation(generalRoomButton);

  socket.emit("room:join", "general", (response) => {
    if (response?.ok) {
      showHistory(response.history);
    }
  });
}

function openRoom(room, button) {
  currentMode = "room";
  currentRoom = room;
  privateRecipient = "";

  chatModeElement.textContent = "Групповой чат";
  chatTitleElement.textContent = `# ${room}`;
  messageInput.placeholder = `Сообщение в группу «${room}»…`;

  setActiveNavigation(button);

  socket.emit("room:join", room, (response) => {
    if (!response?.ok) {
      messageError.textContent = response?.error ?? "Не удалось открыть группу.";
      return;
    }

    showHistory(response.history);
  });
}

function openPrivateChat(username, button) {
  currentMode = "private";
  privateRecipient = username;

  chatModeElement.textContent = "Личные сообщения";
  chatTitleElement.textContent = `@ ${username}`;
  messageInput.placeholder = `Личное сообщение для ${username}…`;

  clearMessages();
  setActiveNavigation(button);

  addSystemMessage({
    text: `Личный чат с пользователем ${username}.`,
    createdAt: new Date().toISOString(),
  });
}

function renderRooms() {
  roomList.replaceChildren();

  [...joinedRooms]
    .filter((room) => room !== "general")
    .sort((a, b) => a.localeCompare(b, "ru"))
    .forEach((room) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "room-button";
      button.textContent = `# ${room}`;
      button.addEventListener("click", () => openRoom(room, button));
      roomList.append(button);
    });
}

function renderUsers(users) {
  userList.replaceChildren();

  users
    .filter((username) => username !== currentUsername)
    .forEach((username) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "user-button";

      const dot = document.createElement("span");
      dot.className = "online-dot";

      const name = document.createElement("span");
      name.textContent = username;

      button.append(dot, name);
      button.addEventListener("click", () => openPrivateChat(username, button));

      userList.append(button);
    });

  if (!userList.children.length) {
    const empty = document.createElement("span");
    empty.className = "empty-note";
    empty.textContent = "Пока только вы";
    userList.append(empty);
  }
}

// Вход в чат.
loginForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const username = document.getElementById("username").value.trim();
  loginError.textContent = "";

  socket.emit("user:register", username, (response) => {
    if (!response?.ok) {
      loginError.textContent = response?.error ?? "Не удалось войти.";
      return;
    }

    currentUsername = response.username;
    currentUserElement.textContent = `@${currentUsername}`;

    loginScreen.classList.add("hidden");
    chatScreen.classList.remove("hidden");

    currentMode = "room";
    currentRoom = "general";

    showHistory(response.history);
    socket.emit("room:join", "general");
    messageInput.focus();
  });
});

// Отправка сообщения.
// Для комнаты и личного чата используются разные события.
messageForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const text = messageInput.value.trim();
  messageError.textContent = "";

  if (!text) {
    return;
  }

  if (currentMode === "private") {
    socket.emit(
      "private:message",
      {
        to: privateRecipient,
        text,
      },
      (response) => {
        if (!response?.ok) {
          messageError.textContent =
            response?.error ?? "Не удалось отправить сообщение.";
          return;
        }

        messageInput.value = "";
      },
    );

    return;
  }

  socket.emit(
    "room:message",
    {
      room: currentRoom,
      text,
    },
    (response) => {
      if (!response?.ok) {
        messageError.textContent =
          response?.error ?? "Не удалось отправить сообщение.";
        return;
      }

      messageInput.value = "";
    },
  );
});

// Создание или подключение к групповой комнате.
roomForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const room = roomNameInput.value.trim();
  messageError.textContent = "";

  socket.emit("room:join", room, (response) => {
    if (!response?.ok) {
      messageError.textContent =
        response?.error ?? "Не удалось открыть группу.";
      return;
    }

    joinedRooms.add(response.room);
    renderRooms();

    const button = [...roomList.querySelectorAll(".room-button")].find(
      (element) => element.textContent === `# ${response.room}`,
    );

    currentMode = "room";
    currentRoom = response.room;
    privateRecipient = "";

    chatModeElement.textContent = "Групповой чат";
    chatTitleElement.textContent = `# ${response.room}`;
    messageInput.placeholder = `Сообщение в группу «${response.room}»…`;

    setActiveNavigation(button);
    showHistory(response.history);

    roomNameInput.value = "";
  });
});

generalRoomButton.addEventListener("click", openGeneralRoom);

// Сообщения комнаты показываем только если открыта именно эта комната.
socket.on("room:message", (message) => {
  if (currentMode === "room" && message.room === currentRoom) {
    addMessage(message);
  }
});

// Личное сообщение отображаем только в чате с нужным пользователем.
// Это не позволяет сообщению появиться у неверного адресата.
socket.on("private:message", (message) => {
  const otherUser =
    message.from === currentUsername ? message.to : message.from;

  if (currentMode === "private" && privateRecipient === otherUser) {
    addMessage(message);
  }
});

socket.on("system:message", (data) => {
  if (currentMode === "room") {
    addSystemMessage(data);
  }
});

socket.on("users:update", renderUsers);
