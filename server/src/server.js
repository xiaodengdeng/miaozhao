import { createApp } from './app.js';
import { config } from './config.js';
import { DATA_DRIVER } from './data/driver.js';
import { closeMongo, connectMongo } from './db/client.js';

async function main() {
  if (DATA_DRIVER === 'mongo') {
    try {
      await connectMongo();
    } catch (err) {
      // err.message 里的连接信息已打码，不含账号密码
      console.error(`[mongo] 启动失败：${err.message}`);
      process.exit(1);
    }
  }

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`liangcang-server listening on http://127.0.0.1:${config.port} (${config.env}, data=${DATA_DRIVER})`);
  });

  function shutdown(signal) {
    console.log(`[shutdown] ${signal}`);
    server.close(async () => {
      await closeMongo();
      process.exit(0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
