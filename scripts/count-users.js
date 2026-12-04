require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

pool.query('SELECT COUNT(*)::int AS n FROM users')
    .then((r) => {
        console.log('USERS_COUNT=' + r.rows[0].n);
        return pool.end();
    })
    .catch((e) => {
        console.error(e.message);
        process.exit(1);
    });
