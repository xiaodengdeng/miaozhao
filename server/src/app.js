import path from 'node:path';
import express from 'express';
import { rateLimit } from './middlewares/rateLimit.js';
import { notFound, errorHandler } from './middlewares/error.js';
import contentRouter from './routes/content.js';
import favoritesRouter from './routes/favorites.js';
import feedbackRouter from './routes/feedback.js';
import eventsRouter from './routes/events.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.get('/health', (req, res) => {
    res.json({ code: 0, msg: 'ok', data: { status: 'ok' } });
  });

  // 音频/媒体静态资源：只读暴露 server/public；挂在限流之前，播放器的分段拉流不应计数
  app.use(
    '/media',
    express.static(path.join(process.cwd(), 'public'), {
      fallthrough: false,
      maxAge: '7d',
    }),
  );

  app.use(rateLimit);
  app.use('/v1', contentRouter);
  app.use('/v1/favorites', favoritesRouter);
  app.use('/v1/feedback', feedbackRouter);
  app.use('/v1/events', eventsRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
