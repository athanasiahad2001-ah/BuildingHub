const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const pool = require('./db');
const { sendMail } = require('./mail');
const {
    findUserByUsernameOrEmail,
    updateUserPassword,
    insertUser
} = require('./auth-helpers');
require('dotenv').config();

function hashResetToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function appBaseUrl(req) {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${proto}://${host}`;
}

function isValidEmail(email) {
    return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

const app = express();

// Middleware to parse incoming JSON data in request bodies
app.use(express.json());
// Serve static frontend files from the 'public' folder
app.use(express.static('public'));

// --- RATE LIMITING FOR AUTH ENDPOINTS ---
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 30, // limit each IP to 10 requests per window
    message: { error: "Too many attempts. Please try again in 15 minutes." },
    standardHeaders: true,
    legacyHeaders: false,
});

// --- MIDDLEWARE TO PROTECT ROUTES ---
const verifyToken = (req, res, next) => {
    // Look for the token in the 'Authorization' request header
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Format is usually: "Bearer TOKEN"

    if (!token) {
        return res.status(401).json({ error: "Access denied. No token provided." });
    }

    try {
        // Verify the token using your secret key
        const verified = jwt.verify(token, process.env.JWT_SECRET);
        req.user = verified; // Attach the user data (id, username) to the request object
        next(); // Keep moving forward to the protected endpoint!
    } catch (err) {
        res.status(403).json({ error: "Invalid or expired token." });
    }
};
// --- MIDDLEWARE FOR ROLE AUTHORIZATION ---
const authorizeRoles = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: "Unauthorized. Please log in first." });
        }

        // Check if the user's role is in the allowed list
        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({ error: "Forbidden: You do not have permission to view this resource." });
        }

        next(); // User has permission! Keep going.
    };
};

