/**
 * Reset a user's password from the command line.
 * Usage: node reset-password.js <username> <newPassword>
 */
require('dotenv').config();
const { resolvePasswordColumn, hashPassword } = require('./auth-helpers');
const pool = require('./db');

async function main() {
    const username = process.argv[2];
    const newPassword = process.argv[3];

    if (!username || !newPassword) {
        console.error('Usage: node reset-password.js <username> <newPassword>');
        process.exit(1);
    }
    if (newPassword.length < 8) {
        console.error('Password must be at least 8 characters.');
        process.exit(1);
    }

    try {
        const col = await resolvePasswordColumn();
        const hash = await hashPassword(newPassword);
        const result = await pool.query(
            `UPDATE users SET ${col} = $1 WHERE LOWER(TRIM(username)) = LOWER(TRIM($2)) RETURNING id, username`,
            [hash, username]
        );

        if (result.rows.length === 0) {
            console.error(`No user found with username "${username}"`);
            process.exit(1);
        }

        console.log(`Password reset for user: ${result.rows[0].username}`);
    } catch (err) {
        console.error('Error:', err.message);
        process.exit(1);
    } finally {
        await pool.end();
    }
}

main();
