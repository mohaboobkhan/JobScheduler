import { Worker } from './worker';

const worker = new Worker();

async function main() {
  await worker.start();

  const shutdown = async (signal: string) => {
    console.log(`Received signal ${signal}. Starting graceful shutdown...`);
    await worker.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal error starting worker process:', err);
  process.exit(1);
});
