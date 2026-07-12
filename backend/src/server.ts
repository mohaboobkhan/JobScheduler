import app from './app';
import { config } from './config';
import { db } from './db/db';
import { runMigrations } from './db/migrate';

async function startServer() {
  try {
    // 1. Connect to SQLite database
    await db.connect();
    console.log('Database connected successfully.');

    // 2. Run migrations
    await runMigrations();

    // 3. Start Express server
    app.listen(config.PORT, () => {
      console.log(`API Server is running on port ${config.PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