// --- 1. USER REGISTRATION ENDPOINT ---
app.post('/api/register', async (req, res) => {
    const { username, password, email } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: "Username and password are required." });
    }
    if (password.length < 8) {
        return res.status(400).json({ error: "Password must be at least 8 characters." });
    }
    if (email && !isValidEmail(email)) {
        return res.status(400).json({ error: "Please enter a valid email address." });
    }
    try {
        const userCheck = await pool.query(
            'SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))',
            [username]
        );
        if (userCheck.rows.length > 0) {
            return res.status(400).json({ error: "Username is already taken." });
        }

        if (email) {
            const emailCheck = await pool.query(
                'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(email) = LOWER($1)',
                [email.trim()]
            );
            if (emailCheck.rows.length > 0) {
                return res.status(400).json({ error: "Email is already registered." });
            }
        }

        await insertUser(username, password, email || null);
        res.status(201).json({ message: "User registered successfully!" });
    } catch (err) {
        console.error("Registration Error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});


// --- 2. USER LOGIN ENDPOINT ---
app.post('/api/login', authLimiter, async (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: "Username and password are required." });
    }

    try {
        const user = await findUserByUsernameOrEmail(username);

        if (!user) {
            return res.status(400).json({ error: "Invalid username or password" });
        }

        const isMatch = await bcrypt.compare(password, user.stored_password);
        if (!isMatch) {
            return res.status(400).json({ error: "Invalid username or password." });
        }

        const token = jwt.sign(
            { userId: user.id, username: user.username, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: '1h' }
        );

        res.json({ message: "Login successful!", token });
    } catch (err) {
        console.error("DATABASE CRASH ERROR:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});

// --- 2b. FORGOT / RESET PASSWORD ---
app.post('/api/forgot-password', authLimiter, async (req, res) => {
    const { usernameOrEmail } = req.body;
    const genericMessage = 'If an account matches, a reset link was sent (or logged on the server if email is not configured yet).';

    if (!usernameOrEmail || !String(usernameOrEmail).trim()) {
        return res.status(400).json({ error: 'Username or email is required.' });
    }

    try {
        const user = await findUserByUsernameOrEmail(usernameOrEmail);
        if (!user) {
            return res.json({ message: genericMessage });
        }

        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = hashResetToken(rawToken);
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

        await pool.query(
            'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
            [user.id]
        );
        await pool.query(
            'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
            [user.id, tokenHash, expiresAt]
        );

        const resetLink = `${appBaseUrl(req)}/?resetToken=${rawToken}`;
        let mailResult = { sent: false, reason: 'no_email_on_account' };

        if (user.email) {
            try {
                mailResult = await sendMail({
                    to: user.email,
                    subject: 'BuildingHub password reset',
                    text: `Reset your BuildingHub password using this link (valid 1 hour):\n\n${resetLink}\n\nIf you did not request this, you can ignore this email.`,
                    html: `<p>Reset your BuildingHub password using this link (valid 1 hour):</p><p><a href="${resetLink}">${resetLink}</a></p><p>If you did not request this, you can ignore this email.</p>`
                });
            } catch (mailErr) {
                console.error('Forgot password mail error:', mailErr.message);
                mailResult = { sent: false, reason: 'smtp_send_failed', detail: mailErr.message };
            }
        } else {
            console.log(`[forgot-password] User ${user.username} has no email. Reset link: ${resetLink}`);
        }

        const payload = { message: genericMessage };
        // Local/UAT only: return the link so you can test without SMTP
        if (process.env.NODE_ENV !== 'production') {
            payload.devResetLink = resetLink;
            if (!user.email) {
                payload.message = 'No email on this account. Use the temporary reset link below (dev only), or ask an admin to reset your password.';
            } else if (!mailResult.sent) {
                payload.message = 'Email is not configured yet. Use the temporary reset link below (dev only).';
            }
        } else if (user.email && !mailResult.sent) {
            // Keep response generic to callers, but log clearly for Render debugging
            console.error('[forgot-password] Mail not sent:', mailResult.reason, mailResult.detail || '');
        }
        res.json(payload);
    } catch (err) {
        console.error('Forgot password error:', err.message);
        res.status(500).json({ error: 'Could not process password reset. Please try again or ask an admin.' });
    }
});

app.post('/api/reset-password', authLimiter, async (req, res) => {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
        return res.status(400).json({ error: 'Token and new password are required.' });
    }
    if (newPassword.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    try {
        const tokenHash = hashResetToken(token);
        const result = await pool.query(
            `SELECT id, user_id FROM password_reset_tokens
             WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()`,
            [tokenHash]
        );

        if (result.rows.length === 0) {
            return res.status(400).json({ error: 'Invalid or expired reset link.' });
        }

        const row = result.rows[0];
        await updateUserPassword(row.user_id, newPassword);
        await pool.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
        await pool.query(
            'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
            [row.user_id]
        );

        res.json({ message: 'Password updated. You can sign in now.' });
    } catch (err) {
        console.error('Reset password error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// --- Admin: list users + reset password ---
app.get('/api/admin/users', verifyToken, authorizeRoles('admin'), async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT u.id, u.username, u.full_name, u.email, u.phone, u.role, u.created_at,
                    COALESCE(
                        json_agg(
                            json_build_object(
                                'id', a.id,
                                'unit_label', a.unit_label,
                                'building_id', b.id,
                                'building_name', b.name
                            )
                            ORDER BY b.name, a.unit_label
                        ) FILTER (WHERE a.id IS NOT NULL),
                        '[]'::json
                    ) AS apartments
             FROM users u
             LEFT JOIN apartments a ON a.owner_user_id = u.id
             LEFT JOIN buildings b ON a.building_id = b.id
             GROUP BY u.id
             ORDER BY u.username`
        );
        res.json(result.rows);
    } catch (err) {
        console.error('List users error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.put('/api/admin/users/:id/apartments', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const userId = Number(req.params.id);
    const apartmentIds = Array.isArray(req.body.apartment_ids)
        ? [...new Set(req.body.apartment_ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
        : null;

    if (!userId || Number.isNaN(userId)) {
        return res.status(400).json({ error: 'Valid user id is required.' });
    }
    if (!apartmentIds) {
        return res.status(400).json({ error: 'apartment_ids must be an array.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const userCheck = await client.query('SELECT id FROM users WHERE id = $1', [userId]);
        if (userCheck.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'User not found.' });
        }

        if (apartmentIds.length > 0) {
            const found = await client.query(
                'SELECT id FROM apartments WHERE id = ANY($1::int[])',
                [apartmentIds]
            );
            if (found.rows.length !== apartmentIds.length) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'One or more apartments were not found.' });
            }
        }

        // Unassign apartments this user currently owns that are not in the new list
        await client.query(
            `UPDATE apartments
             SET owner_user_id = NULL
             WHERE owner_user_id = $1
               AND NOT (id = ANY($2::int[]))`,
            [userId, apartmentIds]
        );

        if (apartmentIds.length > 0) {
            // Assign selected apartments to this user (each apartment still has one resident)
            await client.query(
                `UPDATE apartments
                 SET owner_user_id = $1
                 WHERE id = ANY($2::int[])`,
                [userId, apartmentIds]
            );
        }

        const assigned = await client.query(
            `SELECT a.id, a.unit_label, b.id AS building_id, b.name AS building_name
             FROM apartments a
             JOIN buildings b ON a.building_id = b.id
             WHERE a.owner_user_id = $1
             ORDER BY b.name, a.unit_label`,
            [userId]
        );

        await client.query('COMMIT');
        res.json({ apartments: assigned.rows });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Admin set user apartments error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    } finally {
        client.release();
    }
});

app.put('/api/admin/users/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const userId = Number(req.params.id);
    const username = req.body.username ? String(req.body.username).trim() : '';
    const fullName = req.body.full_name ? String(req.body.full_name).trim() : null;
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    const role = req.body.role ? String(req.body.role).trim().toLowerCase() : 'user';
    const email = req.body.email ? String(req.body.email).trim().toLowerCase() : null;

    if (!userId || Number.isNaN(userId)) {
        return res.status(400).json({ error: 'Valid user id is required.' });
    }
    if (!username) {
        return res.status(400).json({ error: 'Username is required.' });
    }
    if (!['user', 'admin'].includes(role)) {
        return res.status(400).json({ error: 'Role must be user or admin.' });
    }
    if (email && !isValidEmail(email)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    try {
        const existing = await pool.query(
            'SELECT id, username, role FROM users WHERE id = $1',
            [userId]
        );
        if (existing.rows.length === 0) {
            return res.status(404).json({ error: 'User not found.' });
        }

        if (existing.rows[0].role === 'admin' && role !== 'admin') {
            const adminCount = await pool.query(
                `SELECT COUNT(*)::int AS count FROM users WHERE role = 'admin'`
            );
            if (adminCount.rows[0].count <= 1) {
                return res.status(400).json({ error: 'Cannot demote the last admin.' });
            }
        }

        const usernameClash = await pool.query(
            `SELECT id FROM users
             WHERE LOWER(TRIM(username)) = LOWER($1) AND id <> $2`,
            [username, userId]
        );
        if (usernameClash.rows.length > 0) {
            return res.status(400).json({ error: 'Username is already taken.' });
        }

        if (email) {
            const emailClash = await pool.query(
                `SELECT id FROM users
                 WHERE email IS NOT NULL AND LOWER(email) = $1 AND id <> $2`,
                [email, userId]
            );
            if (emailClash.rows.length > 0) {
                return res.status(400).json({ error: 'Email is already used by another account.' });
            }
        }

        const result = await pool.query(
            `UPDATE users
             SET username = $1,
                 full_name = $2,
                 email = $3,
                 phone = $4,
                 role = $5
             WHERE id = $6
             RETURNING id, username, full_name, email, phone, role, created_at`,
            [username, fullName, email, phone, role, userId]
        );

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Admin update user error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.delete('/api/admin/users/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const userId = Number(req.params.id);
    if (!userId || Number.isNaN(userId)) {
        return res.status(400).json({ error: 'Valid user id is required.' });
    }
    if (userId === Number(req.user.userId)) {
        return res.status(400).json({ error: 'You cannot delete your own account.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const existing = await client.query(
            'SELECT id, username, role FROM users WHERE id = $1 FOR UPDATE',
            [userId]
        );
        if (existing.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'User not found.' });
        }

        if (existing.rows[0].role === 'admin') {
            const adminCount = await client.query(
                `SELECT COUNT(*)::int AS count FROM users WHERE role = 'admin'`
            );
            if (adminCount.rows[0].count <= 1) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Cannot delete the last admin.' });
            }
        }

        // Keep financial history; clear attribution links that would block delete
        await client.query('UPDATE expenses SET created_by = NULL WHERE created_by = $1', [userId]);
        await client.query('UPDATE payments SET recorded_by = NULL WHERE recorded_by = $1', [userId]);
        // Apartments already ON DELETE SET NULL; clear explicitly for clarity
        await client.query('UPDATE apartments SET owner_user_id = NULL WHERE owner_user_id = $1', [userId]);
        // Messages require a user; remove this user's posts
        await client.query('DELETE FROM messages WHERE user_id = $1', [userId]);
        // password_reset_tokens cascade, but clear explicitly too
        await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [userId]);

        await client.query('DELETE FROM users WHERE id = $1', [userId]);
        await client.query('COMMIT');

        res.json({
            message: `Deleted user ${existing.rows[0].username}.`,
            effects: [
                'Apartment ownership was unassigned',
                'Community messages by this user were removed',
                'Expense/payment records were kept with creator/recorder cleared',
                'Password reset tokens were removed'
            ]
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Admin delete user error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    } finally {
        client.release();
    }
});

app.get('/api/admin/apartments', verifyToken, authorizeRoles('admin'), async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT a.id, a.unit_label, a.size_sqm, a.floor, a.bedrooms, a.bathrooms,
                    a.building_id, b.name AS building_name, b.address AS building_address,
                    u.username AS owner_username, u.email AS owner_email
             FROM apartments a
             JOIN buildings b ON a.building_id = b.id
             LEFT JOIN users u ON a.owner_user_id = u.id
             ORDER BY b.name, a.unit_label`
        );
        res.json(result.rows);
    } catch (err) {
        console.error('List all apartments error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.put('/api/admin/users/:id/password', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const userId = Number(req.params.id);
    const { newPassword } = req.body;

    if (!userId || Number.isNaN(userId)) {
        return res.status(400).json({ error: 'Valid user id is required.' });
    }
    if (!newPassword || newPassword.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    try {
        const existing = await pool.query('SELECT id, username FROM users WHERE id = $1', [userId]);
        if (existing.rows.length === 0) {
            return res.status(404).json({ error: 'User not found.' });
        }

        await updateUserPassword(userId, newPassword);
        await pool.query(
            'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
            [userId]
        );

        res.json({ message: `Password updated for ${existing.rows[0].username}.` });
    } catch (err) {
        console.error('Admin reset password error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.put('/api/admin/users/:id/email', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const userId = Number(req.params.id);
    const { email } = req.body;
    const normalized = email ? String(email).trim().toLowerCase() : null;

    if (!userId || Number.isNaN(userId)) {
        return res.status(400).json({ error: 'Valid user id is required.' });
    }
    if (normalized && !isValidEmail(normalized)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    try {
        if (normalized) {
            const clash = await pool.query(
                'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(email) = $1 AND id <> $2',
                [normalized, userId]
            );
            if (clash.rows.length > 0) {
                return res.status(400).json({ error: 'Email is already used by another account.' });
            }
        }

        const result = await pool.query(
            'UPDATE users SET email = $1 WHERE id = $2 RETURNING id, username, email',
            [normalized, userId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found.' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Admin update email error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.put('/api/portal/email', verifyToken, async (req, res) => {
    const { email } = req.body;
    const normalized = email ? String(email).trim().toLowerCase() : null;

    if (normalized && !isValidEmail(normalized)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    try {
        if (normalized) {
            const clash = await pool.query(
                'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(email) = $1 AND id <> $2',
                [normalized, req.user.userId]
            );
            if (clash.rows.length > 0) {
                return res.status(400).json({ error: 'Email is already used by another account.' });
            }
        }

        const result = await pool.query(
            'UPDATE users SET email = $1 WHERE id = $2 RETURNING email',
            [normalized, req.user.userId]
        );
        res.json({ message: 'Email updated.', email: result.rows[0].email });
    } catch (err) {
        console.error('Update email error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// --- 3. PROTECTED DASHBOARD ENDPOINT ---
app.get('/api/dashboard', verifyToken, (req, res) => {
    // Because verifyToken passed, we have access to req.user
    res.json({ 
        message: `Welcome to the secure dashboard, ${req.user.username}!`,
        secretData: "Here is some top-secret information only logged-in users can see: 🤫🔒"
    });
});

// --- 4. PROTECTED ADMIN ENDPOINT ---
app.get('/api/admin-dashboard', verifyToken, authorizeRoles('admin'), (req, res) => {
    res.json({ 
        message: "Welcome to the Master Admin Command Center!",
        adminData: "Sensitive System Statistics: Total users: 12, Server health: 100%, Database connection: Active."
    });
});

// --- 5. DYNAMIC HOME FEED ENDPOINT ---
app.get('/api/portal/home', verifyToken, async (req, res) => {
    try {
        const userId = req.user.userId;
        const currentPeriod = new Date().toISOString().slice(0, 7) + '-01'; // Generates '2026-07-01' for current month

        // Admin dashboard summary
        if (req.user.role === 'admin') {
            const [buildings, apartments, residents, monthExpenses, vendors] = await Promise.all([
                pool.query('SELECT COUNT(*)::int AS count FROM buildings'),
                pool.query('SELECT COUNT(*)::int AS count FROM apartments'),
                pool.query(`SELECT COUNT(*)::int AS count FROM users WHERE role = 'user'`),
                pool.query(
                    `SELECT COALESCE(SUM(amount), 0)::float AS total
                     FROM expenses
                     WHERE date_trunc('month', period) = date_trunc('month', CURRENT_DATE)`
                ),
                pool.query(`SELECT COUNT(*)::int AS count FROM vendors WHERE is_active = TRUE`)
            ]);

            return res.json({
                stats: {
                    buildings: buildings.rows[0].count,
                    apartments: apartments.rows[0].count,
                    residents: residents.rows[0].count,
                    month_expenses: monthExpenses.rows[0].total || 0,
                    vendors: vendors.rows[0].count
                }
            });
        }

        const apartmentsResult = await pool.query(
            `SELECT a.id, a.unit_label, b.name AS building_name
             FROM apartments a
             JOIN buildings b ON a.building_id = b.id
             WHERE a.owner_user_id = $1
             ORDER BY b.name, a.unit_label`,
            [userId]
        );

        // Payments across all apartments for the current month
        const paymentQuery = `
            SELECT p.amount_due, p.amount_paid, p.status,
                   a.unit_label, b.name AS building_name
            FROM payments p
            JOIN apartments a ON p.apartment_id = a.id
            JOIN buildings b ON a.building_id = b.id
            WHERE a.owner_user_id = $1 AND p.period = $2
            ORDER BY b.name, a.unit_label
        `;
        const paymentCheck = await pool.query(paymentQuery, [userId, currentPeriod]);

        const dueTotal = paymentCheck.rows.reduce((sum, row) => sum + Number(row.amount_due || 0), 0);
        const unpaidCount = paymentCheck.rows.filter((row) => row.status !== 'paid').length;
        const paidThisMonth = paymentCheck.rows.length > 0 && unpaidCount === 0;
        const expensesAmount = `€${dueTotal.toFixed(2)}`;

        // Recent announcements from any building this resident belongs to
        const newsQuery = `
            SELECT m.content as text,
                   to_char(m.created_at, 'Month DD, YYYY') as date,
                   u.username as title
            FROM messages m
            JOIN users u ON m.user_id = u.id
            WHERE m.building_id IN (
                SELECT DISTINCT building_id FROM apartments WHERE owner_user_id = $1
            )
            ORDER BY m.created_at DESC
            LIMIT 5;
        `;
        const newsCheck = await pool.query(newsQuery, [userId]);

        const newsFeed = newsCheck.rows.length > 0 ? newsCheck.rows : [
            { title: "Building Management", date: "System Notice", text: "No announcements posted for your building yet." }
        ];

        res.json({
            paidThisMonth,
            expensesAmount,
            unpaidCount,
            apartmentCount: apartmentsResult.rows.length,
            apartments: apartmentsResult.rows,
            paymentsThisMonth: paymentCheck.rows,
            news: newsFeed
        });
    } catch (err) {
        console.error("Home View Query Failure:", err.message);
        res.status(500).json({ error: "Failed to load dynamic database metrics." });
    }
});

// Portal community (must be before /api/portal/:category)
app.get('/api/portal/community', verifyToken, async (req, res) => {
    try {
        if (req.user.role === 'admin') {
            return res.status(403).json({ error: 'Community board is for residents. Use Buildings to manage votes.' });
        }

        const buildings = await pool.query(
            `SELECT DISTINCT b.id, b.name
             FROM apartments a
             JOIN buildings b ON b.id = a.building_id
             WHERE a.owner_user_id = $1
             ORDER BY b.name`,
            [req.user.userId]
        );
        if (!buildings.rows.length) {
            return res.json({ buildingId: null, buildingName: null, buildings: [], data: [] });
        }

        const requestedBuildingId = req.query.building_id ? Number(req.query.building_id) : null;
        const allowedIds = new Set(buildings.rows.map((b) => b.id));
        const buildingId = allowedIds.has(requestedBuildingId)
            ? requestedBuildingId
            : buildings.rows[0].id;
        const buildingName = buildings.rows.find((b) => b.id === buildingId)?.name || null;

        const messages = await pool.query(
            `SELECT m.id, m.building_id, m.user_id, m.content, m.created_at,
                    m.message_type, m.proposal_title, m.proposal_category, m.vote_id,
                    m.suggested_vendor_id,
                    u.username, u.full_name,
                    sv.name AS suggested_vendor_name,
                    sv.category AS suggested_vendor_category,
                    sv.cost_amount AS suggested_vendor_cost_amount,
                    sv.cost_unit AS suggested_vendor_cost_unit,
                    vv.status AS vote_status, vv.title AS vote_title, vv.deadline AS vote_deadline,
                    COALESCE(support.cnt, 0)::int AS support_count,
                    COALESCE(oppose.cnt, 0)::int AS oppose_count,
                    my.choice AS my_proposal_choice
             FROM messages m
             JOIN users u ON u.id = m.user_id
             LEFT JOIN vendors sv ON sv.id = m.suggested_vendor_id
             LEFT JOIN vendor_votes vv ON vv.id = m.vote_id
             LEFT JOIN (
                SELECT message_id, COUNT(*)::int AS cnt
                FROM proposal_ballots WHERE choice = 'support' GROUP BY message_id
             ) support ON support.message_id = m.id
             LEFT JOIN (
                SELECT message_id, COUNT(*)::int AS cnt
                FROM proposal_ballots WHERE choice = 'oppose' GROUP BY message_id
             ) oppose ON oppose.message_id = m.id
             LEFT JOIN proposal_ballots my
                ON my.message_id = m.id AND my.user_id = $2
             WHERE m.building_id = $1
             ORDER BY m.created_at DESC
             LIMIT 100`,
            [buildingId, req.user.userId]
        );

        const voteIds = [...new Set(messages.rows.map((m) => m.vote_id).filter(Boolean))];
        const voteBundles = {};
        for (const voteId of voteIds) {
            voteBundles[voteId] = await fetchVoteBundle(voteId, { currentUserId: req.user.userId });
        }

        const data = messages.rows.map((row) => ({
            ...row,
            vote: row.vote_id ? voteBundles[row.vote_id] : null
        }));

        res.json({
            buildingId,
            buildingName,
            buildings: buildings.rows,
            data
        });
    } catch (err) {
        console.error('Portal community error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.post('/api/portal/community/messages', verifyToken, async (req, res) => {
    if (req.user.role === 'admin') {
        return res.status(403).json({ error: 'Admins do not post in the resident community board.' });
    }

    const buildingId = Number(req.body.building_id);
    const content = normalizeOptionalText(req.body.content, 2000);
    if (!Number.isInteger(buildingId) || buildingId <= 0) {
        return res.status(400).json({ error: 'building_id is required.' });
    }
    if (!content) return res.status(400).json({ error: 'Message content is required.' });

    try {
        const allowed = await userBelongsToBuilding(req.user.userId, buildingId);
        if (!allowed) {
            return res.status(403).json({ error: 'You can only post in buildings where you have an apartment.' });
        }

        const result = await pool.query(
            `INSERT INTO messages (building_id, user_id, content, message_type)
             VALUES ($1, $2, $3, 'chat')
             RETURNING *`,
            [buildingId, req.user.userId, content]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Post community message error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.post('/api/portal/community/proposals', verifyToken, async (req, res) => {
    if (req.user.role === 'admin') {
        return res.status(403).json({ error: 'Admins open vendor votes from Buildings; residents create community proposals.' });
    }

    const buildingId = Number(req.body.building_id);
    const title = normalizeOptionalText(req.body.title, 200);
    const content = normalizeOptionalText(req.body.content, 2000) || '';
    const category = normalizeOptionalText(req.body.category, 50);
    const vendorIds = Array.isArray(req.body.vendor_ids)
        ? [...new Set(req.body.vendor_ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
        : [];
    const deadlineRaw = normalizeOptionalText(req.body.deadline, 40);
    const deadline = deadlineRaw ? new Date(deadlineRaw) : null;

    if (!Number.isInteger(buildingId) || buildingId <= 0) {
        return res.status(400).json({ error: 'building_id is required.' });
    }
    if (!title) return res.status(400).json({ error: 'Proposal title is required.' });
    if (category && !VENDOR_CATEGORIES.includes(category)) {
        return res.status(400).json({ error: 'Invalid proposal category.' });
    }
    if (deadlineRaw && Number.isNaN(deadline.getTime())) {
        return res.status(400).json({ error: 'Invalid deadline.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const allowed = await userBelongsToBuilding(req.user.userId, buildingId);
        if (!allowed) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'You can only propose changes for buildings where you have an apartment.' });
        }

        let voteId = null;
        let suggestedVendorId = null;
        let suggestedVendorLabel = null;

        // One vendor => Support/Oppose on hiring that vendor (not a multi-choice vote)
        if (vendorIds.length === 1) {
            const vendorId = vendorIds[0];
            const serves = await vendorServesBuilding(client, vendorId, buildingId);
            if (!serves) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'That vendor is not available for this building.' });
            }
            const vendor = await client.query(
                `SELECT id, name, cost_amount, cost_unit, category
                 FROM vendors WHERE id = $1 AND is_active = TRUE`,
                [vendorId]
            );
            if (!vendor.rows.length) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Vendor not found.' });
            }
            if (category && vendor.rows[0].category !== category) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Vendor ${vendor.rows[0].name} is not in category ${category}.` });
            }
            suggestedVendorId = vendor.rows[0].id;
            const costBit = vendor.rows[0].cost_amount != null
                ? ` (€${Number(vendor.rows[0].cost_amount).toFixed(2)}${vendor.rows[0].cost_unit ? ` ${vendor.rows[0].cost_unit}` : ''})`
                : '';
            suggestedVendorLabel = `${vendor.rows[0].name}${costBit}`;
        }

        if (vendorIds.length >= 2) {
            const voteInsert = await client.query(
                `INSERT INTO vendor_votes (building_id, title, category, deadline, created_by)
                 VALUES ($1, $2, $3, $4, $5)
                 RETURNING id`,
                [buildingId, title, category, deadline, req.user.userId]
            );
            voteId = voteInsert.rows[0].id;

            for (let i = 0; i < vendorIds.length; i++) {
                const vendorId = vendorIds[i];
                const serves = await vendorServesBuilding(client, vendorId, buildingId);
                if (!serves) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Vendor ${vendorId} is not available for this building.` });
                }
                const vendor = await client.query(
                    `SELECT id, name, cost_amount, cost_unit, cost_notes, category
                     FROM vendors WHERE id = $1 AND is_active = TRUE`,
                    [vendorId]
                );
                if (!vendor.rows.length) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Vendor ${vendorId} was not found.` });
                }
                if (category && vendor.rows[0].category !== category) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Vendor ${vendor.rows[0].name} is not in category ${category}.` });
                }

                await client.query(
                    `INSERT INTO vendor_vote_options (
                        vote_id, vendor_id, label, cost_amount, cost_unit, cost_notes, sort_order
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                    [
                        voteId,
                        vendorId,
                        vendor.rows[0].name,
                        vendor.rows[0].cost_amount,
                        vendor.rows[0].cost_unit,
                        vendor.rows[0].cost_notes,
                        i
                    ]
                );
            }
        }

        const messageBody = content
            || (vendorIds.length >= 2
                ? `Proposal to choose a ${category || 'service'} vendor.`
                : suggestedVendorLabel
                    ? `Proposal to hire ${suggestedVendorLabel}.`
                    : `Proposal: ${title}`);

        const msg = await client.query(
            `INSERT INTO messages (
                building_id, user_id, content, message_type, proposal_title, proposal_category, vote_id, suggested_vendor_id
             ) VALUES ($1,$2,$3,'proposal',$4,$5,$6,$7)
             RETURNING *`,
            [buildingId, req.user.userId, messageBody, title, category, voteId, suggestedVendorId]
        );

        await client.query('COMMIT');
        res.status(201).json({
            message: msg.rows[0],
            vote_id: voteId,
            suggested_vendor_id: suggestedVendorId,
            voting: voteId ? 'vendor' : 'support_oppose'
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Create community proposal error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    } finally {
        client.release();
    }
});

app.put('/api/portal/community/proposals/:id/ballot', verifyToken, async (req, res) => {
    if (req.user.role === 'admin') {
        return res.status(403).json({ error: 'Admins do not cast resident proposal ballots.' });
    }

    const messageId = Number(req.params.id);
    const choice = String(req.body.choice || '').trim().toLowerCase();
    if (!Number.isInteger(messageId) || messageId <= 0) {
        return res.status(400).json({ error: 'Valid proposal id is required.' });
    }
    if (!['support', 'oppose'].includes(choice)) {
        return res.status(400).json({ error: 'choice must be support or oppose.' });
    }

    try {
        const msg = await pool.query(
            `SELECT * FROM messages WHERE id = $1 AND message_type = 'proposal'`,
            [messageId]
        );
        if (!msg.rows.length) return res.status(404).json({ error: 'Proposal not found.' });
        if (msg.rows[0].vote_id) {
            return res.status(400).json({ error: 'This proposal uses a vendor vote. Vote on the vendor options instead.' });
        }

        const allowed = await userBelongsToBuilding(req.user.userId, msg.rows[0].building_id);
        if (!allowed) {
            return res.status(403).json({ error: 'You can only vote on proposals for your building.' });
        }

        await pool.query(
            `INSERT INTO proposal_ballots (message_id, user_id, choice)
             VALUES ($1, $2, $3)
             ON CONFLICT (message_id, user_id)
             DO UPDATE SET choice = EXCLUDED.choice, updated_at = CURRENT_TIMESTAMP`,
            [messageId, req.user.userId, choice]
        );

        const counts = await pool.query(
            `SELECT
                COALESCE(SUM(CASE WHEN choice = 'support' THEN 1 ELSE 0 END), 0)::int AS support_count,
                COALESCE(SUM(CASE WHEN choice = 'oppose' THEN 1 ELSE 0 END), 0)::int AS oppose_count
             FROM proposal_ballots WHERE message_id = $1`,
            [messageId]
        );

        res.json({
            message_id: messageId,
            my_choice: choice,
            support_count: counts.rows[0].support_count,
            oppose_count: counts.rows[0].oppose_count
        });
    } catch (err) {
        console.error('Proposal ballot error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// Keep legacy path used by older frontend builds
app.post('/api/buildings/:buildingId/messages', verifyToken, async (req, res) => {
    req.body = { ...(req.body || {}), building_id: Number(req.params.buildingId) };
    // Reuse portal handler logic inline for residents
    if (req.user.role === 'admin') {
        return res.status(403).json({ error: 'Admins do not post in the resident community board.' });
    }
    const buildingId = Number(req.params.buildingId);
    const content = normalizeOptionalText(req.body.content, 2000);
    if (!content) return res.status(400).json({ error: 'Message content is required.' });
    try {
        const allowed = await userBelongsToBuilding(req.user.userId, buildingId);
        if (!allowed) {
            return res.status(403).json({ error: 'You can only post in buildings where you have an apartment.' });
        }
        const result = await pool.query(
            `INSERT INTO messages (building_id, user_id, content, message_type)
             VALUES ($1, $2, $3, 'chat')
             RETURNING *`,
            [buildingId, req.user.userId, content]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Legacy post message error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// Read-only vendors for residents (must be before /api/portal/:category)
app.get('/api/portal/vendors', verifyToken, async (req, res) => {
    try {
        if (req.user.role === 'admin') {
            return res.status(403).json({ error: 'Use /api/admin/vendors for admin access.' });
        }

        const buildingId = Number(req.query.building_id);
        const category = req.query.category ? String(req.query.category).trim() : '';
        if (!Number.isInteger(buildingId) || buildingId <= 0) {
            return res.status(400).json({ error: 'building_id is required.' });
        }

        const allowed = await userBelongsToBuilding(req.user.userId, buildingId);
        if (!allowed) {
            return res.status(403).json({ error: 'You can only view vendors for your building.' });
        }

        const params = [buildingId];
        let categoryClause = '';
        if (category && VENDOR_CATEGORIES.includes(category)) {
            params.push(category);
            categoryClause = `AND v.category = $${params.length}`;
        }

        const result = await pool.query(
            `SELECT v.id, v.name, v.category, v.contact_person, v.phone, v.email,
                    v.cost_amount, v.cost_unit, v.cost_notes, v.is_active
             FROM vendors v
             WHERE v.is_active = TRUE
               ${categoryClause}
               AND (
                    NOT EXISTS (SELECT 1 FROM vendor_buildings vb0 WHERE vb0.vendor_id = v.id)
                    OR EXISTS (
                        SELECT 1 FROM vendor_buildings vb1
                        WHERE vb1.vendor_id = v.id AND vb1.building_id = $1
                    )
               )
             ORDER BY v.category, LOWER(v.name)`,
            params
        );
        res.json({ categories: VENDOR_CATEGORIES, data: result.rows });
    } catch (err) {
        console.error('Portal vendors error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// Portal vendor votes (must be before /api/portal/:category)
app.get('/api/portal/votes', verifyToken, async (req, res) => {
    try {
        if (req.user.role === 'admin') {
            return res.status(403).json({ error: 'Use the admin votes endpoints.' });
        }

        const result = await pool.query(
            `SELECT vv.id, vv.title, vv.category, vv.deadline, vv.status, vv.building_id,
                    b.name AS building_name, vv.created_at, vv.closed_at,
                    (SELECT COUNT(*)::int FROM vendor_vote_ballots vb WHERE vb.vote_id = vv.id) AS total_votes
             FROM vendor_votes vv
             JOIN buildings b ON b.id = vv.building_id
             WHERE vv.building_id IN (
                SELECT DISTINCT building_id FROM apartments WHERE owner_user_id = $1
             )
             ORDER BY
                CASE WHEN vv.status = 'open' THEN 0 ELSE 1 END,
                vv.created_at DESC`,
            [req.user.userId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Portal votes list error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.get('/api/portal/votes/:id', verifyToken, async (req, res) => {
    try {
        const voteId = Number(req.params.id);
        const vote = await fetchVoteBundle(voteId, { currentUserId: req.user.userId });
        if (!vote) return res.status(404).json({ error: 'Vote not found.' });

        if (req.user.role !== 'admin') {
            const allowed = await userBelongsToBuilding(req.user.userId, vote.building_id);
            if (!allowed) return res.status(403).json({ error: 'You can only view votes for your building.' });
        }
        res.json(vote);
    } catch (err) {
        console.error('Portal vote detail error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.put('/api/portal/votes/:id/ballot', verifyToken, async (req, res) => {
    if (req.user.role === 'admin') {
        return res.status(403).json({ error: 'Admins do not cast resident ballots.' });
    }

    const voteId = Number(req.params.id);
    const optionId = Number(req.body.option_id);
    if (!Number.isInteger(voteId) || voteId <= 0 || !Number.isInteger(optionId) || optionId <= 0) {
        return res.status(400).json({ error: 'vote id and option_id are required.' });
    }

    try {
        const voteResult = await pool.query('SELECT * FROM vendor_votes WHERE id = $1', [voteId]);
        if (voteResult.rows.length === 0) return res.status(404).json({ error: 'Vote not found.' });
        const vote = voteResult.rows[0];
        if (vote.status !== 'open') {
            return res.status(400).json({ error: 'This vote is closed.' });
        }
        if (vote.deadline && new Date(vote.deadline).getTime() < Date.now()) {
            return res.status(400).json({ error: 'The voting deadline has passed.' });
        }

        const allowed = await userBelongsToBuilding(req.user.userId, vote.building_id);
        if (!allowed) {
            return res.status(403).json({ error: 'You can only vote in buildings where you have an apartment.' });
        }

        const option = await pool.query(
            'SELECT id FROM vendor_vote_options WHERE id = $1 AND vote_id = $2',
            [optionId, voteId]
        );
        if (option.rows.length === 0) {
            return res.status(400).json({ error: 'Option not found on this vote.' });
        }

        await pool.query(
            `INSERT INTO vendor_vote_ballots (vote_id, user_id, option_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (vote_id, user_id)
             DO UPDATE SET option_id = EXCLUDED.option_id, updated_at = CURRENT_TIMESTAMP`,
            [voteId, req.user.userId, optionId]
        );

        const updated = await fetchVoteBundle(voteId, { currentUserId: req.user.userId });
        res.json(updated);
    } catch (err) {
        console.error('Cast ballot error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// --- 6. CATEGORICAL TABS ENDPOINT ROUTER ---
app.get('/api/portal/:category', verifyToken, async (req, res) => {
    const { category } = req.params;
    const userId = req.user.userId;

    try {
        // PERSONAL DETAILS TAB
        if (category === 'personal') {
            const userResult = await pool.query(
                `SELECT username, email, full_name, phone, role FROM users WHERE id = $1`,
                [userId]
            );
            if (userResult.rows.length === 0) {
                return res.status(404).json({ error: "No profile data." });
            }

            const apartmentsResult = await pool.query(
                `SELECT a.id, a.unit_label, a.size_sqm, a.floor, a.bedrooms, a.bathrooms,
                        a.outdoor_space, a.parking_space, a.storage_unit, a.roof_access, a.notes,
                        b.name AS building_name, b.address
                 FROM apartments a
                 JOIN buildings b ON a.building_id = b.id
                 WHERE a.owner_user_id = $1
                 ORDER BY b.name, a.unit_label`,
                [userId]
            );

            const user = userResult.rows[0];
            const apartments = apartmentsResult.rows.map((apt) => ({
                id: apt.id,
                unit: apt.unit_label,
                building: apt.building_name,
                address: apt.address || 'N/A',
                size: apt.size_sqm ? `${apt.size_sqm} m²` : 'N/A',
                floor: apt.floor || '',
                bedrooms: apt.bedrooms,
                bathrooms: apt.bathrooms,
                outdoor_space: apt.outdoor_space || 'none',
                parking_space: apt.parking_space || '',
                storage_unit: apt.storage_unit || '',
                roof_access: apt.roof_access || 'none',
                notes: apt.notes || ''
            }));

            // Keep legacy single-unit fields for the first apartment (backward compatible)
            const first = apartments[0] || null;
            return res.json({
                data: {
                    username: user.username,
                    full_name: user.full_name || '',
                    email: user.email || '',
                    phone: user.phone || '',
                    role: user.role,
                    apartments,
                    unit: first ? first.unit : 'No Unit Assigned',
                    building: first ? first.building : 'N/A',
                    address: first ? first.address : 'N/A',
                    size: first ? first.size : 'N/A',
                    floor: first ? first.floor : '',
                    bedrooms: first ? first.bedrooms : null,
                    bathrooms: first ? first.bathrooms : null,
                    outdoor_space: first ? first.outdoor_space : 'none',
                    parking_space: first ? first.parking_space : '',
                    storage_unit: first ? first.storage_unit : '',
                    roof_access: first ? first.roof_access : 'none',
                    notes: first ? first.notes : ''
                }
            });
        }

        // EXPENSES TAB (Shows full history across all units)
        if (category === 'expenses') {
            const expensesQuery = `
                SELECT to_char(p.period, 'Month YYYY') as item,
                       concat('€', p.amount_due) as amount,
                       p.status,
                       a.unit_label,
                       b.name AS building_name
                FROM payments p
                JOIN apartments a ON p.apartment_id = a.id
                JOIN buildings b ON a.building_id = b.id
                WHERE a.owner_user_id = $1
                ORDER BY p.period DESC, b.name, a.unit_label;
            `;
            const historyCheck = await pool.query(expensesQuery, [userId]);
            return res.json({ data: historyCheck.rows });
        }

        // Fallback catch-all for remaining navigation states (Community, Important News, Payments)
        res.json({ data: `Successfully synchronized database model for channel: ${category}` });
    } catch (err) {
        console.error(`Dynamic tab crash [${category}]:`, err.message);
        res.status(500).json({ error: "Server error querying view components." });
    }
});

// =====================
// BUILDINGS ENDPOINTS (admin only)
// =====================

 // Create a new building (admin only)

const BUILDING_FACILITY_OPTIONS = [
    'elevator',
    'shared_rooftop',
    'visitor_parking',
    'garden',
    'pool',
    'gym',
    'lobby',
    'laundry',
    'playground',
    'security'
];

function parseOptionalCount(value, fieldName) {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    if (!Number.isInteger(num) || num < 0 || num > 2147483647) {
        throw new Error(`${fieldName} must be a whole number from 0 to 2,147,483,647.`);
    }
    return num;
}

function normalizeFacilities(value) {
    if (value == null || value === '') return [];
    const list = Array.isArray(value) ? value : String(value).split(',');
    const normalized = [...new Set(
        list
            .map((item) => String(item).trim().toLowerCase())
            .filter(Boolean)
    )];
    const invalid = normalized.filter((item) => !BUILDING_FACILITY_OPTIONS.includes(item));
    if (invalid.length) {
        throw new Error('Invalid shared facility selected.');
    }
    return normalized;
}

function readBuildingPayload(body) {
    if (!body.name || !String(body.name).trim()) {
        throw new Error('Building name is required.');
    }
    return {
        name: String(body.name).trim(),
        address: body.address ? String(body.address).trim() : null,
        postal_code: body.postal_code ? String(body.postal_code).trim() : null,
        management_contact: body.management_contact ? String(body.management_contact).trim() : null,
        shared_facilities: normalizeFacilities(body.shared_facilities),
        notes: body.notes ? String(body.notes).trim() : null,
        total_flats: parseOptionalCount(body.total_flats, 'total_flats'),
        total_parking_spaces: parseOptionalCount(body.total_parking_spaces, 'total_parking_spaces'),
        total_storage_units: parseOptionalCount(body.total_storage_units, 'total_storage_units')
    };
}

app.get('/api/building-facility-options', verifyToken, authorizeRoles('admin'), (req, res) => {
    res.json(BUILDING_FACILITY_OPTIONS);
});

app.post('/api/buildings', verifyToken, authorizeRoles('admin'), async (req, res) => {
    let payload;
    try {
        payload = readBuildingPayload(req.body);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    try {
        const result = await pool.query(
            `INSERT INTO buildings (
                name, address, postal_code, management_contact, shared_facilities,
                notes, total_flats, total_parking_spaces, total_storage_units
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             RETURNING *`,
            [
                payload.name,
                payload.address,
                payload.postal_code,
                payload.management_contact,
                payload.shared_facilities,
                payload.notes,
                payload.total_flats,
                payload.total_parking_spaces,
                payload.total_storage_units
            ]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error("Create building error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // List all buildings (admin only, for now)

app.get('/api/buildings', verifyToken, authorizeRoles('admin'), async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT b.*, (SELECT COUNT(*)::integer FROM apartments a WHERE a.building_id = b.id) AS flats_added
            FROM buildings b
            ORDER BY b.name
        `);
        res.json(result.rows);
    } catch (err) {
        console.error("List buildings error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // Get a single building by id (admin only)

app.get('/api/buildings/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { id } = req.params;
    try {
        const result = await pool.query('SELECT * FROM buildings WHERE id = $1', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Building not found." });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error("Get building error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // Update a building (admin only)

app.put('/api/buildings/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { id } = req.params;
    let payload;
    try {
        payload = readBuildingPayload(req.body);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    try {
        const result = await pool.query(
            `UPDATE buildings SET
                name = $1,
                address = $2,
                postal_code = $3,
                management_contact = $4,
                shared_facilities = $5,
                notes = $6,
                total_flats = $7,
                total_parking_spaces = $8,
                total_storage_units = $9
             WHERE id = $10
             RETURNING *`,
            [
                payload.name,
                payload.address,
                payload.postal_code,
                payload.management_contact,
                payload.shared_facilities,
                payload.notes,
                payload.total_flats,
                payload.total_parking_spaces,
                payload.total_storage_units,
                id
            ]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Building not found." });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error("Update building error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 //  Delete a building (admin only)


app.delete('/api/buildings/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { id } = req.params;
    try {
        const result = await pool.query('DELETE FROM buildings WHERE id = $1 RETURNING *', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Building not found." });
        }
        res.json({ message: "Building deleted successfully." });
    } catch (err) {
        console.error("Delete building error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 
// =====================
// APARTMENTS ENDPOINTS (admin only)
// =====================
 

// Add an apartment to a building (admin only)

function normalizeOutdoorSpace(value) {
    const allowed = ['none', 'balcony', 'terrace'];
    if (value == null || value === '') return 'none';
    const normalized = String(value).trim().toLowerCase();
    return allowed.includes(normalized) ? normalized : null;
}

function normalizeRoofAccess(value) {
    const allowed = ['none', 'shared', 'private'];
    if (value == null || value === '') return 'none';
    const normalized = String(value).trim().toLowerCase();
    return allowed.includes(normalized) ? normalized : null;
}

function parseOptionalInteger(value, fieldName) {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    if (!Number.isInteger(num) || num < 0) {
        throw new Error(`${fieldName} must be a whole number 0 or greater.`);
    }
    return num;
}

function parseOptionalNumber(value, fieldName) {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) {
        throw new Error(`${fieldName} must be a number 0 or greater.`);
    }
    return num;
}

function readApartmentDetails(body) {
    const outdoor_space = normalizeOutdoorSpace(body.outdoor_space);
    const roof_access = normalizeRoofAccess(body.roof_access);
    if (!outdoor_space) throw new Error('outdoor_space must be none, balcony, or terrace.');
    if (!roof_access) throw new Error('roof_access must be none, shared, or private.');

    return {
        floor: body.floor ? String(body.floor).trim() : null,
        bedrooms: parseOptionalInteger(body.bedrooms, 'bedrooms'),
        bathrooms: parseOptionalNumber(body.bathrooms, 'bathrooms'),
        outdoor_space,
        parking_space: body.parking_space ? String(body.parking_space).trim() : null,
        storage_unit: body.storage_unit ? String(body.storage_unit).trim() : null,
        roof_access,
        notes: body.notes ? String(body.notes).trim() : null
    };
}

app.post('/api/buildings/:buildingId/apartments', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { buildingId } = req.params;
    const { unit_label, size_sqm } = req.body;

    if (!unit_label || !size_sqm) {
        return res.status(400).json({ error: "unit_label and size_sqm are required." });
    }

    if (isNaN(size_sqm) || size_sqm <= 0) {
        return res.status(400).json({ error: "size_sqm must be a positive number." });
    }

    let details;
    try {
        details = readApartmentDetails(req.body);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    try {
        const result = await pool.query(
            `INSERT INTO apartments (
                building_id, unit_label, size_sqm, floor, bedrooms, bathrooms,
                outdoor_space, parking_space, storage_unit, roof_access, notes
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             RETURNING *`,
            [
                buildingId,
                unit_label,
                size_sqm,
                details.floor,
                details.bedrooms,
                details.bathrooms,
                details.outdoor_space,
                details.parking_space,
                details.storage_unit,
                details.roof_access,
                details.notes
            ]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(400).json({ error: "That unit label already exists in this building." });
        }
        if (err.code === '23503') {
            return res.status(400).json({ error: "Building not found." });
        }
        console.error("Create apartment error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // List apartments in a building (admin only, for now)
app.get('/api/buildings/:buildingId/apartments', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { buildingId } = req.params;
 
    try {
        const result = await pool.query(
            `SELECT a.*, u.username AS owner_username
             FROM apartments a
             LEFT JOIN users u ON a.owner_user_id = u.id
             WHERE a.building_id = $1
             ORDER BY a.unit_label`,
            [buildingId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error("List apartments error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // Get a single apartment by id (admin only)

app.get('/api/apartments/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { id } = req.params;
    try {
        const result = await pool.query(
            `SELECT a.*, u.username AS owner_username
             FROM apartments a
             LEFT JOIN users u ON a.owner_user_id = u.id
             WHERE a.id = $1`,
            [id]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Apartment not found." });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error("Get apartment error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // Update an apartment's label/size (admin only)

app.put('/api/apartments/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { id } = req.params;
    const { unit_label, size_sqm } = req.body;

    if (!unit_label || !size_sqm) {
        return res.status(400).json({ error: "unit_label and size_sqm are required." });
    }
    if (isNaN(size_sqm) || size_sqm <= 0) {
        return res.status(400).json({ error: "size_sqm must be a positive number." });
    }

    let details;
    try {
        details = readApartmentDetails(req.body);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    try {
        const result = await pool.query(
            `UPDATE apartments SET
                unit_label = $1,
                size_sqm = $2,
                floor = $3,
                bedrooms = $4,
                bathrooms = $5,
                outdoor_space = $6,
                parking_space = $7,
                storage_unit = $8,
                roof_access = $9,
                notes = $10
             WHERE id = $11
             RETURNING *`,
            [
                unit_label,
                size_sqm,
                details.floor,
                details.bedrooms,
                details.bathrooms,
                details.outdoor_space,
                details.parking_space,
                details.storage_unit,
                details.roof_access,
                details.notes,
                id
            ]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Apartment not found." });
        }
        res.json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(400).json({ error: "That unit label already exists in this building." });
        }
        console.error("Update apartment error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // delete appartment
app.delete('/api/apartments/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { id } = req.params;
    try {
        const result = await pool.query('DELETE FROM apartments WHERE id = $1 RETURNING *', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Apartment not found." });
        }
        res.json({ message: "Apartment deleted successfully." });
    } catch (err) {
        console.error("Delete apartment error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});
 // Assign or unassign a registered user as the owner of an apartment (admin only)
app.put('/api/apartments/:apartmentId/assign-owner', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { apartmentId } = req.params;
    const { username, user_id: bodyUserId, unassign } = req.body;

    try {
        let userId = null;
        if (!unassign) {
            const requestedId = Number(bodyUserId);
            if (Number.isInteger(requestedId) && requestedId > 0) {
                const byId = await pool.query('SELECT id FROM users WHERE id = $1', [requestedId]);
                if (byId.rows.length === 0) {
                    return res.status(404).json({ error: 'No registered user with that id.' });
                }
                userId = byId.rows[0].id;
            } else if (username) {
                const userResult = await pool.query(
                    'SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))',
                    [username]
                );
                if (userResult.rows.length === 0) {
                    return res.status(404).json({ error: 'No registered user with that username.' });
                }
                userId = userResult.rows[0].id;
            } else {
                return res.status(400).json({ error: 'username or user_id is required (or set unassign: true).' });
            }
        }

        const result = await pool.query(
            'UPDATE apartments SET owner_user_id = $1 WHERE id = $2 RETURNING *',
            [userId, apartmentId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Apartment not found.' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Assign owner error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

function normalizePeriod(period) {
    if (!period) return null;
    const value = String(period).trim();
    if (/^\d{4}-\d{2}$/.test(value)) return `${value}-01`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value.slice(0, 7)}-01`;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${year}-${month}-01`;
}

function paymentStatus(amountDue, amountPaid) {
    const due = Number(amountDue);
    const paid = Number(amountPaid);
    if (paid <= 0) return 'unpaid';
    if (paid + 0.001 >= due) return 'paid';
    return 'partial';
}

function splitAmountBySize(totalAmount, apartments) {
    const total = Number(totalAmount);
    const sizes = apartments.map((a) => Number(a.size_sqm) || 0);
    const sizeSum = sizes.reduce((sum, size) => sum + size, 0);
    if (apartments.length === 0) return [];
    if (sizeSum <= 0) {
        const equal = Math.floor((total / apartments.length) * 100) / 100;
        const shares = apartments.map(() => equal);
        const allocated = equal * apartments.length;
        shares[shares.length - 1] = Math.round((total - allocated + equal) * 100) / 100;
        return shares;
    }

    const shares = sizes.map((size) => Math.floor((total * (size / sizeSum)) * 100) / 100);
    const allocated = shares.reduce((sum, value) => sum + value, 0);
    shares[shares.length - 1] = Math.round((total - allocated + shares[shares.length - 1]) * 100) / 100;
    return shares;
}

// =====================
// EXPENSES & PAYMENTS (admin)
// =====================

app.get('/api/expense-categories', verifyToken, authorizeRoles('admin'), async (req, res) => {
    try {
        const result = await pool.query('SELECT id, name FROM expense_categories ORDER BY name');
        res.json(result.rows);
    } catch (err) {
        console.error('List expense categories error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.get('/api/buildings/:buildingId/expenses', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { buildingId } = req.params;
    try {
        const result = await pool.query(
            `SELECT e.*, c.name AS category_name, u.username AS created_by_username,
                    v.name AS vendor_name, v.category AS vendor_category,
                    v.cost_amount AS vendor_cost_amount, v.cost_unit AS vendor_cost_unit
             FROM expenses e
             JOIN expense_categories c ON e.category_id = c.id
             LEFT JOIN users u ON e.created_by = u.id
             LEFT JOIN vendors v ON v.id = e.vendor_id
             WHERE e.building_id = $1
             ORDER BY e.period DESC, e.created_at DESC`,
            [buildingId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('List expenses error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.post('/api/buildings/:buildingId/expenses', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { buildingId } = req.params;
    const { category_id, amount, period, description, vendor_id: bodyVendorId } = req.body;
    const normalizedPeriod = normalizePeriod(period);
    const expenseAmount = Number(amount);
    const vendorId = bodyVendorId === '' || bodyVendorId === null || bodyVendorId === undefined
        ? null
        : Number(bodyVendorId);

    if (!category_id || !amount || !period) {
        return res.status(400).json({ error: 'category_id, amount, and period are required.' });
    }
    if (!normalizedPeriod) {
        return res.status(400).json({ error: 'Invalid period date.' });
    }
    if (!Number.isFinite(expenseAmount) || expenseAmount <= 0) {
        return res.status(400).json({ error: 'Amount must be a positive number.' });
    }
    if (vendorId !== null && (!Number.isInteger(vendorId) || vendorId <= 0)) {
        return res.status(400).json({ error: 'vendor_id must be a positive integer or empty.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const buildingCheck = await client.query('SELECT id FROM buildings WHERE id = $1', [buildingId]);
        if (buildingCheck.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Building not found.' });
        }

        if (vendorId) {
            const active = await client.query(
                'SELECT id FROM vendors WHERE id = $1 AND is_active = TRUE',
                [vendorId]
            );
            const serves = active.rows.length > 0 && await vendorServesBuilding(client, vendorId, buildingId);
            if (!serves) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Vendor not found for this building.' });
            }
        }

        const apartmentsResult = await client.query(
            'SELECT id, size_sqm FROM apartments WHERE building_id = $1 ORDER BY id',
            [buildingId]
        );
        if (apartmentsResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Add at least one apartment before recording an expense.' });
        }

        const expenseResult = await client.query(
            `INSERT INTO expenses (building_id, category_id, amount, period, description, created_by, vendor_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [
                buildingId,
                category_id,
                expenseAmount,
                normalizedPeriod,
                description || null,
                req.user.userId,
                vendorId
            ]
        );

        const shares = splitAmountBySize(expenseAmount, apartmentsResult.rows);
        const paymentRows = [];

        for (let i = 0; i < apartmentsResult.rows.length; i++) {
            const apartment = apartmentsResult.rows[i];
            const share = shares[i];
            const existing = await client.query(
                'SELECT id, amount_due, amount_paid FROM payments WHERE apartment_id = $1 AND period = $2',
                [apartment.id, normalizedPeriod]
            );

            if (existing.rows.length > 0) {
                const current = existing.rows[0];
                const newDue = Number(current.amount_due) + share;
                const status = paymentStatus(newDue, current.amount_paid);
                const updated = await client.query(
                    `UPDATE payments
                     SET amount_due = $1,
                         status = $2,
                         paid_at = CASE WHEN $5 THEN COALESCE(paid_at, NOW()) ELSE NULL END,
                         recorded_by = $3
                     WHERE id = $4
                     RETURNING *`,
                    [newDue, status, req.user.userId, current.id, status === 'paid']
                );
                paymentRows.push(updated.rows[0]);
            } else {
                const status = paymentStatus(share, 0);
                const inserted = await client.query(
                    `INSERT INTO payments (apartment_id, period, amount_due, amount_paid, status, recorded_by)
                     VALUES ($1, $2, $3, 0, $4, $5)
                     RETURNING *`,
                    [apartment.id, normalizedPeriod, share, status, req.user.userId]
                );
                paymentRows.push(inserted.rows[0]);
            }
        }

        await client.query('COMMIT');
        res.status(201).json({
            expense: expenseResult.rows[0],
            payments_created_or_updated: paymentRows.length,
            message: 'Expense saved and split across apartments by size.'
        });
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23503') {
            return res.status(400).json({ error: 'Invalid building or category.' });
        }
        console.error('Create expense error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    } finally {
        client.release();
    }
});

app.get('/api/buildings/:buildingId/payments', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { buildingId } = req.params;
    try {
        const result = await pool.query(
            `SELECT p.*, a.unit_label, u.username AS owner_username
             FROM payments p
             JOIN apartments a ON p.apartment_id = a.id
             LEFT JOIN users u ON a.owner_user_id = u.id
             WHERE a.building_id = $1
             ORDER BY p.period DESC, a.unit_label`,
            [buildingId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('List payments error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.put('/api/payments/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { id } = req.params;
    const amountPaid = Number(req.body.amount_paid);

    if (!Number.isFinite(amountPaid) || amountPaid < 0) {
        return res.status(400).json({ error: 'amount_paid must be a number 0 or greater.' });
    }

    try {
        const existing = await pool.query('SELECT * FROM payments WHERE id = $1', [id]);
        if (existing.rows.length === 0) {
            return res.status(404).json({ error: 'Payment not found.' });
        }

        const payment = existing.rows[0];
        const status = paymentStatus(payment.amount_due, amountPaid);
        const result = await pool.query(
            `UPDATE payments
             SET amount_paid = $1,
                 status = $2,
                 paid_at = CASE WHEN $5 THEN NOW() ELSE NULL END,
                 recorded_by = $3
             WHERE id = $4
             RETURNING *`,
            [amountPaid, status, req.user.userId, id, status === 'paid']
        );
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Update payment error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// =====================
// VENDORS (admin only)
// =====================

const VENDOR_CATEGORIES = [
    'Cleaning',
    'Plumber',
    'Electrician',
    'Mechanical/HVAC',
    'Elevator',
    'Gardening',
    'Security',
    'Pest control',
    'Painting',
    'General maintenance',
    'Other'
];

function normalizeOptionalText(value, maxLen) {
    if (value === undefined || value === null) return null;
    const text = String(value).trim();
    if (!text) return null;
    return maxLen ? text.slice(0, maxLen) : text;
}

function normalizeVendorWebsite(value) {
    const text = normalizeOptionalText(value, 255);
    if (!text) return null;
    if (/^https?:\/\//i.test(text)) return text;
    return `https://${text}`;
}

function parseVendorCostAmount(value) {
    if (value === undefined || value === null || value === '') return null;
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) return { error: 'Cost amount must be 0 or greater.' };
    return { value: Math.round(amount * 100) / 100 };
}

function parseBuildingIds(body) {
    // Prefer building_ids[]; empty array = all buildings.
    // Legacy building_id still accepted (null/'' = all, number = single).
    if (Object.prototype.hasOwnProperty.call(body, 'building_ids')) {
        if (!Array.isArray(body.building_ids)) {
            return { error: 'building_ids must be an array.' };
        }
        const ids = [...new Set(
            body.building_ids
                .map((id) => Number(id))
                .filter((id) => Number.isInteger(id) && id > 0)
        )];
        return { buildingIds: ids };
    }

    if (Object.prototype.hasOwnProperty.call(body, 'building_id')) {
        const raw = body.building_id;
        if (raw === '' || raw === null || raw === undefined) {
            return { buildingIds: [] };
        }
        const id = Number(raw);
        if (!Number.isInteger(id) || id <= 0) {
            return { error: 'building_id must be a positive integer or empty for all buildings.' };
        }
        return { buildingIds: [id] };
    }

    return { buildingIds: [] };
}

function parseVendorPayload(body) {
    const name = normalizeOptionalText(body.name, 150);
    const category = normalizeOptionalText(body.category, 50);
    const contactPerson = normalizeOptionalText(body.contact_person, 120);
    const phone = normalizeOptionalText(body.phone, 40);
    const emailRaw = normalizeOptionalText(body.email, 255);
    const website = normalizeVendorWebsite(body.website);
    const notes = normalizeOptionalText(body.notes, 4000);
    const costUnit = normalizeOptionalText(body.cost_unit, 50);
    const costNotes = normalizeOptionalText(body.cost_notes, 1000);
    const costParsed = parseVendorCostAmount(body.cost_amount);
    if (costParsed && costParsed.error) return { error: costParsed.error };
    const buildingsParsed = parseBuildingIds(body || {});
    if (buildingsParsed.error) return { error: buildingsParsed.error };
    const isActive = body.is_active === undefined ? true : Boolean(body.is_active);

    if (!name) return { error: 'Company/name is required.' };
    if (!category || !VENDOR_CATEGORIES.includes(category)) {
        return { error: 'A valid vendor category is required.' };
    }
    if (emailRaw && !isValidEmail(emailRaw)) {
        return { error: 'Email is not valid.' };
    }

    const buildingIds = buildingsParsed.buildingIds;
    return {
        data: {
            name,
            category,
            contact_person: contactPerson,
            phone,
            email: emailRaw ? emailRaw.toLowerCase() : null,
            website,
            notes,
            cost_amount: costParsed ? costParsed.value : null,
            cost_unit: costUnit,
            cost_notes: costNotes,
            building_ids: buildingIds,
            // Legacy single field: first building or null (= all)
            building_id: buildingIds.length ? buildingIds[0] : null,
            is_active: isActive
        }
    };
}

async function assertBuildingsExist(client, buildingIds) {
    if (!buildingIds.length) return;
    const found = await client.query(
        'SELECT id FROM buildings WHERE id = ANY($1::int[])',
        [buildingIds]
    );
    if (found.rows.length !== buildingIds.length) {
        const error = new Error('One or more buildings were not found.');
        error.statusCode = 400;
        throw error;
    }
}

async function setVendorBuildings(client, vendorId, buildingIds) {
    await client.query('DELETE FROM vendor_buildings WHERE vendor_id = $1', [vendorId]);
    if (!buildingIds.length) {
        // Empty = all buildings; keep legacy column null
        await client.query('UPDATE vendors SET building_id = NULL WHERE id = $1', [vendorId]);
        return;
    }
    await client.query(
        `INSERT INTO vendor_buildings (vendor_id, building_id)
         SELECT $1, UNNEST($2::int[])
         ON CONFLICT DO NOTHING`,
        [vendorId, buildingIds]
    );
    // Keep legacy building_id as first linked building for older clients
    await client.query(
        'UPDATE vendors SET building_id = $1 WHERE id = $2',
        [buildingIds[0], vendorId]
    );
}

async function fetchVendorRow(vendorId) {
    const result = await pool.query(
        `SELECT v.*,
                COALESCE(
                    json_agg(
                        json_build_object('id', b.id, 'name', b.name)
                        ORDER BY b.name
                    ) FILTER (WHERE b.id IS NOT NULL),
                    '[]'::json
                ) AS buildings,
                COALESCE(
                    array_agg(b.id ORDER BY b.name) FILTER (WHERE b.id IS NOT NULL),
                    '{}'::int[]
                ) AS building_ids
         FROM vendors v
         LEFT JOIN vendor_buildings vb ON vb.vendor_id = v.id
         LEFT JOIN buildings b ON b.id = vb.building_id
         WHERE v.id = $1
         GROUP BY v.id`,
        [vendorId]
    );
    if (!result.rows.length) return null;
    const row = result.rows[0];
    const buildings = Array.isArray(row.buildings) ? row.buildings : [];
    return {
        ...row,
        buildings,
        building_ids: buildings.map((b) => b.id),
        building_name: buildings.length
            ? buildings.map((b) => b.name).join(', ')
            : 'All buildings',
        // Legacy: null means all buildings
        building_id: buildings.length ? buildings[0].id : null
    };
}

async function vendorServesBuilding(clientOrPool, vendorId, buildingId) {
    const result = await clientOrPool.query(
        `SELECT
            EXISTS (SELECT 1 FROM vendors WHERE id = $1) AS vendor_exists,
            EXISTS (SELECT 1 FROM vendor_buildings WHERE vendor_id = $1) AS has_links,
            EXISTS (
                SELECT 1 FROM vendor_buildings
                WHERE vendor_id = $1 AND building_id = $2
            ) AS linked`,
        [vendorId, buildingId]
    );
    const row = result.rows[0];
    if (!row.vendor_exists) return false;
    // No links => serves all buildings
    return !row.has_links || row.linked;
}

app.get('/api/admin/vendors', verifyToken, authorizeRoles('admin'), async (req, res) => {
    try {
        const category = req.query.category ? String(req.query.category).trim() : '';
        const q = req.query.q ? String(req.query.q).trim() : '';
        const activeOnly = String(req.query.active || '') === '1';
        const buildingId = req.query.building_id ? Number(req.query.building_id) : null;

        const clauses = [];
        const params = [];

        if (category && VENDOR_CATEGORIES.includes(category)) {
            params.push(category);
            clauses.push(`v.category = $${params.length}`);
        }
        if (activeOnly) {
            clauses.push('v.is_active = TRUE');
        }
        if (Number.isInteger(buildingId) && buildingId > 0) {
            params.push(buildingId);
            clauses.push(`(
                NOT EXISTS (SELECT 1 FROM vendor_buildings vb0 WHERE vb0.vendor_id = v.id)
                OR EXISTS (
                    SELECT 1 FROM vendor_buildings vb1
                    WHERE vb1.vendor_id = v.id AND vb1.building_id = $${params.length}
                )
            )`);
        }
        if (q) {
            params.push(`%${q.toLowerCase()}%`);
            clauses.push(`(
                LOWER(v.name) LIKE $${params.length}
                OR LOWER(COALESCE(v.contact_person, '')) LIKE $${params.length}
                OR LOWER(COALESCE(v.email, '')) LIKE $${params.length}
                OR LOWER(COALESCE(v.phone, '')) LIKE $${params.length}
                OR LOWER(COALESCE(v.notes, '')) LIKE $${params.length}
            )`);
        }

        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const result = await pool.query(
            `SELECT v.*,
                    COALESCE(
                        json_agg(
                            json_build_object('id', b.id, 'name', b.name)
                            ORDER BY b.name
                        ) FILTER (WHERE b.id IS NOT NULL),
                        '[]'::json
                    ) AS buildings
             FROM vendors v
             LEFT JOIN vendor_buildings vb ON vb.vendor_id = v.id
             LEFT JOIN buildings b ON b.id = vb.building_id
             ${where}
             GROUP BY v.id
             ORDER BY v.category ASC, LOWER(v.name) ASC`,
            params
        );

        const data = result.rows.map((row) => {
            const buildings = Array.isArray(row.buildings) ? row.buildings : [];
            return {
                ...row,
                buildings,
                building_ids: buildings.map((b) => b.id),
                building_name: buildings.length
                    ? buildings.map((b) => b.name).join(', ')
                    : 'All buildings',
                building_id: buildings.length ? buildings[0].id : null
            };
        });
        res.json({ categories: VENDOR_CATEGORIES, data });
    } catch (err) {
        console.error('List vendors error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.post('/api/admin/vendors', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const parsed = parseVendorPayload(req.body || {});
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const v = parsed.data;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await assertBuildingsExist(client, v.building_ids);

        const result = await client.query(
            `INSERT INTO vendors (
                name, category, contact_person, phone, email, website, notes,
                cost_amount, cost_unit, cost_notes, building_id, is_active
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
             RETURNING *`,
            [
                v.name, v.category, v.contact_person, v.phone, v.email, v.website,
                v.notes, v.cost_amount, v.cost_unit, v.cost_notes,
                v.building_ids.length ? v.building_ids[0] : null,
                v.is_active
            ]
        );

        await setVendorBuildings(client, result.rows[0].id, v.building_ids);
        await client.query('COMMIT');

        const full = await fetchVendorRow(result.rows[0].id);
        res.status(201).json(full);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Create vendor error:', err.message);
        res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Database server error.' });
    } finally {
        client.release();
    }
});

app.put('/api/admin/vendors/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Valid vendor id is required.' });
    }

    const parsed = parseVendorPayload(req.body || {});
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const v = parsed.data;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await assertBuildingsExist(client, v.building_ids);

        const result = await client.query(
            `UPDATE vendors SET
                name = $1,
                category = $2,
                contact_person = $3,
                phone = $4,
                email = $5,
                website = $6,
                notes = $7,
                cost_amount = $8,
                cost_unit = $9,
                cost_notes = $10,
                building_id = $11,
                is_active = $12,
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $13
             RETURNING *`,
            [
                v.name, v.category, v.contact_person, v.phone, v.email, v.website,
                v.notes, v.cost_amount, v.cost_unit, v.cost_notes,
                v.building_ids.length ? v.building_ids[0] : null,
                v.is_active, id
            ]
        );

        if (result.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Vendor not found.' });
        }

        await setVendorBuildings(client, id, v.building_ids);
        await client.query('COMMIT');

        const full = await fetchVendorRow(id);
        res.json(full);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Update vendor error:', err.message);
        res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Database server error.' });
    } finally {
        client.release();
    }
});

app.delete('/api/admin/vendors/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Valid vendor id is required.' });
    }

    try {
        const result = await pool.query('DELETE FROM vendors WHERE id = $1 RETURNING id, name', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Vendor not found.' });
        }
        res.json({ message: `Vendor "${result.rows[0].name}" deleted.`, id: result.rows[0].id });
    } catch (err) {
        console.error('Delete vendor error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.put('/api/expenses/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Valid expense id is required.' });
    }

    const vendorIdRaw = req.body.vendor_id;
    const vendorId = vendorIdRaw === '' || vendorIdRaw === null || vendorIdRaw === undefined
        ? null
        : Number(vendorIdRaw);
    if (vendorId !== null && (!Number.isInteger(vendorId) || vendorId <= 0)) {
        return res.status(400).json({ error: 'vendor_id must be a positive integer or empty.' });
    }

    try {
        const existing = await pool.query('SELECT * FROM expenses WHERE id = $1', [id]);
        if (existing.rows.length === 0) {
            return res.status(404).json({ error: 'Expense not found.' });
        }

        if (vendorId) {
            const serves = await vendorServesBuilding(pool, vendorId, existing.rows[0].building_id);
            if (!serves) {
                return res.status(400).json({ error: 'Vendor not found for this building.' });
            }
        }

        const result = await pool.query(
            `UPDATE expenses SET vendor_id = $1
             WHERE id = $2
             RETURNING *`,
            [vendorId, id]
        );

        const full = await pool.query(
            `SELECT e.*, c.name AS category_name,
                    v.name AS vendor_name, v.category AS vendor_category
             FROM expenses e
             JOIN expense_categories c ON e.category_id = c.id
             LEFT JOIN vendors v ON v.id = e.vendor_id
             WHERE e.id = $1`,
            [result.rows[0].id]
        );
        res.json(full.rows[0]);
    } catch (err) {
        console.error('Update expense error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

// =====================
// VENDOR VOTES
// =====================

async function userBelongsToBuilding(userId, buildingId) {
    const result = await pool.query(
        `SELECT 1 FROM apartments WHERE owner_user_id = $1 AND building_id = $2 LIMIT 1`,
        [userId, buildingId]
    );
    return result.rows.length > 0;
}

async function fetchVoteBundle(voteId, { includeBallots = false, currentUserId = null } = {}) {
    const voteResult = await pool.query(
        `SELECT vv.*, b.name AS building_name, e.description AS expense_description, e.amount AS expense_amount
         FROM vendor_votes vv
         JOIN buildings b ON b.id = vv.building_id
         LEFT JOIN expenses e ON e.id = vv.expense_id
         WHERE vv.id = $1`,
        [voteId]
    );
    if (voteResult.rows.length === 0) return null;
    const vote = voteResult.rows[0];

    const optionsResult = await pool.query(
        `SELECT o.*,
                v.name AS vendor_name,
                v.category AS vendor_category,
                COALESCE(counts.vote_count, 0)::int AS vote_count
         FROM vendor_vote_options o
         LEFT JOIN vendors v ON v.id = o.vendor_id
         LEFT JOIN (
            SELECT option_id, COUNT(*)::int AS vote_count
            FROM vendor_vote_ballots
            WHERE vote_id = $1
            GROUP BY option_id
         ) counts ON counts.option_id = o.id
         WHERE o.vote_id = $1
         ORDER BY o.sort_order ASC, o.id ASC`,
        [voteId]
    );

    let myOptionId = null;
    if (currentUserId) {
        const mine = await pool.query(
            'SELECT option_id FROM vendor_vote_ballots WHERE vote_id = $1 AND user_id = $2',
            [voteId, currentUserId]
        );
        myOptionId = mine.rows[0]?.option_id || null;
    }

    let ballots = undefined;
    if (includeBallots) {
        const ballotsResult = await pool.query(
            `SELECT vb.user_id, u.username, u.full_name, vb.option_id, vb.updated_at
             FROM vendor_vote_ballots vb
             JOIN users u ON u.id = vb.user_id
             WHERE vb.vote_id = $1
             ORDER BY vb.updated_at DESC`,
            [voteId]
        );
        ballots = ballotsResult.rows;
    }

    const totalVotes = optionsResult.rows.reduce((sum, row) => sum + Number(row.vote_count || 0), 0);
    return {
        ...vote,
        options: optionsResult.rows,
        total_votes: totalVotes,
        my_option_id: myOptionId,
        ballots
    };
}

app.get('/api/admin/votes', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const buildingId = req.query.building_id ? Number(req.query.building_id) : null;
    try {
        const params = [];
        let where = '';
        if (buildingId) {
            params.push(buildingId);
            where = `WHERE vv.building_id = $1`;
        }
        const result = await pool.query(
            `SELECT vv.*, b.name AS building_name,
                    (SELECT COUNT(*)::int FROM vendor_vote_ballots vb WHERE vb.vote_id = vv.id) AS total_votes,
                    (SELECT COUNT(*)::int FROM vendor_vote_options vo WHERE vo.vote_id = vv.id) AS option_count
             FROM vendor_votes vv
             JOIN buildings b ON b.id = vv.building_id
             ${where}
             ORDER BY vv.created_at DESC`,
            params
        );
        res.json(result.rows);
    } catch (err) {
        console.error('List votes error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.get('/api/admin/votes/:id', verifyToken, authorizeRoles('admin'), async (req, res) => {
    try {
        const vote = await fetchVoteBundle(Number(req.params.id), { includeBallots: true });
        if (!vote) return res.status(404).json({ error: 'Vote not found.' });
        res.json(vote);
    } catch (err) {
        console.error('Get vote error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    }
});

app.post('/api/admin/votes', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const title = normalizeOptionalText(req.body.title, 200);
    const category = normalizeOptionalText(req.body.category, 50);
    const buildingId = Number(req.body.building_id);
    const expenseIdRaw = req.body.expense_id;
    const expenseId = expenseIdRaw === '' || expenseIdRaw === null || expenseIdRaw === undefined
        ? null
        : Number(expenseIdRaw);
    const deadlineRaw = normalizeOptionalText(req.body.deadline, 40);
    const deadline = deadlineRaw ? new Date(deadlineRaw) : null;
    const options = Array.isArray(req.body.options) ? req.body.options : [];

    if (!title) return res.status(400).json({ error: 'Title is required.' });
    if (!Number.isInteger(buildingId) || buildingId <= 0) {
        return res.status(400).json({ error: 'building_id is required.' });
    }
    if (deadlineRaw && Number.isNaN(deadline.getTime())) {
        return res.status(400).json({ error: 'Invalid deadline.' });
    }
    if (options.length < 2) {
        return res.status(400).json({ error: 'Add at least two vendor options.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const building = await client.query('SELECT id FROM buildings WHERE id = $1', [buildingId]);
        if (building.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Building not found.' });
        }

        if (expenseId) {
            const expense = await client.query(
                'SELECT id FROM expenses WHERE id = $1 AND building_id = $2',
                [expenseId, buildingId]
            );
            if (expense.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Expense not found in this building.' });
            }
        }

        const voteInsert = await client.query(
            `INSERT INTO vendor_votes (building_id, expense_id, title, category, deadline, created_by)
             VALUES ($1,$2,$3,$4,$5,$6)
             RETURNING *`,
            [buildingId, expenseId, title, category, deadline, req.user.userId]
        );
        const voteId = voteInsert.rows[0].id;

        for (let i = 0; i < options.length; i++) {
            const opt = options[i];
            const vendorId = Number(opt.vendor_id);
            if (!Number.isInteger(vendorId) || vendorId <= 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Each option needs a vendor_id.' });
            }
            const serves = await vendorServesBuilding(client, vendorId, buildingId);
            if (!serves) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Vendor ${vendorId} is not available for this building.` });
            }
            const vendor = await client.query(
                `SELECT id, name, cost_amount, cost_unit, cost_notes
                 FROM vendors WHERE id = $1`,
                [vendorId]
            );
            if (vendor.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Vendor ${vendorId} is not available for this building.` });
            }

            const costParsed = parseVendorCostAmount(
                opt.cost_amount !== undefined && opt.cost_amount !== null && opt.cost_amount !== ''
                    ? opt.cost_amount
                    : vendor.rows[0].cost_amount
            );
            if (costParsed && costParsed.error) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: costParsed.error });
            }

            await client.query(
                `INSERT INTO vendor_vote_options (
                    vote_id, vendor_id, label, cost_amount, cost_unit, cost_notes, sort_order
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                [
                    voteId,
                    vendorId,
                    normalizeOptionalText(opt.label, 150) || vendor.rows[0].name,
                    costParsed ? costParsed.value : null,
                    normalizeOptionalText(opt.cost_unit, 50) || vendor.rows[0].cost_unit,
                    normalizeOptionalText(opt.cost_notes, 1000) || vendor.rows[0].cost_notes,
                    i
                ]
            );
        }

        await client.query('COMMIT');
        const vote = await fetchVoteBundle(voteId, { includeBallots: true });
        res.status(201).json(vote);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Create vote error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    } finally {
        client.release();
    }
});

app.put('/api/admin/votes/:id/close', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const voteId = Number(req.params.id);
    const winningOptionId = req.body.winning_option_id === '' || req.body.winning_option_id == null
        ? null
        : Number(req.body.winning_option_id);
    const assignToExpense = Boolean(req.body.assign_to_expense);

    if (!Number.isInteger(voteId) || voteId <= 0) {
        return res.status(400).json({ error: 'Valid vote id is required.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const voteResult = await client.query('SELECT * FROM vendor_votes WHERE id = $1 FOR UPDATE', [voteId]);
        if (voteResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Vote not found.' });
        }
        const vote = voteResult.rows[0];
        if (vote.status === 'closed') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vote is already closed.' });
        }

        let winningVendorId = null;
        if (winningOptionId) {
            const option = await client.query(
                'SELECT * FROM vendor_vote_options WHERE id = $1 AND vote_id = $2',
                [winningOptionId, voteId]
            );
            if (option.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Winning option not found on this vote.' });
            }
            winningVendorId = option.rows[0].vendor_id;

            if (assignToExpense && vote.expense_id && winningVendorId) {
                await client.query(
                    `UPDATE expenses
                     SET vendor_id = $1,
                         amount = COALESCE($2, amount)
                     WHERE id = $3`,
                    [winningVendorId, option.rows[0].cost_amount, vote.expense_id]
                );
            }
        }

        await client.query(
            `UPDATE vendor_votes
             SET status = 'closed',
                 winning_option_id = $1,
                 closed_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [winningOptionId, voteId]
        );

        await client.query('COMMIT');
        const closed = await fetchVoteBundle(voteId, { includeBallots: true });
        res.json(closed);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Close vote error:', err.message);
        res.status(500).json({ error: 'Database server error.' });
    } finally {
        client.release();
    }
});

// Start the server and hold the port open
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server is running on http://localhost:${PORT}`);
});
