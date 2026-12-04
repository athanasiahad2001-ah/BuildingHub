require('dotenv').config({ quiet: true });
const { Pool } = require('pg');

const raw = (process.env.DATABASE_URL || '').replace(/^["']|["']$/g, '');
if (!raw) {
    console.log('DATABASE_URL is not set');
    process.exit(1);
}

let url;
try {
    url = new URL(raw);
} catch (e) {
    console.log('URL_PARSE_ERROR ' + e.message + ' (password probably has unencoded special characters)');
    process.exit(1);
}

const password = decodeURIComponent(url.password);
console.log(JSON.stringify({
    host: url.hostname,
    user: url.username,
    database: url.pathname,
    pooled: url.hostname.includes('-pooler'),
    passwordLength: password.length,
    passwordFingerprint: require('crypto').createHash('sha256').update(password).digest('hex').slice(0, 8),
    passwordHasSpecialChars: /[^A-Za-z0-9]/.test(password),
    hasChannelBinding: url.search.includes('channel_binding'),
    hasWhitespace: /\s/.test(raw)
}));

const cleaned = raw.replace(/([?&])channel_binding=require&?/, '$1').replace(/[?&]$/, '');
const pool = new Pool({ connectionString: cleaned, ssl: { rejectUnauthorized: false } });

pool.query('SELECT current_user AS u, current_database() AS d')
    .then((r) => console.log('AUTH_OK ' + JSON.stringify(r.rows[0])))
    .catch((e) => console.log('AUTH_FAIL ' + e.message))
    .finally(() => pool.end());
