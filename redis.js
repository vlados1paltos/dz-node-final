const { createClient } = require("redis");

// Основное подключение к Redis.
// Redis используется для хранения истории сообщений.
const redisClient = createClient();

redisClient.on("error", (error) => {
  console.error("Ошибка Redis:", error.message);
});

async function connectRedis() {
  // Повторно не подключаем уже открытый клиент.
  if (!redisClient.isOpen) {
    await redisClient.connect();
    console.log("Подключено к Redis");
  }
}

module.exports = {
  redisClient,
  connectRedis,
};
