const { Pool } = require('pg');
require('dotenv').config();

function env(key) {
    const value = process.env[key];
    if (!value) return value;
    return value.replace(/^["']|["']$/g, '');
}

// node-pg does not need channel_binding; it can break connections on some setups
function normalizeDatabaseUrl(url) {
    if (!url) return url;
    return url
        .replace(/([?&])channel_binding=require&?/, '$1')
        .replace(/[?&]$/, '');
}

const databaseUrl = normalizeDatabaseUrl(env('DATABASE_URL'));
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

function describeDatabaseTarget(url) {
    try {
        const parsed = new URL(url);
        const password = decodeURIComponent(parsed.password);
        return {
            host: parsed.hostname,
            user: decodeURIComponent(parsed.username),
            database: parsed.pathname,
            passwordLength: password.length,
            passwordFingerprint: require('crypto').createHash('sha256').update(password).digest('hex').slice(0, 8)
        };
    } catch (err) {
        return { parseError: err.message };
    }
}

if (databaseUrl) {
    console.log('DATABASE_URL target:', JSON.stringify(describeDatabaseTarget(databaseUrl)));
} else {
    console.log('DATABASE_URL is not set; using DB_* variables (host=' + env('DB_HOST') + ', user=' + env('DB_USER') + ')');
}

pool.on('connect', () => {
    console.log('PostgreSQL database pool connected successfully.');
});

module.exports = pool;