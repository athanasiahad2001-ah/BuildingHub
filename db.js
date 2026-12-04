const { Pool } = require('pg');
require('dotenv').config();

function env(key) {
    const value = process.env[key];
    if (!value) return value;
    return value.replace(/^["']|["']$/g, '');
}

const databaseUrl = env('DATABASE_URL');
const useSsl = Boolean(databaseUrl) || process.env.NODE_ENV === 'production' || env('DB_SSL') === 'true';

const pool = new Pool(databaseUrl
    ? {
        connectionString: databaseUrl,
        ssl: useSsl ? { rejectUnauthorized: false } : undefined
    }
    : {
        user: env('DB_USER'),
        host: env('DB_HOST'),
        database: env('DB_NAME'),
        password: env('DB_PASSWORD'),
        port: env('DB_PORT'),
        ssl: useSsl ? { rejectUnauthorized: false } : undefined
    }
);

pool.on('connect', () => {
    console.log('PostgreSQL database pool connected successfully.');
});

module.exports = pool;