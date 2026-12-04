const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const pool = require('./db');
require('dotenv').config();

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
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: "Username and password are required." });
    }
    if (password.length < 8) {
        return res.status(400).json({ error: "Password must be at least 8 characters." });
    }
    try {
        // Check if the username already exists
        const userCheck = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
        if (userCheck.rows.length > 0) {
            return res.status(400).json({ error: "Username is already taken." });
        }

        // Salt and Hash the password using Bcrypt
        const salt = await bcrypt.genSalt(10);
        const hashed_password = await bcrypt.hash(password, salt);

        // Insert user into PostgreSQL
        await pool.query(
            'INSERT INTO users (username, password_hash) VALUES ($1, $2)',
            [username, hashed_password]
        );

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
        // Look up the user by username
       const result = await pool.query('SELECT id, username, password_hash, role FROM users WHERE username = $1', [username]);

        if (result.rows.length === 0) {
            return res.status(400).json({ error: "Invalid username or password" });
}
        const user = result.rows[0];

        // 🔍 DIAGNOSTIC LOGS: Let's see what is actually inside these variables
       // console.log("--- DIAGNOSTIC START ---");
       // console.log("Plain-text password received:", password);
      //  console.log("Full User object from DB:", user);
       // console.log("Extracted password_hash property:", user ? user.password_hash : "No user object");
       // console.log("--- DIAGNOSTIC END ---");

        // Compare the submitted plain-text password against the database hash
        const isMatch = await bcrypt.compare(password, user.password_hash);
        if (!isMatch) {
            return res.status(400).json({ error: "Invalid username or password." });
        }

        // Issue a JSON Web Token (JWT) stateless session
        const token = jwt.sign(
            { userId: user.id, username: user.username ,role: user.role},
            process.env.JWT_SECRET,
            { expiresIn: '1h' }
        );

        res.json({ message: "Login successful!", token });
    } catch (err) {
    console.error("DATABASE CRASH ERROR:", err.message);
        res.status(500).json({ error: "Database server error." });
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

        // 1. Get the resident's apartment and checking this month's payment status
        const paymentQuery = `
            SELECT p.amount_due, p.amount_paid, p.status 
            FROM payments p
            JOIN apartments a ON p.apartment_id = a.id
            WHERE a.owner_user_id = $1 AND p.period = $2
            LIMIT 1;
        `;
        const paymentCheck = await pool.query(paymentQuery, [userId, currentPeriod]);

        let paidThisMonth = false;
        let expensesAmount = "€0.00";

        if (paymentCheck.rows.length > 0) {
            const record = paymentCheck.rows[0];
            expensesAmount = `€${record.amount_due}`;
            paidThisMonth = (record.status === 'paid');
        }

        // 2. Fetch recent building announcements/messages for the user's building
        const newsQuery = `
            SELECT m.content as text, to_char(m.created_at, 'Month DD, YYYY') as date, u.username as title
            FROM messages m
            JOIN users u ON m.user_id = u.id
            JOIN apartments a ON m.building_id = a.building_id
            WHERE a.owner_user_id = $1
            ORDER BY m.created_at DESC
            LIMIT 5;
        `;
        const newsCheck = await pool.query(newsQuery, [userId]);

        // Default layout response if the building's bulletin board is empty
        const newsFeed = newsCheck.rows.length > 0 ? newsCheck.rows : [
            { title: "Building Management", date: "System Notice", text: "No announcements posted for your building yet." }
        ];

        res.json({
            paidThisMonth,
            expensesAmount,
            news: newsFeed
        });
    } catch (err) {
        console.error("Home View Query Failure:", err.message);
        res.status(500).json({ error: "Failed to load dynamic database metrics." });
    }
});

// --- 6. CATEGORICAL TABS ENDPOINT ROUTER ---
app.get('/api/portal/:category', verifyToken, async (req, res) => {
    const { category } = req.params;
    const userId = req.user.userId;

    try {
        // PERSONAL DETAILS TAB
        if (category === 'personal') {
            const profileQuery = `
                SELECT u.username, u.role, a.unit_label, b.name as building_name, a.size_sqm
                FROM users u
                LEFT JOIN apartments a ON a.owner_user_id = u.id
                LEFT JOIN buildings b ON a.building_id = b.id
                WHERE u.id = $1;
            `;
            const profileCheck = await pool.query(profileQuery, [userId]);
            
            if (profileCheck.rows.length === 0) return res.status(404).json({ error: "No profile data." });
            
            const prof = profileCheck.rows[0];
            return res.json({
                data: {
                    username: prof.username,
                    role: prof.role,
                    unit: prof.unit_label || "No Unit Assigned",
                    building: prof.building_name || "N/A",
                    size: prof.size_sqm ? `${prof.size_sqm} m²` : "N/A"
                }
            });
        }

        // EXPENSES TAB (Shows full history of tracking logs for their unit)
        if (category === 'expenses') {
            const expensesQuery = `
                SELECT to_char(p.period, 'Month YYYY') as item, concat('€', p.amount_due) as amount, p.status
                FROM payments p
                JOIN apartments a ON p.apartment_id = a.id
                WHERE a.owner_user_id = $1
                ORDER BY p.period DESC;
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

app.post('/api/buildings', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { name, address } = req.body;
 
    if (!name) {
        return res.status(400).json({ error: "Building name is required." });
    }
 
    try {
        const result = await pool.query(
            'INSERT INTO buildings (name, address) VALUES ($1, $2) RETURNING *',
            [name, address || null]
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
        const result = await pool.query('SELECT * FROM buildings ORDER BY name');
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
    const { name, address } = req.body;
 
    if (!name) {
        return res.status(400).json({ error: "Building name is required." });
    }
 
    try {
        const result = await pool.query(
            'UPDATE buildings SET name = $1, address = $2 WHERE id = $3 RETURNING *',
            [name, address || null, id]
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

app.post('/api/buildings/:buildingId/apartments', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { buildingId } = req.params;
    const { unit_label, size_sqm } = req.body;
 
    if (!unit_label || !size_sqm) {
        return res.status(400).json({ error: "unit_label and size_sqm are required." });
    }
 
    if (isNaN(size_sqm) || size_sqm <= 0) {
        return res.status(400).json({ error: "size_sqm must be a positive number." });
    }
 
    try {
        const result = await pool.query(
            'INSERT INTO apartments (building_id, unit_label, size_sqm) VALUES ($1, $2, $3) RETURNING *',
            [buildingId, unit_label, size_sqm]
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
 
    try {
        const result = await pool.query(
            'UPDATE apartments SET unit_label = $1, size_sqm = $2 WHERE id = $3 RETURNING *',
            [unit_label, size_sqm, id]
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
 // Assign a registered user as the owner of an apartment (admin only)
app.put('/api/apartments/:apartmentId/assign-owner', verifyToken, authorizeRoles('admin'), async (req, res) => {
    const { apartmentId } = req.params;
    const { username } = req.body;
 
    if (!username) {
        return res.status(400).json({ error: "username is required." });
    }
 
    try {
        const userResult = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
        if (userResult.rows.length === 0) {
            return res.status(404).json({ error: "No registered user with that username." });
        }
        const userId = userResult.rows[0].id;
 
        const result = await pool.query(
            'UPDATE apartments SET owner_user_id = $1 WHERE id = $2 RETURNING *',
            [userId, apartmentId]
        );
 
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Apartment not found." });
        }
 
        res.json(result.rows[0]);
    } catch (err) {
        console.error("Assign owner error:", err.message);
        res.status(500).json({ error: "Database server error." });
    }
});


// Start the server and hold the port open
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server is running on http://localhost:${PORT}`);
});