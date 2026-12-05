const bcrypt = require('bcryptjs');
const pool = require('./db');

const ALLOWED_PASSWORD_COLUMNS = ['password_hash', 'password', 'hashed_password'];
let passwordColumn = null;

async function resolvePasswordColumn() {
    if (passwordColumn) return passwordColumn;

    const result = await pool.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users'
         AND column_name = ANY($1::text[])
         ORDER BY array_position($1::text[], column_name)
         LIMIT 1`,
        [ALLOWED_PASSWORD_COLUMNS]
    );

    passwordColumn = result.rows[0]?.column_name || null;
    if (!passwordColumn) {
        throw new Error('users table is missing a password column (expected password_hash or password)');
    }
    return passwordColumn;
}

function isBcryptHash(value) {
    return typeof value === 'string' && /^\$2[aby]\$/.test(value);
}

async function hashPassword(password) {
    return bcrypt.hash(password, 10);
}

async function verifyPassword(plainPassword, storedValue, userId) {
    if (!storedValue) {
        console.error(`Login failed for user id ${userId}: password field is empty in database`);
        return false;
    }

    if (isBcryptHash(storedValue)) {
        return bcrypt.compare(plainPassword, storedValue);
    }

    // Legacy: password stored as plain text (e.g. inserted manually in pgAdmin)
    if (plainPassword === storedValue) {
        const col = await resolvePasswordColumn();
        const hash = await hashPassword(plainPassword);
        await pool.query(`UPDATE users SET ${col} = $1 WHERE id = $2`, [hash, userId]);
        console.log(`Upgraded plain-text password to bcrypt for user id ${userId}`);
        return true;
    }

    return false;
}

async function findUserByUsername(username) {
    const col = await resolvePasswordColumn();
    const result = await pool.query(
        `SELECT id, username, ${col} AS stored_password, role
         FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))`,
        [username]
    );
    return result.rows[0] || null;
}

async function insertUser(username, password, email = null) {
    const col = await resolvePasswordColumn();
    const hash = await hashPassword(password);
    const normalizedEmail = email ? String(email).trim().toLowerCase() : null;
    await pool.query(
        `INSERT INTO users (username, ${col}, email) VALUES ($1, $2, $3)`,
        [username.trim(), hash, normalizedEmail]
    );
}

async function updateUserPassword(userId, password) {
    const col = await resolvePasswordColumn();
    const hash = await hashPassword(password);
    await pool.query(`UPDATE users SET ${col} = $1 WHERE id = $2`, [hash, userId]);
}

async function findUserByUsernameOrEmail(identifier) {
    const col = await resolvePasswordColumn();
    const value = String(identifier || '').trim();
    const result = await pool.query(
        `SELECT id, username, email, role, ${col} AS stored_password
         FROM users
         WHERE LOWER(TRIM(username)) = LOWER($1)
            OR (email IS NOT NULL AND LOWER(email) = LOWER($1))
         LIMIT 1`,
        [value]
    );
    return result.rows[0] || null;
}

module.exports = {
    resolvePasswordColumn,
    verifyPassword,
    findUserByUsername,
    findUserByUsernameOrEmail,
    insertUser,
    updateUserPassword,
    hashPassword
};
