import 'dotenv/config';
import { createApp } from './backend/app.js';
import { logger } from './backend/core/logger.js';

export { ApplicationServer, createApp } from './backend/app.js';

export const serverInstance = createApp();
export const httpServer = serverInstance.start();
export default serverInstance.app;

if (process.env.NODE_ENV !== 'test') {
  process.on('uncaughtException', (err) => {
    logger.error('process.uncaughtException', { message: err?.message, stack: err?.stack });
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('process.unhandledRejection', {
      message: reason instanceof Error ? reason.message : String(reason)
    });
  });

  const handleShutdown = async (signal) => {
    logger.info('process.shutdown_signal', { signal });
    try {
      await serverInstance.stop();
    } finally {
      process.exit(0);
    }
  };

  process.once('SIGTERM', () => { void handleShutdown('SIGTERM'); });
  process.once('SIGINT', () => { void handleShutdown('SIGINT'); });
}
