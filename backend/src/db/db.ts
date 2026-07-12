import sqlite3 from 'sqlite3';
import { config } from '../config';

// Enable verbose logging in development if needed
const sqlite = sqlite3.verbose();

export class DatabaseConnection {
  private db!: sqlite3.Database;
  private static instance: DatabaseConnection;

  private constructor() {}

  public static getInstance(): DatabaseConnection {
    if (!DatabaseConnection.instance) {
      DatabaseConnection.instance = new DatabaseConnection();
    }
    return DatabaseConnection.instance;
  }

  public connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.db = new sqlite.Database(config.DATABASE_PATH, (err) => {
        if (err) {
          console.error('Failed to connect to SQLite:', err.message);
          return reject(err);
        }
        
        // Configure SQLite for high concurrency and safety
        this.db.serialize(() => {
          // Enable foreign keys
          this.db.run('PRAGMA foreign_keys = ON;', (err) => {
            if (err) console.error('Error enabling foreign keys:', err);
          });
          // Enable Write-Ahead Logging (WAL) mode for concurrent read/write
          this.db.run('PRAGMA journal_mode = WAL;', (err) => {
            if (err) console.error('Error enabling WAL:', err);
          });
          // Set busy timeout to 10 seconds to wait for lock releases
          this.db.run('PRAGMA busy_timeout = 10000;', (err) => {
            if (err) console.error('Error setting busy timeout:', err);
            resolve();
          });
        });
      });
    });
  }

  public run(sql: string, params: any[] = []): Promise<{ lastID: number; changes: number }> {
    return new Promise((resolve, reject) => {
      this.db.run(sql, params, function (err) {
        if (err) {
          reject(err);
        } else {
          resolve({ lastID: this.lastID, changes: this.changes });
        }
      });
    });
  }

  public get<T = any>(sql: string, params: any[] = []): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      this.db.get(sql, params, (err, row) => {
        if (err) {
          reject(err);
        } else {
          resolve(row as T | undefined);
        }
      });
    });
  }

  public all<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
      this.db.all(sql, params, (err, rows) => {
        if (err) {
          reject(err);
        } else {
          resolve(rows as T[]);
        }
      });
    });
  }

  public exec(sql: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.db.exec(sql, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  public close(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.db) {
        this.db.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      } else {
        resolve();
      }
    });
  }

  // Execute a block in a BEGIN IMMEDIATE transaction.
  // SQLite locks the DB for writing immediately, preventing concurrent writers.
  public async transaction<T>(callback: (db: DatabaseConnection) => Promise<T>): Promise<T> {
    await this.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      const result = await callback(this);
      await this.exec('COMMIT;');
      return result;
    } catch (error) {
      await this.exec('ROLLBACK;');
      throw error;
    }
  }
}

export const db = DatabaseConnection.getInstance();
