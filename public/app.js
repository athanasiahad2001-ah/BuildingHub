// Global State
// authMode: login | register | forgot | reset
let authMode = 'login';
let currentView = 'home';
let selectedBuildingId = null;
let selectedBuildingName = null;
let assignApartmentId = null;
let assignApartmentLabel = null;
let editingApartmentId = null;
let editingBuildingId = null;
let editingUserId = null;
let resetUserId = null;
let emailUserId = null;
let pendingResetToken = null;

const BUILDING_FACILITY_LABELS = {
    elevator: 'Elevator',
    shared_rooftop: 'Shared rooftop',
    visitor_parking: 'Visitor parking',
    garden: 'Garden',
    pool: 'Pool',
    gym: 'Gym',
    lobby: 'Lobby',
    laundry: 'Laundry',
    playground: 'Playground',
    security: 'Security'
};

// UI Elements
const formTitle = document.getElementById('form-title');
const authForm = document.getElementById('auth-form');
const submitBtn = document.getElementById('submit-btn');
const toggleLink = document.getElementById('toggle-link');
const toggleMessage = document.getElementById('toggle-message');
const authMessage = document.getElementById('auth-message');
const authScreen = document.getElementById('auth-screen');
const dashboardScreen = document.getElementById('dashboard-screen');
const userNameDisplay = document.getElementById('user-name-display');
const userRoleDisplay = document.getElementById('user-role-display');
const userAvatar = document.getElementById('user-avatar');
const logoutBtn = document.getElementById('logout-btn');
const pageContent = document.getElementById('page-content');
const pageTitle = document.getElementById('page-title');
const sidebarNav = document.getElementById('sidebar-nav');
const topbarActions = document.getElementById('topbar-actions');

// --- API Helper ---
function getToken() {
    return localStorage.getItem('authToken');
}

async function apiFetch(url, options = {}) {
    const token = getToken();
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const response = await fetch(url, { ...options, headers });
    const contentType = response.headers.get('content-type');
    if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Server error. Check backend logs.');
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request failed.');
    return data;
}

function decodeJwtPayload(token) {
    try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(
            atob(base64).split('').map(c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
        );
        return JSON.parse(jsonPayload);
    } catch (e) {
        return {};
    }
}

function showLoading() {
    pageContent.innerHTML = `
        <div class="loading"><div class="spinner"></div> Loading...</div>
    `;
}

function openModal(id) {
    document.getElementById(id)?.classList.add('open');
}

function closeModal(id) {
    document.getElementById(id)?.classList.remove('open');
}

// --- Auth ---
const usernameInput = document.getElementById('username');
const passwordInput = document.getElementById('password');
const emailInput = document.getElementById('email');
const confirmPasswordInput = document.getElementById('confirm-password');
const usernameGroup = document.getElementById('username-group');
const emailGroup = document.getElementById('email-group');
const passwordGroup = document.getElementById('password-group');
const confirmPasswordGroup = document.getElementById('confirm-password-group');
const usernameLabel = document.getElementById('username-label');
const forgotRow = document.getElementById('forgot-row');
const forgotLink = document.getElementById('forgot-link');

function clearMessages() {
    if (authMessage) {
        authMessage.innerText = '';
        authMessage.className = '';
        authMessage.style.display = 'none';
    }
}

function showMessage(text, isSuccess) {
    if (authMessage) {
        authMessage.innerText = text;
        authMessage.className = isSuccess ? 'msg-success' : 'msg-error';
        authMessage.style.display = 'block';
    }
}

function setAuthMode(mode) {
    authMode = mode;
    clearMessages();
    if (authForm) authForm.reset();

    const show = (el, on) => { if (el) el.style.display = on ? '' : 'none'; };

    if (mode === 'login') {
        formTitle.innerText = 'Sign In';
        submitBtn.innerText = 'Sign In';
        usernameLabel.innerText = 'Username';
        usernameInput.placeholder = 'Enter your username';
        usernameInput.required = true;
        passwordInput.required = true;
        show(usernameGroup, true);
        show(emailGroup, false);
        show(passwordGroup, true);
        show(confirmPasswordGroup, false);
        show(forgotRow, true);
        toggleMessage.innerHTML = `Don't have an account? <span id="toggle-link">Register here</span>`;
    } else if (mode === 'register') {
        formTitle.innerText = 'Register';
        submitBtn.innerText = 'Register';
        usernameLabel.innerText = 'Username';
        usernameInput.placeholder = 'Choose a username';
        usernameInput.required = true;
        passwordInput.required = true;
        show(usernameGroup, true);
        show(emailGroup, true);
        show(passwordGroup, true);
        show(confirmPasswordGroup, false);
        show(forgotRow, false);
        toggleMessage.innerHTML = `Already have an account? <span id="toggle-link">Login here</span>`;
    } else if (mode === 'forgot') {
        formTitle.innerText = 'Forgot Password';
        submitBtn.innerText = 'Send Reset Link';
        usernameLabel.innerText = 'Username or email';
        usernameInput.placeholder = 'Enter username or email';
        usernameInput.required = true;
        passwordInput.required = false;
        show(usernameGroup, true);
        show(emailGroup, false);
        show(passwordGroup, false);
        show(confirmPasswordGroup, false);
        show(forgotRow, false);
        toggleMessage.innerHTML = `<span id="toggle-link">Back to Sign In</span>`;
    } else if (mode === 'reset') {
        formTitle.innerText = 'Set New Password';
        submitBtn.innerText = 'Update Password';
        usernameInput.required = false;
        passwordInput.required = true;
        confirmPasswordInput.required = true;
        show(usernameGroup, false);
        show(emailGroup, false);
        show(passwordGroup, true);
        show(confirmPasswordGroup, true);
        show(forgotRow, false);
        toggleMessage.innerHTML = `<span id="toggle-link">Back to Sign In</span>`;
    }

    document.getElementById('toggle-link')?.addEventListener('click', () => {
        setAuthMode(mode === 'login' ? 'register' : 'login');
    });
}

if (toggleLink) {
    toggleLink.addEventListener('click', () => setAuthMode(authMode === 'login' ? 'register' : 'login'));
}
if (forgotLink) {
    forgotLink.addEventListener('click', () => setAuthMode('forgot'));
}

authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearMessages();

    try {
        if (authMode === 'login' || authMode === 'register') {
            const username = usernameInput.value.trim();
            const password = passwordInput.value;
            const email = emailInput?.value.trim() || '';
            const endpoint = authMode === 'login' ? '/api/login' : '/api/register';
            const body = authMode === 'login'
                ? { username, password }
                : { username, password, email: email || undefined };

            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Server processing error.');

            if (authMode === 'login') {
                showMessage('Login successful! Syncing session...', true);
                localStorage.setItem('authToken', data.token);
                setTimeout(() => window.location.reload(), 800);
            } else {
                showMessage('Registration successful! You can sign in now.', true);
                setTimeout(() => setAuthMode('login'), 1500);
            }
            authForm.reset();
            return;
        }

        if (authMode === 'forgot') {
            const usernameOrEmail = usernameInput.value.trim();
            const response = await fetch('/api/forgot-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ usernameOrEmail })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Request failed.');

            let msg = data.message || 'If an account matches, check your email.';
            if (data.devResetLink) {
                msg += ' (Dev link ready — open it to set a new password.)';
                pendingResetToken = new URL(data.devResetLink, window.location.origin).searchParams.get('resetToken');
                setTimeout(() => {
                    if (pendingResetToken) {
                        history.replaceState({}, '', `/?resetToken=${pendingResetToken}`);
                        setAuthMode('reset');
                        showMessage('Enter your new password below.', true);
                    }
                }, 900);
            }
            showMessage(msg, true);
            return;
        }

        if (authMode === 'reset') {
            const newPassword = passwordInput.value;
            const confirmPassword = confirmPasswordInput.value;
            if (newPassword !== confirmPassword) {
                throw new Error('Passwords do not match.');
            }
            const token = pendingResetToken || new URLSearchParams(window.location.search).get('resetToken');
            if (!token) throw new Error('Missing reset token. Request a new link.');

            const response = await fetch('/api/reset-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token, newPassword })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Reset failed.');

            pendingResetToken = null;
            history.replaceState({}, '', '/');
            showMessage(data.message || 'Password updated.', true);
            setTimeout(() => setAuthMode('login'), 1200);
        }
    } catch (err) {
        showMessage(err.message, false);
    }
});

// Open reset form if URL has ?resetToken=
(function initResetFromUrl() {
    const token = new URLSearchParams(window.location.search).get('resetToken');
    if (token) {
        pendingResetToken = token;
        setAuthMode('reset');
    }
})();

document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.togglePassword);
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.classList.toggle('is-visible', !showing);
        btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
        btn.title = showing ? 'Show password' : 'Hide password';
    });
});

// --- Sidebar ---
function renderSidebarToolbar(userRole) {
    if (!sidebarNav) return;

    const ownerCategories = [
        { id: 'home', label: 'Home Feed', icon: '🏠' },
        { id: 'community', label: 'Community', icon: '💬' },
        { id: 'expenses', label: 'Expenses', icon: '💰' },
        { id: 'personal', label: 'Personal Details', icon: '👤' },
        { id: 'news', label: 'Important News', icon: '📰' },
        { id: 'payments', label: 'Payments', icon: '💳' }
    ];

    const adminCategories = [
        { id: 'admin-home', label: 'Admin Dashboard', icon: '📊' },
        { id: 'admin-buildings', label: 'Buildings', icon: '🏢' },
        { id: 'admin-users', label: 'Users', icon: '👥' }
    ];

    const categories = userRole === 'admin' ? adminCategories : ownerCategories;
    sidebarNav.innerHTML = `<div class="sidebar-section-label">${userRole === 'admin' ? 'Admin' : 'Portal Nav'}</div>`;

    categories.forEach(cat => {
        const item = document.createElement('a');
        item.className = `nav-item ${currentView === cat.id ? 'active' : ''}`;
        item.dataset.view = cat.id;
        item.href = '#';
        item.innerHTML = `<span>${cat.icon}</span> <span>${cat.label}</span>`;
        item.addEventListener('click', (e) => {
            e.preventDefault();
            currentView = cat.id;
            document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
            item.classList.add('active');
            switchDashboardView(userRole);
        });
        sidebarNav.appendChild(item);
    });
}

// --- Owner Views ---
async function renderOwnerHome() {
    pageTitle.innerText = 'Home Dashboard';
    topbarActions.innerHTML = '';
    const data = await apiFetch('/api/portal/home');
    const apartments = Array.isArray(data.apartments) ? data.apartments : [];
    const payments = Array.isArray(data.paymentsThisMonth) ? data.paymentsThisMonth : [];

    const statusBadge = data.paidThisMonth
        ? `<span class="badge badge-green">✅ Paid</span>`
        : `<span class="badge badge-red">⚠️ Unpaid</span>`;

    const statusNotice = data.paidThisMonth
        ? `<p style="color:var(--grey-600);font-size:14px;margin-top:10px;">All of your units are settled for this month.</p>`
        : `<p style="color:var(--red);font-weight:600;font-size:14px;margin-top:10px;">Outstanding across units: ${data.expensesAmount}</p>`;

    const aptSummary = apartments.length
        ? apartments.map((apt) => `<div style="font-size:13px;margin:4px 0;">${escapeHtml(apt.building_name)} · <strong>${escapeHtml(apt.unit_label)}</strong></div>`).join('')
        : `<p style="color:var(--grey-400);font-size:13px;margin:0;">No apartment assigned yet.</p>`;

    const paymentRows = payments.length
        ? payments.map((p) => {
            const badge = p.status === 'paid' ? 'badge-green' : p.status === 'partial' ? 'badge-amber' : 'badge-red';
            return `<tr>
                <td>${escapeHtml(p.building_name)} · ${escapeHtml(p.unit_label)}</td>
                <td>€${Number(p.amount_due).toFixed(2)}</td>
                <td><span class="badge ${badge}">${escapeHtml(p.status)}</span></td>
            </tr>`;
        }).join('')
        : `<tr><td colspan="3" style="text-align:center;color:var(--grey-400);">No payments this month</td></tr>`;

    let newsHtml = '';
    (data.news || []).forEach(item => {
        newsHtml += `
            <div style="margin-bottom:16px;padding-bottom:14px;border-bottom:1px solid var(--grey-100);">
                <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
                    <strong style="color:var(--navy);font-size:14px;">${item.title}</strong>
                    <span style="font-size:11px;color:var(--grey-400);">${item.date}</span>
                </div>
                <p style="color:var(--grey-600);font-size:13px;margin:0;">${item.text}</p>
            </div>`;
    });
    if (!newsHtml) newsHtml = '<p style="color:var(--grey-400);font-size:13px;">No updates yet.</p>';

    const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    pageContent.innerHTML = `
        <div class="stats-grid">
            <div class="stat-card">
                <div class="stat-icon blue">📅</div>
                <div class="stat-info">
                    <div class="stat-value" style="font-size:14px;">${today}</div>
                    <div class="stat-label">Today</div>
                </div>
            </div>
            <div class="stat-card">
                <div class="stat-icon ${data.paidThisMonth ? 'green' : 'red'}">${data.paidThisMonth ? '✅' : '⌛'}</div>
                <div class="stat-info">
                    <div class="stat-value" style="font-size:16px;">${data.paidThisMonth ? 'Cleared' : data.expensesAmount}</div>
                    <div class="stat-label">${apartments.length || 0} unit(s)</div>
                </div>
            </div>
        </div>
        <div style="display:grid;grid-template-columns:2fr 1fr;gap:24px;margin-bottom:24px;">
            <div class="card">
                <div class="card-header"><span class="card-title">Latest Building Updates</span></div>
                <div class="card-body">${newsHtml}</div>
            </div>
            <div class="card">
                <div class="card-header"><span class="card-title">Payment Status</span></div>
                <div class="card-body" style="text-align:center;">${statusBadge}${statusNotice}</div>
            </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;">
            <div class="card">
                <div class="card-header"><span class="card-title">Your apartments</span></div>
                <div class="card-body">${aptSummary}</div>
            </div>
            <div class="card">
                <div class="card-header"><span class="card-title">This month by unit</span></div>
                <div class="card-body table-wrap">
                    <table>
                        <thead><tr><th>Unit</th><th>Due</th><th>Status</th></tr></thead>
                        <tbody>${paymentRows}</tbody>
                    </table>
                </div>
            </div>
        </div>`;
}

async function renderOwnerPersonal() {
    pageTitle.innerText = 'Personal Details';
    topbarActions.innerHTML = '';
    const result = await apiFetch('/api/portal/personal');
    const d = result.data;
    const apartments = Array.isArray(d.apartments) ? d.apartments : [];
    const outdoorMap = { none: 'None', balcony: 'Balcony', terrace: 'Terrace' };
    const roofMap = { none: 'None', shared: 'Shared', private: 'Private' };

    const apartmentCards = apartments.length
        ? apartments.map((apt) => `
            <div class="card" style="margin-bottom:16px;">
                <div class="card-header"><span class="card-title">${escapeHtml(apt.building)} · ${escapeHtml(apt.unit)}</span></div>
                <div class="card-body" style="display:flex;flex-direction:column;gap:8px;">
                    <p><strong>Address:</strong> ${escapeHtml(apt.address || 'N/A')}</p>
                    <p><strong>Size:</strong> ${escapeHtml(apt.size)}</p>
                    <p><strong>Floor:</strong> ${escapeHtml(apt.floor || '—')}</p>
                    <p><strong>Bedrooms / Bathrooms:</strong> ${apt.bedrooms ?? '—'} / ${apt.bathrooms ?? '—'}</p>
                    <p><strong>Balcony / Terrace:</strong> ${escapeHtml(outdoorMap[apt.outdoor_space] || '—')}</p>
                    <p><strong>Parking:</strong> ${escapeHtml(apt.parking_space || '—')}</p>
                    <p><strong>Storage:</strong> ${escapeHtml(apt.storage_unit || '—')}</p>
                    <p><strong>Roof access:</strong> ${escapeHtml(roofMap[apt.roof_access] || '—')}</p>
                    <p><strong>Notes:</strong> ${escapeHtml(apt.notes || '—')}</p>
                </div>
            </div>`).join('')
        : `<p class="empty-state">No apartment assigned yet.</p>`;

    pageContent.innerHTML = `
        <div class="card" style="max-width:700px;margin-bottom:16px;">
            <div class="card-header"><span class="card-title">Your Profile</span></div>
            <div class="card-body" style="display:flex;flex-direction:column;gap:12px;">
                <p><strong>Username:</strong> ${escapeHtml(d.username)}</p>
                <p><strong>Full name:</strong> ${escapeHtml(d.full_name || '—')}</p>
                <p><strong>Phone:</strong> ${escapeHtml(d.phone || '—')}</p>
                <p><strong>Role:</strong> <span class="badge badge-grey">${escapeHtml(d.role)}</span></p>
                <div class="form-group" style="margin-top:8px;">
                    <label for="profile-email">Email (for password resets)</label>
                    <input type="email" id="profile-email" value="${escapeHtml(d.email || '')}" placeholder="you@example.com">
                </div>
                <button class="btn btn-primary btn-sm" id="btn-save-profile-email" style="align-self:flex-start;">Save Email</button>
            </div>
        </div>
        <h3 style="margin:0 0 12px;font-size:16px;color:var(--navy);">Your apartments (${apartments.length})</h3>
        ${apartmentCards}`;

    document.getElementById('btn-save-profile-email')?.addEventListener('click', async () => {
        const email = document.getElementById('profile-email').value.trim();
        try {
            await apiFetch('/api/portal/email', {
                method: 'PUT',
                body: JSON.stringify({ email: email || null })
            });
            alert('Email saved.');
        } catch (err) {
            alert(err.message);
        }
    });
}

let assignOwnerUsersCache = null;

function userInitials(user) {
    const name = (user.full_name || '').trim();
    if (name) {
        const parts = name.split(/\s+/).filter(Boolean);
        if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
        return name.slice(0, 2).toUpperCase();
    }
    return String(user.username || '?').slice(0, 2).toUpperCase();
}

function apartmentCountForUser(user) {
    if (Array.isArray(user.apartments)) return user.apartments.length;
    if (Number.isFinite(Number(user.apartment_count))) return Number(user.apartment_count);
    return 0;
}

async function loadAssignOwnerUsers() {
    if (Array.isArray(assignOwnerUsersCache)) return assignOwnerUsersCache;
    const users = await apiFetch('/api/admin/users');
    // Prefer residents; still include admins so management accounts can be assigned if needed
    assignOwnerUsersCache = [...users].sort((a, b) => {
        if (a.role !== b.role) return a.role === 'user' ? -1 : 1;
        return String(a.username).localeCompare(String(b.username));
    });
    return assignOwnerUsersCache;
}

function setSelectedAssignOwner(username, userId) {
    const usernameInput = document.getElementById('select-owner-user');
    const userIdInput = document.getElementById('select-owner-user-id');
    if (usernameInput) usernameInput.value = username || '';
    if (userIdInput) userIdInput.value = userId ? String(userId) : '';

    const list = document.getElementById('assign-owner-user-list');
    if (!list) return;
    list.querySelectorAll('.user-picker-row').forEach((row) => {
        const selected = username && row.dataset.username === username;
        row.classList.toggle('is-selected', selected);
        row.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
}

function filterAssignOwnerOptions() {
    const list = document.getElementById('assign-owner-user-list');
    const search = (document.getElementById('input-owner-search')?.value || '').trim().toLowerCase();
    if (!list) return;

    const rows = [...list.querySelectorAll('.user-picker-row')];
    if (!rows.length) return;

    let visible = 0;
    rows.forEach((row) => {
        const hay = (row.dataset.search || '').toLowerCase();
        const match = !search || hay.includes(search);
        row.hidden = !match;
        if (match) visible += 1;
    });

    let emptyEl = list.querySelector('.user-picker-empty[data-filter-empty="1"]');
    if (visible === 0) {
        if (!emptyEl) {
            emptyEl = document.createElement('div');
            emptyEl.className = 'user-picker-empty';
            emptyEl.dataset.filterEmpty = '1';
            emptyEl.innerHTML = `<strong>No matches</strong>Try a different name, username, or email.`;
            list.appendChild(emptyEl);
        }
        emptyEl.hidden = false;
    } else if (emptyEl) {
        emptyEl.hidden = true;
    }
}

function renderAssignOwnerRow(user, isSelected) {
    const fullName = (user.full_name || '').trim();
    const email = (user.email || '').trim();
    const aptCount = apartmentCountForUser(user);
    const displayName = fullName || user.username;
    const usernameLine = fullName ? `@${user.username}` : '';
    const searchBits = [user.username, user.full_name, user.email, user.role].filter(Boolean).join(' ');
    const chips = [
        user.role === 'admin' ? `<span class="user-picker-chip role-admin">Admin</span>` : '',
        aptCount > 0 ? `<span class="user-picker-chip">${aptCount} apt${aptCount === 1 ? '' : 's'}</span>` : `<span class="user-picker-chip">No apts</span>`
    ].filter(Boolean).join('');

    return `
        <button type="button"
            class="user-picker-row${isSelected ? ' is-selected' : ''}"
            role="option"
            aria-selected="${isSelected ? 'true' : 'false'}"
            data-username="${escapeHtml(user.username)}"
            data-user-id="${user.id}"
            data-search="${escapeHtml(searchBits)}">
            <span class="user-picker-avatar" aria-hidden="true">${escapeHtml(userInitials(user))}</span>
            <span class="user-picker-meta">
                <span class="user-picker-name">${escapeHtml(displayName)}${usernameLine ? ` <span style="font-weight:500;color:var(--grey-400);">${escapeHtml(usernameLine)}</span>` : ''}</span>
                <span class="user-picker-email">${escapeHtml(email || 'No email on file')}</span>
                <span class="user-picker-chips">${chips}</span>
            </span>
            <span class="user-picker-check" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                    <path d="M5 12l5 5L20 7" stroke-linecap="round" stroke-linejoin="round"></path>
                </svg>
            </span>
        </button>`;
}

async function fillAssignOwnerSelect(currentUsername = '') {
    const list = document.getElementById('assign-owner-user-list');
    const searchInput = document.getElementById('input-owner-search');
    if (!list) return;
    if (searchInput) searchInput.value = '';
    setSelectedAssignOwner('', null);
    list.innerHTML = `<div class="user-picker-loading">Loading users…</div>`;
    try {
        const users = await loadAssignOwnerUsers();
        if (!users.length) {
            list.innerHTML = `<div class="user-picker-empty"><strong>No registered users</strong>Create a user account first, then assign them here.</div>`;
            return;
        }

        const selected = users.find(
            (u) => currentUsername && String(u.username).toLowerCase() === String(currentUsername).toLowerCase()
        );
        list.innerHTML = users
            .map((u) => renderAssignOwnerRow(
                u,
                selected ? String(u.id) === String(selected.id) : false
            ))
            .join('');

        if (selected) setSelectedAssignOwner(selected.username, selected.id);

        list.querySelectorAll('.user-picker-row').forEach((row) => {
            row.addEventListener('click', () => {
                setSelectedAssignOwner(row.dataset.username, Number(row.dataset.userId) || null);
            });
        });

        filterAssignOwnerOptions();
    } catch (err) {
        list.innerHTML = `<div class="user-picker-empty"><strong>Couldn’t load users</strong>${escapeHtml(err.message)}</div>`;
    }
}

async function fillEditUserApartments(user) {
    const wrap = document.getElementById('edit-user-apartments');
    if (!wrap) return;
    wrap.innerHTML = `<div class="loading"><div class="spinner"></div> Loading apartments...</div>`;
    try {
        const apartments = await apiFetch('/api/admin/apartments');
        const assigned = new Set((user.apartments || []).map((apt) => String(apt.id)));
        if (!apartments.length) {
            wrap.innerHTML = `<p style="font-size:13px;color:var(--grey-400);margin:0;">No apartments exist yet.</p>`;
            return;
        }
        wrap.innerHTML = apartments.map((apt) => {
            const ownedByOther = Boolean(apt.owner_username) && !assigned.has(String(apt.id));
            const ownerNote = apt.owner_username
                ? (assigned.has(String(apt.id)) ? ' (currently assigned)' : ` (now: ${escapeHtml(apt.owner_username)})`)
                : ' (unassigned)';
            return `
                <label style="display:flex;align-items:flex-start;gap:8px;margin:0 0 8px;font-weight:400;cursor:pointer;">
                    <input type="checkbox" value="${apt.id}" data-user-apartment="${apt.id}" ${assigned.has(String(apt.id)) ? 'checked' : ''}>
                    <span>
                        <strong>${escapeHtml(apt.building_name)}</strong> · ${escapeHtml(apt.unit_label)}
                        <span style="color:var(--grey-400);font-size:12px;">${ownerNote}</span>
                        ${ownedByOther ? '<div style="font-size:11px;color:var(--amber-dark);">Selecting this will move it to this user.</div>' : ''}
                    </span>
                </label>`;
        }).join('');
    } catch (err) {
        wrap.innerHTML = `<p style="color:#991b1b;font-size:13px;margin:0;">${escapeHtml(err.message)}</p>`;
    }
}

function formatUserApartments(apartments) {
    const list = Array.isArray(apartments) ? apartments : [];
    if (!list.length) return '<span class="badge badge-amber">No apartment</span>';
    return list
        .map((apt) => `<div style="font-size:12px;margin:2px 0;">${escapeHtml(apt.building_name || '—')} · <strong>${escapeHtml(apt.unit_label || '—')}</strong></div>`)
        .join('');
}

async function renderAdminUsers() {
    pageTitle.innerText = 'Users';
    topbarActions.innerHTML = '';
    showLoading();
    const users = await apiFetch('/api/admin/users');
    const currentUserId = String(decodeJwtPayload(getToken() || '').userId || '');
    const rows = users.map((u) => `
        <tr>
            <td>
                <strong>${escapeHtml(u.username)}</strong>
                ${u.full_name ? `<div style="font-size:11px;color:var(--grey-400);">${escapeHtml(u.full_name)}</div>` : ''}
            </td>
            <td>
                ${u.email ? escapeHtml(u.email) : '<span class="badge badge-amber">No email</span>'}
                ${u.phone ? `<div style="font-size:11px;color:var(--grey-400);">${escapeHtml(u.phone)}</div>` : ''}
            </td>
            <td><span class="badge badge-grey">${escapeHtml(u.role)}</span></td>
            <td>${formatUserApartments(u.apartments)}</td>
            <td class="action-cell">
                <button class="btn btn-primary btn-sm btn-edit-user" data-id="${u.id}">Edit</button>
                <button class="btn btn-ghost btn-sm btn-set-email" data-id="${u.id}" data-username="${escapeHtml(u.username)}" data-email="${escapeHtml(u.email || '')}">Email</button>
                <button class="btn btn-ghost btn-sm btn-reset-pw" data-id="${u.id}" data-username="${escapeHtml(u.username)}">Reset Password</button>
                <button class="btn btn-danger btn-sm btn-delete-user" data-id="${u.id}" data-username="${escapeHtml(u.username)}" ${String(u.id) === currentUserId ? 'disabled title="You cannot delete yourself"' : ''}>Delete</button>
            </td>
        </tr>`).join('');

    pageContent.innerHTML = `
        <div class="card">
            <div class="card-header"><span class="card-title">Registered Users (${users.length})</span></div>
            <div class="card-body" style="padding:0; overflow-x:auto;">
                <table>
                    <thead>
                        <tr>
                            <th>Username</th>
                            <th>Email / Phone</th>
                            <th>Role</th>
                            <th>Apartment</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows || '<tr><td colspan="5" style="text-align:center;color:var(--grey-400);">No users yet</td></tr>'}
                    </tbody>
                </table>
            </div>
        </div>`;

    document.querySelectorAll('.btn-edit-user').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const user = users.find((item) => String(item.id) === String(btn.dataset.id));
            if (!user) return;
            editingUserId = user.id;
            document.getElementById('input-edit-user-username').value = user.username || '';
            document.getElementById('input-edit-user-fullname').value = user.full_name || '';
            document.getElementById('input-edit-user-email').value = user.email || '';
            document.getElementById('input-edit-user-phone').value = user.phone || '';
            document.getElementById('input-edit-user-role').value = user.role || 'user';
            await fillEditUserApartments(user);
            openModal('modal-edit-user');
        });
    });

    document.querySelectorAll('.btn-reset-pw').forEach((btn) => {
        btn.addEventListener('click', () => {
            resetUserId = btn.dataset.id;
            document.getElementById('reset-user-label').innerText = btn.dataset.username;
            document.getElementById('input-admin-new-password').value = '';
            openModal('modal-reset-user-password');
        });
    });

    document.querySelectorAll('.btn-set-email').forEach((btn) => {
        btn.addEventListener('click', () => {
            emailUserId = btn.dataset.id;
            document.getElementById('email-user-label').innerText = btn.dataset.username;
            document.getElementById('input-admin-user-email').value = btn.dataset.email || '';
            openModal('modal-edit-user-email');
        });
    });

    document.querySelectorAll('.btn-delete-user').forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (btn.disabled) return;
            const username = btn.dataset.username;
            const confirmed = confirm(
                `Delete user "${username}"?\n\n` +
                `This will:\n` +
                `• Unassign any apartments they own\n` +
                `• Remove their community messages\n` +
                `• Keep expense/payment history (creator/recorder cleared)\n` +
                `• Remove password reset tokens\n\n` +
                `Passwords are never shown. This cannot be undone.`
            );
            if (!confirmed) return;
            try {
                const result = await apiFetch(`/api/admin/users/${btn.dataset.id}`, { method: 'DELETE' });
                assignOwnerUsersCache = null;
                alert(result.message || 'User deleted.');
                renderAdminUsers();
            } catch (err) {
                alert(err.message);
            }
        });
    });
}

async function renderOwnerExpenses() {
    pageTitle.innerText = 'Property Expenses';
    topbarActions.innerHTML = `
        <select id="filter-year" class="btn btn-ghost btn-sm" style="padding:6px 10px;">
            ${[2024, 2025, 2026, 2027].map(y => `<option value="${y}" ${y === new Date().getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}
        </select>
        <select id="filter-month" class="btn btn-ghost btn-sm" style="padding:6px 10px;">
            <option value="">All months</option>
            ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m,i) =>
                `<option value="${i+1}" ${i+1 === new Date().getMonth()+1 ? 'selected' : ''}>${m}</option>`
            ).join('')}
        </select>
        <button class="btn btn-primary btn-sm" id="btn-filter-expenses">Filter</button>`;

    await loadExpenseList();

    document.getElementById('btn-filter-expenses')?.addEventListener('click', loadExpenseList);
}

async function loadExpenseList() {
    const year = document.getElementById('filter-year')?.value;
    const month = document.getElementById('filter-month')?.value;
    let url = '/api/portal/expenses?';
    if (year) url += `year=${year}&`;
    if (month) url += `month=${month}`;

    const result = await apiFetch(url);
    let listHtml = '';
    if (result.data?.length) {
        result.data.forEach(row => {
            const unitLabel = row.building_name && row.unit_label
                ? `${row.building_name} · ${row.unit_label}`
                : (row.unit_label || '');
            listHtml += `
                <div style="display:flex;justify-content:space-between;gap:12px;padding:12px;border-bottom:1px solid var(--grey-100);">
                    <div>
                        <div style="font-size:14px;">${escapeHtml(row.item)}</div>
                        ${unitLabel ? `<div style="font-size:12px;color:var(--grey-400);">${escapeHtml(unitLabel)}</div>` : ''}
                    </div>
                    <div style="text-align:right;">
                        <strong>${escapeHtml(row.amount)}</strong>
                        ${row.status ? `<div><span class="badge ${row.status === 'paid' ? 'badge-green' : row.status === 'partial' ? 'badge-amber' : 'badge-red'}">${escapeHtml(row.status)}</span></div>` : ''}
                    </div>
                </div>`;
        });
    } else {
        listHtml = '<p class="empty-state">No expenses found for this period.</p>';
    }

    const existing = document.getElementById('expense-list');
    if (existing) {
        existing.innerHTML = listHtml;
    } else {
        pageContent.innerHTML = `
            <div class="card" style="max-width:700px;">
                <div class="card-header"><span class="card-title">${result.buildingName || 'Building'} — Your Share</span></div>
                <div class="card-body" id="expense-list" style="padding:8px;">${listHtml}</div>
            </div>`;
    }
}

async function renderOwnerPayments() {
    pageTitle.innerText = 'My Payments';
    topbarActions.innerHTML = '';
    const result = await apiFetch('/api/portal/payments');

    let listHtml = '';
    if (result.data?.length) {
        listHtml = `<table><thead><tr><th>Period</th><th>Due</th><th>Paid</th><th>Status</th></tr></thead><tbody>`;
        result.data.forEach(row => {
            const badge = row.status === 'paid' ? 'badge-green' : row.status === 'partial' ? 'badge-amber' : 'badge-red';
            listHtml += `<tr>
                <td>${row.item}</td><td>${row.amount}</td><td>${row.paid}</td>
                <td><span class="badge ${badge}">${row.status}</span></td>
            </tr>`;
        });
        listHtml += '</tbody></table>';
    } else {
        listHtml = '<p class="empty-state">No payment records yet.</p>';
    }

    pageContent.innerHTML = `
        <div class="card">
            <div class="card-header"><span class="card-title">Payment History</span></div>
            <div class="card-body table-wrap">${listHtml}</div>
        </div>`;
}

async function renderOwnerNews() {
    pageTitle.innerText = 'Important News';
    topbarActions.innerHTML = '';
    const result = await apiFetch('/api/portal/news');

    let html = '';
    (result.data || []).forEach(item => {
        html += `
            <div style="padding:16px;border-bottom:1px solid var(--grey-100);">
                <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
                    <strong>${item.title}</strong>
                    <span style="font-size:12px;color:var(--grey-400);">${item.date}</span>
                </div>
                <p style="font-size:13px;color:var(--grey-600);margin:0;">${item.text}</p>
            </div>`;
    });
    if (!html) html = '<p class="empty-state">No announcements yet.</p>';

    pageContent.innerHTML = `
        <div class="card" style="max-width:700px;">
            <div class="card-header"><span class="card-title">Building Announcements & Maintenance</span></div>
            <div class="card-body" style="padding:0;">${html}</div>
        </div>`;
}

async function renderCommunity(buildingId) {
    pageTitle.innerText = 'Community Board';
    const result = await apiFetch('/api/portal/community');
    const bid = buildingId || result.buildingId;

    if (!bid) {
        pageContent.innerHTML = `<p class="empty-state">No building assigned. Contact your admin.</p>`;
        return;
    }

    let messagesHtml = '';
    (result.data || []).forEach(msg => {
        const time = new Date(msg.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        messagesHtml += `
            <div style="padding:12px 16px;border-bottom:1px solid var(--grey-100);">
                <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
                    <strong style="font-size:13px;color:var(--navy);">${msg.username}</strong>
                    <span style="font-size:11px;color:var(--grey-400);">${time}</span>
                </div>
                <p style="font-size:14px;margin:0;color:var(--grey-800);">${escapeHtml(msg.content)}</p>
            </div>`;
    });
    if (!messagesHtml) messagesHtml = '<p style="padding:20px;color:var(--grey-400);text-align:center;">No messages yet. Start the conversation!</p>';

    pageContent.innerHTML = `
        <div class="card" style="max-width:700px;">
            <div class="card-header">
                <span class="card-title">${result.buildingName || 'Building'} Community</span>
            </div>
            <div id="messages-list" style="max-height:400px;overflow-y:auto;">${messagesHtml}</div>
            <div class="card-body" style="border-top:1px solid var(--grey-100);">
                <div class="form-group" style="margin-bottom:10px;">
                    <textarea id="new-message" rows="2" placeholder="Write a message to your neighbors..." style="resize:vertical;"></textarea>
                </div>
                <button class="btn btn-primary btn-sm" id="btn-send-message">Send Message</button>
            </div>
        </div>`;

    document.getElementById('btn-send-message').addEventListener('click', async () => {
        const content = document.getElementById('new-message').value.trim();
        if (!content) return;
        try {
            await apiFetch(`/api/buildings/${bid}/messages`, {
                method: 'POST',
                body: JSON.stringify({ content })
            });
            document.getElementById('new-message').value = '';
            await renderCommunity(bid);
        } catch (err) {
            alert(err.message);
        }
    });
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// --- Admin Views ---
let adminHomeList = 'buildings';

async function renderAdminHome() {
    pageTitle.innerText = 'Admin Dashboard';
    topbarActions.innerHTML = '';
    const data = await apiFetch('/api/portal/home');
    const s = data.stats || {};
    const buildings = s.buildings ?? 0;
    const apartments = s.apartments ?? 0;
    const residents = s.residents ?? 0;
    const monthExpenses = Number(s.month_expenses ?? 0);

    pageContent.innerHTML = `
        <div class="stats-grid">
            <div class="stat-card is-clickable ${adminHomeList === 'buildings' ? 'is-active' : ''}" data-admin-list="buildings">
                <div class="stat-icon blue">🏢</div>
                <div class="stat-info">
                    <div class="stat-value">${buildings}</div>
                    <div class="stat-label">Buildings</div>
                    <div class="stat-hint">View list</div>
                </div>
            </div>
            <div class="stat-card is-clickable ${adminHomeList === 'apartments' ? 'is-active' : ''}" data-admin-list="apartments">
                <div class="stat-icon amber">🚪</div>
                <div class="stat-info">
                    <div class="stat-value">${apartments}</div>
                    <div class="stat-label">Apartments</div>
                    <div class="stat-hint">View list</div>
                </div>
            </div>
            <div class="stat-card is-clickable ${adminHomeList === 'residents' ? 'is-active' : ''}" data-admin-list="residents">
                <div class="stat-icon green">👥</div>
                <div class="stat-info">
                    <div class="stat-value">${residents}</div>
                    <div class="stat-label">Residents</div>
                    <div class="stat-hint">View list</div>
                </div>
            </div>
            <div class="stat-card">
                <div class="stat-icon red">💰</div>
                <div class="stat-info">
                    <div class="stat-value">€${monthExpenses.toFixed(2)}</div>
                    <div class="stat-label">This Month</div>
                </div>
            </div>
        </div>
        <div class="card" style="margin-bottom:24px;">
            <div class="card-header">
                <span class="card-title" id="admin-list-title">Loading…</span>
                <button class="btn btn-ghost btn-sm" id="goto-buildings">Open Buildings</button>
            </div>
            <div class="card-body table-wrap" id="admin-list-body">
                <div class="loading"><div class="spinner"></div> Loading...</div>
            </div>
        </div>
        <div class="card">
            <div class="card-header"><span class="card-title">Quick Start</span></div>
            <div class="card-body">
                <p style="font-size:14px;color:var(--grey-600);margin-bottom:12px;">Click a count above to see the full list. Manage buildings, apartments, owners, expenses, and payments from Buildings.</p>
                <button class="btn btn-primary btn-sm" id="goto-buildings-secondary">Go to Buildings</button>
            </div>
        </div>`;

    const goBuildings = () => {
        currentView = 'admin-buildings';
        document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
        document.querySelector('.nav-item[data-view="admin-buildings"]')?.classList.add('active');
        switchDashboardView('admin');
    };
    document.getElementById('goto-buildings')?.addEventListener('click', goBuildings);
    document.getElementById('goto-buildings-secondary')?.addEventListener('click', goBuildings);

    document.querySelectorAll('[data-admin-list]').forEach((card) => {
        card.addEventListener('click', () => {
            adminHomeList = card.dataset.adminList;
            document.querySelectorAll('[data-admin-list]').forEach((el) => {
                el.classList.toggle('is-active', el.dataset.adminList === adminHomeList);
            });
            loadAdminHomeList(adminHomeList);
        });
    });

    await loadAdminHomeList(adminHomeList);
}

async function loadAdminHomeList(listType) {
    const titleEl = document.getElementById('admin-list-title');
    const bodyEl = document.getElementById('admin-list-body');
    if (!titleEl || !bodyEl) return;

    bodyEl.innerHTML = `<div class="loading"><div class="spinner"></div> Loading...</div>`;

    try {
        if (listType === 'buildings') {
            titleEl.innerText = 'Buildings';
            const buildings = await apiFetch('/api/buildings');
            titleEl.innerText = `Buildings (${buildings.length})`;
            if (!buildings.length) {
                bodyEl.innerHTML = `<p class="empty-state" style="padding:16px;">No buildings yet.</p>`;
                return;
            }
            bodyEl.innerHTML = `
                <table>
                    <thead><tr><th>Name</th><th>Address</th><th></th></tr></thead>
                    <tbody>
                        ${buildings.map((b) => `
                            <tr>
                                <td><strong>${escapeHtml(b.name)}</strong></td>
                                <td>${escapeHtml(b.address || '—')}</td>
                                <td class="action-cell">
                                    <button class="btn btn-primary btn-sm btn-open-building" data-id="${b.id}" data-name="${escapeHtml(b.name)}">Manage</button>
                                </td>
                            </tr>`).join('')}
                    </tbody>
                </table>`;
            bodyEl.querySelectorAll('.btn-open-building').forEach((btn) => {
                btn.addEventListener('click', () => {
                    selectedBuildingId = parseInt(btn.dataset.id, 10);
                    selectedBuildingName = btn.dataset.name;
                    currentView = 'admin-buildings';
                    document.querySelectorAll('.nav-item').forEach((el) => el.classList.remove('active'));
                    document.querySelector('.nav-item[data-view="admin-buildings"]')?.classList.add('active');
                    switchDashboardView('admin');
                });
            });
            return;
        }

        if (listType === 'apartments') {
            titleEl.innerText = 'Apartments';
            const apartments = await apiFetch('/api/admin/apartments');
            titleEl.innerText = `Apartments (${apartments.length})`;
            if (!apartments.length) {
                bodyEl.innerHTML = `<p class="empty-state" style="padding:16px;">No apartments yet.</p>`;
                return;
            }
            bodyEl.innerHTML = `
                <table>
                    <thead><tr><th>Unit</th><th>Building</th><th>Size</th><th>Owner</th><th></th></tr></thead>
                    <tbody>
                        ${apartments.map((a) => `
                            <tr>
                                <td><strong>${escapeHtml(a.unit_label)}</strong></td>
                                <td>${escapeHtml(a.building_name)}${a.building_address ? `<div style="font-size:11px;color:var(--grey-400);">${escapeHtml(a.building_address)}</div>` : ''}</td>
                                <td>${a.size_sqm} m²</td>
                                <td>${a.owner_username ? escapeHtml(a.owner_username) : '<span class="badge badge-amber">Unassigned</span>'}</td>
                                <td class="action-cell">
                                    <button class="btn btn-ghost btn-sm btn-open-building" data-id="${a.building_id}" data-name="${escapeHtml(a.building_name)}">Open building</button>
                                </td>
                            </tr>`).join('')}
                    </tbody>
                </table>`;
            bodyEl.querySelectorAll('.btn-open-building').forEach((btn) => {
                btn.addEventListener('click', () => {
                    selectedBuildingId = parseInt(btn.dataset.id, 10);
                    selectedBuildingName = btn.dataset.name;
                    currentView = 'admin-buildings';
                    document.querySelectorAll('.nav-item').forEach((el) => el.classList.remove('active'));
                    document.querySelector('.nav-item[data-view="admin-buildings"]')?.classList.add('active');
                    switchDashboardView('admin');
                });
            });
            return;
        }

        titleEl.innerText = 'Residents';
        const users = await apiFetch('/api/admin/users');
        const residents = users.filter((u) => u.role === 'user');
        titleEl.innerText = `Residents (${residents.length})`;
        if (!residents.length) {
            bodyEl.innerHTML = `<p class="empty-state" style="padding:16px;">No residents yet.</p>`;
            return;
        }
        bodyEl.innerHTML = `
            <table>
                <thead><tr><th>Username</th><th>Email</th><th>Role</th><th>Apartment</th></tr></thead>
                <tbody>
                    ${residents.map((u) => `
                        <tr>
                            <td><strong>${escapeHtml(u.username)}</strong></td>
                            <td>${u.email ? escapeHtml(u.email) : '<span class="badge badge-amber">No email</span>'}</td>
                            <td><span class="badge badge-grey">${escapeHtml(u.role)}</span></td>
                            <td>${formatUserApartments(u.apartments)}</td>
                        </tr>`).join('')}
                </tbody>
            </table>`;
    } catch (err) {
        bodyEl.innerHTML = `
            <div style="padding:16px;color:#991b1b;">
                <strong>Could not load list</strong>
                <p style="margin:4px 0 0;font-size:13px;">${escapeHtml(err.message)}</p>
            </div>`;
    }
}

async function renderAdminBuildings() {
    pageTitle.innerText = selectedBuildingId ? selectedBuildingName : 'Buildings';
    topbarActions.innerHTML = selectedBuildingId
        ? `<button class="btn btn-ghost btn-sm" id="btn-back-buildings">← All Buildings</button>`
        : `<button class="btn btn-primary btn-sm" id="btn-new-building">+ Add Building</button>`;

    if (selectedBuildingId) {
        await renderBuildingDetail(selectedBuildingId);
    } else {
        await renderBuildingsList();
    }

    document.getElementById('btn-new-building')?.addEventListener('click', () => openBuildingModal());
    document.getElementById('btn-back-buildings')?.addEventListener('click', () => {
        selectedBuildingId = null;
        selectedBuildingName = null;
        renderAdminBuildings();
    });
}

function flatsAddedLabel(added, total) {
    return total == null
        ? `${added} ${added === 1 ? 'flat' : 'flats'} added`
        : `${added} of ${total} flats added`;
}

function formatFacilities(list) {
    if (!Array.isArray(list) || !list.length) return 'None listed';
    return list.map((key) => BUILDING_FACILITY_LABELS[key] || key).join(', ');
}

function ensureBuildingFacilityCheckboxes() {
    const wrap = document.getElementById('building-facilities');
    if (!wrap || wrap.dataset.ready === '1') return;
    wrap.innerHTML = Object.entries(BUILDING_FACILITY_LABELS).map(([key, label]) => `
        <label>
            <input type="checkbox" value="${key}" data-facility="${key}">
            <span>${label}</span>
        </label>`).join('');
    wrap.dataset.ready = '1';
}

function clearBuildingForm() {
    ensureBuildingFacilityCheckboxes();
    document.getElementById('input-building-name').value = '';
    document.getElementById('input-building-address').value = '';
    document.getElementById('input-building-postal').value = '';
    document.getElementById('input-building-contact').value = '';
    document.getElementById('input-building-notes').value = '';
    document.getElementById('input-building-total-flats').value = '';
    document.getElementById('input-building-total-parking').value = '';
    document.getElementById('input-building-total-storage').value = '';
    document.querySelectorAll('#building-facilities input[type="checkbox"]').forEach((box) => {
        box.checked = false;
    });
}

function fillBuildingForm(building) {
    ensureBuildingFacilityCheckboxes();
    document.getElementById('input-building-name').value = building.name || '';
    document.getElementById('input-building-address').value = building.address || '';
    document.getElementById('input-building-postal').value = building.postal_code || '';
    document.getElementById('input-building-contact').value = building.management_contact || '';
    document.getElementById('input-building-notes').value = building.notes || '';
    document.getElementById('input-building-total-flats').value = building.total_flats ?? '';
    document.getElementById('input-building-total-parking').value = building.total_parking_spaces ?? '';
    document.getElementById('input-building-total-storage').value = building.total_storage_units ?? '';
    const selected = new Set(Array.isArray(building.shared_facilities) ? building.shared_facilities : []);
    document.querySelectorAll('#building-facilities input[type="checkbox"]').forEach((box) => {
        box.checked = selected.has(box.value);
    });
}

function readBuildingForm() {
    const flats = document.getElementById('input-building-total-flats');
    const parking = document.getElementById('input-building-total-parking');
    const storage = document.getElementById('input-building-total-storage');
    return {
        name: document.getElementById('input-building-name').value.trim(),
        address: document.getElementById('input-building-address').value.trim(),
        postal_code: document.getElementById('input-building-postal').value.trim(),
        management_contact: document.getElementById('input-building-contact').value.trim(),
        notes: document.getElementById('input-building-notes').value.trim(),
        total_flats: flats.value === '' ? null : flats.valueAsNumber,
        total_parking_spaces: parking.value === '' ? null : parking.valueAsNumber,
        total_storage_units: storage.value === '' ? null : storage.valueAsNumber,
        shared_facilities: [...document.querySelectorAll('#building-facilities input[type="checkbox"]:checked')].map((box) => box.value)
    };
}

function openBuildingModal(building = null) {
    ensureBuildingFacilityCheckboxes();
    if (building) {
        editingBuildingId = building.id;
        fillBuildingForm(building);
        document.getElementById('building-modal-title').innerText = 'Edit Building';
        document.getElementById('btn-save-building').innerText = 'Save Changes';
    } else {
        editingBuildingId = null;
        clearBuildingForm();
        document.getElementById('building-modal-title').innerText = 'Add New Building';
        document.getElementById('btn-save-building').innerText = 'Create Building';
    }
    openModal('modal-create-building');
}

async function renderBuildingsList() {
    const buildings = await apiFetch('/api/buildings');

    if (!buildings.length) {
        pageContent.innerHTML = `
            <div class="empty-state">
                <h3>No buildings yet</h3>
                <p>Create your first building to get started.</p>
                <button class="btn btn-primary" style="margin-top:16px;" id="btn-new-building-empty">+ Add Building</button>
            </div>`;
        document.getElementById('btn-new-building-empty')?.addEventListener('click', () => openBuildingModal());
        return;
    }

    let html = '<div class="buildings-grid">';
    buildings.forEach(b => {
        html += `
            <div class="building-card" data-id="${b.id}" data-name="${escapeHtml(b.name)}">
                <div class="building-card-header">
                    <div class="building-card-icon">🏢</div>
                    <h3>${escapeHtml(b.name)}</h3>
                    <p>${escapeHtml(b.address || 'No address')}${b.postal_code ? `, ${escapeHtml(b.postal_code)}` : ''}</p>
                    <p>${flatsAddedLabel(b.flats_added, b.total_flats)}</p>
                    <p>Parking: ${b.total_parking_spaces ?? '—'} · Storage: ${b.total_storage_units ?? '—'}</p>
                    <p style="font-size:12px;">Facilities: ${escapeHtml(formatFacilities(b.shared_facilities))}</p>
                    ${b.management_contact ? `<p style="font-size:12px;">Contact: ${escapeHtml(b.management_contact)}</p>` : ''}
                </div>
                <div class="building-card-footer">
                    <button class="btn btn-primary btn-sm btn-manage" data-id="${b.id}" data-name="${escapeHtml(b.name)}">Manage</button>
                    <button class="btn btn-ghost btn-sm btn-edit-building" data-id="${b.id}">Edit</button>
                    <button class="btn btn-danger btn-sm btn-delete-building" data-id="${b.id}">Delete</button>
                </div>
            </div>`;
    });
    html += '</div>';
    pageContent.innerHTML = html;

    document.querySelectorAll('.btn-manage').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            selectedBuildingId = parseInt(btn.dataset.id);
            selectedBuildingName = btn.dataset.name;
            renderAdminBuildings();
        });
    });

    document.querySelectorAll('.btn-edit-building').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const building = buildings.find((item) => String(item.id) === String(btn.dataset.id));
            if (building) openBuildingModal(building);
        });
    });

    document.querySelectorAll('.btn-delete-building').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!confirm('Delete this building and all its data?')) return;
            try {
                await apiFetch(`/api/buildings/${btn.dataset.id}`, { method: 'DELETE' });
                renderAdminBuildings();
            } catch (err) {
                alert(err.message);
            }
        });
    });
}

async function renderBuildingDetail(buildingId) {
    const [building, apartments, expenses, payments, categories] = await Promise.all([
        apiFetch(`/api/buildings/${buildingId}`),
        apiFetch(`/api/buildings/${buildingId}/apartments`),
        apiFetch(`/api/buildings/${buildingId}/expenses`),
        apiFetch(`/api/buildings/${buildingId}/payments`),
        apiFetch('/api/expense-categories')
    ]);

    selectedBuildingName = building.name;
    pageTitle.innerText = building.name;

    const outdoorLabel = (value) => ({ none: 'None', balcony: 'Balcony', terrace: 'Terrace' }[value] || '—');
    const roofLabel = (value) => ({ none: 'None', shared: 'Shared', private: 'Private' }[value] || '—');

    let aptRows = '';
    apartments.forEach(a => {
        aptRows += `<tr>
            <td>
                <strong>${escapeHtml(a.unit_label)}</strong>
                <div style="font-size:11px;color:var(--grey-400);margin-top:2px;">
                    Floor ${escapeHtml(a.floor || '—')} · ${a.bedrooms ?? '—'} bed · ${a.bathrooms ?? '—'} bath
                </div>
                <div style="font-size:11px;color:var(--grey-400);">
                    ${outdoorLabel(a.outdoor_space)} · Roof ${roofLabel(a.roof_access)}
                    ${a.parking_space ? ' · Park ' + escapeHtml(a.parking_space) : ''}
                    ${a.storage_unit ? ' · Store ' + escapeHtml(a.storage_unit) : ''}
                </div>
                ${a.notes ? `<div style="font-size:11px;color:var(--grey-600);margin-top:2px;">${escapeHtml(a.notes)}</div>` : ''}
            </td>
            <td>${a.size_sqm} m²</td>
            <td>${a.owner_username || '<span class="badge badge-amber">Unassigned</span>'}</td>
            <td class="action-cell">
                <button class="btn btn-primary btn-sm btn-edit-apt" data-id="${a.id}">Edit</button>
                <button class="btn btn-ghost btn-sm btn-assign" data-id="${a.id}" data-label="${escapeHtml(a.unit_label)}" data-owner="${escapeHtml(a.owner_username || '')}">${a.owner_username ? 'Reassign' : 'Assign'}</button>
                ${a.owner_username ? `<button class="btn btn-ghost btn-sm btn-unassign-apt" data-id="${a.id}">Unassign</button>` : ''}
                <button class="btn btn-danger btn-sm btn-delete-apt" data-id="${a.id}">Delete</button>
            </td>
        </tr>`;
    });

    let expenseRows = '';
    expenses.slice(0, 10).forEach(e => {
        expenseRows += `<tr>
            <td>${new Date(e.period).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</td>
            <td>${escapeHtml(e.category_name)}</td>
            <td>€${parseFloat(e.amount).toFixed(2)}</td>
            <td>${escapeHtml(e.description || '—')}</td>
        </tr>`;
    });

    let paymentRows = '';
    payments.forEach(p => {
        const badge = p.status === 'paid' ? 'badge-green' : p.status === 'partial' ? 'badge-amber' : 'badge-red';
        paymentRows += `<tr>
            <td>${escapeHtml(p.unit_label)}</td>
            <td>${p.owner_username || '—'}</td>
            <td>${new Date(p.period).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</td>
            <td>€${parseFloat(p.amount_due).toFixed(2)}</td>
            <td>€${parseFloat(p.amount_paid).toFixed(2)}</td>
            <td><span class="badge ${badge}">${p.status}</span></td>
            <td>${p.status !== 'paid' ? `<button class="btn btn-primary btn-sm btn-approve-pay" data-id="${p.id}" data-due="${p.amount_due}">Mark Paid</button>` : '—'}</td>
        </tr>`;
    });

    const categoryOptions = categories.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    const periodDefault = new Date().toISOString().slice(0, 7) + '-01';

    pageContent.innerHTML = `
        <div class="breadcrumb">
            <span id="crumb-buildings">Buildings</span>
            <span class="sep">/</span>
            <span class="current">${escapeHtml(building.name)}</span>
        </div>

        <div class="card" style="margin-bottom:24px;">
            <div class="card-header">
                <span class="card-title">Building details</span>
                <button class="btn btn-primary btn-sm" id="btn-edit-building-detail">Edit Building</button>
            </div>
            <div class="card-body" style="display:grid;grid-template-columns:1fr 1fr;gap:10px 24px;font-size:13px;">
                <p><strong>Address:</strong> ${escapeHtml(building.address || '—')}${building.postal_code ? `, ${escapeHtml(building.postal_code)}` : ''}</p>
                <p><strong>Management contact:</strong> ${escapeHtml(building.management_contact || '—')}</p>
                <p><strong>Total flats:</strong> ${building.total_flats ?? '—'} <span style="color:var(--grey-400);">(${apartments.length} added)</span></p>
                <p><strong>Parking spaces:</strong> ${building.total_parking_spaces ?? '—'}</p>
                <p><strong>Storage units:</strong> ${building.total_storage_units ?? '—'}</p>
                <p><strong>Shared facilities:</strong> ${escapeHtml(formatFacilities(building.shared_facilities))}</p>
                <p style="grid-column:1 / -1;"><strong>Notes:</strong> ${escapeHtml(building.notes || '—')}</p>
            </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:24px;">
            <div class="card">
                <div class="card-header">
                    <span class="card-title">${flatsAddedLabel(apartments.length, building.total_flats)}</span>
                    <button class="btn btn-primary btn-sm" id="btn-add-apartment">+ Add</button>
                </div>
                <div class="card-body table-wrap">
                    <table><thead><tr><th>Unit details</th><th>Size</th><th>Owner</th><th>Actions</th></tr></thead>
                    <tbody>${aptRows || '<tr><td colspan="4" style="text-align:center;color:var(--grey-400);">No apartments yet</td></tr>'}</tbody></table>
                </div>
            </div>

            <div class="card">
                <div class="card-header"><span class="card-title">Add Expense</span></div>
                <div class="card-body">
                    <div class="form-group"><label>Category</label><select id="expense-category">${categoryOptions || '<option value="">No categories</option>'}</select></div>
                    <div class="form-group"><label>Amount (€)</label><input type="number" id="expense-amount" min="0.01" step="0.01" placeholder="e.g. 500"></div>
                    <div class="form-group"><label>Period (month)</label><input type="month" id="expense-period" value="${periodDefault.slice(0, 7)}"></div>
                    <div class="form-group"><label>Description</label><input type="text" id="expense-desc" placeholder="e.g. Elevator maintenance"></div>
                    <p style="font-size:12px;color:var(--grey-400);margin:0 0 12px;">Splits the amount across apartments by size (m²).</p>
                    <button class="btn btn-primary btn-sm" id="btn-add-expense">Add Expense & Split to Units</button>
                </div>
            </div>
        </div>

        <div class="card" style="margin-bottom:24px;">
            <div class="card-header"><span class="card-title">Recent Expenses</span></div>
            <div class="card-body table-wrap">
                <table><thead><tr><th>Period</th><th>Category</th><th>Amount</th><th>Description</th></tr></thead>
                <tbody>${expenseRows || '<tr><td colspan="4" style="text-align:center;color:var(--grey-400);">No expenses yet</td></tr>'}</tbody></table>
            </div>
        </div>

        <div class="card">
            <div class="card-header"><span class="card-title">Payments — Approve / Record</span></div>
            <div class="card-body table-wrap">
                <table><thead><tr><th>Unit</th><th>Owner</th><th>Period</th><th>Due</th><th>Paid</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>${paymentRows || '<tr><td colspan="7" style="text-align:center;color:var(--grey-400);">No payments yet — add an expense first</td></tr>'}</tbody></table>
            </div>
        </div>`;

    document.getElementById('crumb-buildings')?.addEventListener('click', () => {
        selectedBuildingId = null;
        renderAdminBuildings();
    });

    document.getElementById('btn-edit-building-detail')?.addEventListener('click', () => {
        openBuildingModal(building);
    });

    document.getElementById('btn-add-apartment')?.addEventListener('click', () => {
        editingApartmentId = null;
        clearApartmentForm();
        document.querySelector('#modal-add-apartment .modal-header h3').innerText = 'Add Apartment';
        document.getElementById('btn-save-apartment').innerText = 'Add Apartment';
        openModal('modal-add-apartment');
    });

    document.querySelectorAll('.btn-edit-apt').forEach((btn) => {
        btn.addEventListener('click', () => {
            const apartment = apartments.find((a) => String(a.id) === String(btn.dataset.id));
            if (!apartment) return;
            fillApartmentForm(apartment);
            editingApartmentId = apartment.id;
            document.querySelector('#modal-add-apartment .modal-header h3').innerText = 'Edit Apartment';
            document.getElementById('btn-save-apartment').innerText = 'Save Changes';
            openModal('modal-add-apartment');
        });
    });

    document.getElementById('btn-add-expense')?.addEventListener('click', async () => {
        const category_id = document.getElementById('expense-category').value;
        const amount = document.getElementById('expense-amount').value;
        const period = document.getElementById('expense-period').value;
        const description = document.getElementById('expense-desc').value;
        if (!category_id) return alert('Choose an expense category.');
        if (!amount || !period) return alert('Amount and period are required.');
        try {
            const result = await apiFetch(`/api/buildings/${buildingId}/expenses`, {
                method: 'POST',
                body: JSON.stringify({ category_id, amount, period, description })
            });
            alert(result.message || 'Expense saved and split to units.');
            renderBuildingDetail(buildingId);
        } catch (err) {
            alert(err.message);
        }
    });

    document.querySelectorAll('.btn-assign').forEach(btn => {
        btn.addEventListener('click', async () => {
            assignApartmentId = btn.dataset.id;
            assignApartmentLabel = btn.dataset.label;
            document.getElementById('assign-apt-label').innerText = assignApartmentLabel;
            openModal('modal-assign-owner');
            await fillAssignOwnerSelect(btn.dataset.owner || '');
        });
    });

    document.querySelectorAll('.btn-unassign-apt').forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (!confirm('Unassign the current owner from this apartment?')) return;
            try {
                await apiFetch(`/api/apartments/${btn.dataset.id}/assign-owner`, {
                    method: 'PUT',
                    body: JSON.stringify({ unassign: true })
                });
                renderBuildingDetail(buildingId);
            } catch (err) {
                alert(err.message);
            }
        });
    });

    document.querySelectorAll('.btn-delete-apt').forEach(btn => {
        btn.addEventListener('click', async () => {
            if (!confirm('Delete this apartment?')) return;
            try {
                await apiFetch(`/api/apartments/${btn.dataset.id}`, { method: 'DELETE' });
                renderBuildingDetail(buildingId);
            } catch (err) {
                alert(err.message);
            }
        });
    });

    document.querySelectorAll('.btn-approve-pay').forEach(btn => {
        btn.addEventListener('click', async () => {
            try {
                await apiFetch(`/api/payments/${btn.dataset.id}`, {
                    method: 'PUT',
                    body: JSON.stringify({ amount_paid: parseFloat(btn.dataset.due) })
                });
                renderBuildingDetail(buildingId);
            } catch (err) {
                alert(err.message);
            }
        });
    });
}

// --- Router ---
async function switchDashboardView(userRole) {
    showLoading();
    try {
        if (userRole === 'admin') {
            if (currentView === 'admin-home') await renderAdminHome();
            else if (currentView === 'admin-buildings') await renderAdminBuildings();
            else if (currentView === 'admin-users') await renderAdminUsers();
            else await renderAdminHome();
        } else {
            switch (currentView) {
                case 'home': await renderOwnerHome(); break;
                case 'personal': await renderOwnerPersonal(); break;
                case 'expenses': await renderOwnerExpenses(); break;
                case 'payments': await renderOwnerPayments(); break;
                case 'news': await renderOwnerNews(); break;
                case 'community': await renderCommunity(); break;
                default: await renderOwnerHome();
            }
        }
    } catch (err) {
        console.error('View error:', err);
        pageContent.innerHTML = `
            <div style="padding:20px;background:#fef2f2;border:1px solid #fca5a5;border-radius:6px;color:#991b1b;">
                <strong>Could not load this view</strong>
                <p style="margin:4px 0 0;font-size:13px;">${err.message}</p>
            </div>`;
    }
}

// --- Dashboard Entry ---
async function loadDashboard() {
    const token = getToken();
    if (!token) {
        if (authScreen) authScreen.style.display = 'flex';
        if (dashboardScreen) dashboardScreen.style.display = 'none';
        return;
    }

    try {
        const response = await fetch('/api/dashboard', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) {
            localStorage.removeItem('authToken');
            window.location.reload();
            return;
        }

        const payload = decodeJwtPayload(token);
        const userRole = payload.role || 'user';
        const username = payload.username || 'Resident';

        if (userRole === 'admin') currentView = 'admin-home';

        if (authScreen) authScreen.style.display = 'none';
        if (dashboardScreen) dashboardScreen.style.display = 'block';
        if (userNameDisplay) userNameDisplay.innerText = username;
        if (userRoleDisplay) userRoleDisplay.innerText = userRole;
        if (userAvatar) userAvatar.innerText = username.charAt(0).toUpperCase();

        renderSidebarToolbar(userRole);
        switchDashboardView(userRole);
    } catch (err) {
        console.error('Dashboard error:', err);
    }
}

// --- Modal Handlers ---
document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => {
        closeModal(btn.dataset.close);
        if (btn.dataset.close === 'modal-add-apartment') {
            editingApartmentId = null;
            clearApartmentForm();
            document.querySelector('#modal-add-apartment .modal-header h3').innerText = 'Add Apartment';
            document.getElementById('btn-save-apartment').innerText = 'Add Apartment';
        }
        if (btn.dataset.close === 'modal-create-building') {
            editingBuildingId = null;
            clearBuildingForm();
            document.getElementById('building-modal-title').innerText = 'Add New Building';
            document.getElementById('btn-save-building').innerText = 'Create Building';
        }
    });
});

document.getElementById('btn-save-building')?.addEventListener('click', async () => {
    ensureBuildingFacilityCheckboxes();
    const payload = readBuildingForm();
    if (!payload.name) return alert('Building name is required.');
    const countInputs = [
        document.getElementById('input-building-total-flats'),
        document.getElementById('input-building-total-parking'),
        document.getElementById('input-building-total-storage')
    ];
    if (!countInputs.every((input) => input.reportValidity())) return;

    try {
        if (editingBuildingId) {
            await apiFetch(`/api/buildings/${editingBuildingId}`, {
                method: 'PUT',
                body: JSON.stringify(payload)
            });
        } else {
            await apiFetch('/api/buildings', {
                method: 'POST',
                body: JSON.stringify(payload)
            });
        }
        closeModal('modal-create-building');
        editingBuildingId = null;
        clearBuildingForm();
        document.getElementById('building-modal-title').innerText = 'Add New Building';
        document.getElementById('btn-save-building').innerText = 'Create Building';
        currentView = 'admin-buildings';
        renderAdminBuildings();
    } catch (err) {
        alert(err.message);
    }
});

// Prefill facility checkboxes once DOM is ready
ensureBuildingFacilityCheckboxes();

function clearApartmentForm() {
    document.getElementById('input-apt-label').value = '';
    document.getElementById('input-apt-size').value = '';
    document.getElementById('input-apt-floor').value = '';
    document.getElementById('input-apt-bedrooms').value = '';
    document.getElementById('input-apt-bathrooms').value = '';
    document.getElementById('input-apt-outdoor').value = 'none';
    document.getElementById('input-apt-roof').value = 'none';
    document.getElementById('input-apt-parking').value = '';
    document.getElementById('input-apt-storage').value = '';
    document.getElementById('input-apt-notes').value = '';
}

function fillApartmentForm(apartment) {
    document.getElementById('input-apt-label').value = apartment.unit_label || '';
    document.getElementById('input-apt-size').value = apartment.size_sqm ?? '';
    document.getElementById('input-apt-floor').value = apartment.floor || '';
    document.getElementById('input-apt-bedrooms').value = apartment.bedrooms ?? '';
    document.getElementById('input-apt-bathrooms').value = apartment.bathrooms ?? '';
    document.getElementById('input-apt-outdoor').value = apartment.outdoor_space || 'none';
    document.getElementById('input-apt-roof').value = apartment.roof_access || 'none';
    document.getElementById('input-apt-parking').value = apartment.parking_space || '';
    document.getElementById('input-apt-storage').value = apartment.storage_unit || '';
    document.getElementById('input-apt-notes').value = apartment.notes || '';
}

function readApartmentForm() {
    return {
        unit_label: document.getElementById('input-apt-label').value.trim(),
        size_sqm: document.getElementById('input-apt-size').value,
        floor: document.getElementById('input-apt-floor').value.trim() || null,
        bedrooms: document.getElementById('input-apt-bedrooms').value || null,
        bathrooms: document.getElementById('input-apt-bathrooms').value || null,
        outdoor_space: document.getElementById('input-apt-outdoor').value,
        roof_access: document.getElementById('input-apt-roof').value,
        parking_space: document.getElementById('input-apt-parking').value.trim() || null,
        storage_unit: document.getElementById('input-apt-storage').value.trim() || null,
        notes: document.getElementById('input-apt-notes').value.trim() || null
    };
}

document.getElementById('btn-save-apartment')?.addEventListener('click', async () => {
    const payload = readApartmentForm();
    if (!payload.unit_label || !payload.size_sqm) return alert('Unit label and size are required.');
    try {
        if (editingApartmentId) {
            await apiFetch(`/api/apartments/${editingApartmentId}`, {
                method: 'PUT',
                body: JSON.stringify(payload)
            });
        } else {
            await apiFetch(`/api/buildings/${selectedBuildingId}/apartments`, {
                method: 'POST',
                body: JSON.stringify(payload)
            });
        }
        closeModal('modal-add-apartment');
        editingApartmentId = null;
        clearApartmentForm();
        document.querySelector('#modal-add-apartment .modal-header h3').innerText = 'Add Apartment';
        document.getElementById('btn-save-apartment').innerText = 'Add Apartment';
        renderBuildingDetail(selectedBuildingId);
    } catch (err) {
        alert(err.message);
    }
});

document.getElementById('input-owner-search')?.addEventListener('input', filterAssignOwnerOptions);

document.getElementById('btn-save-owner')?.addEventListener('click', async () => {
    const username = (document.getElementById('select-owner-user')?.value || '').trim();
    const userId = Number(document.getElementById('select-owner-user-id')?.value || 0) || null;
    if (!username) return alert('Select a registered user.');
    try {
        await apiFetch(`/api/apartments/${assignApartmentId}/assign-owner`, {
            method: 'PUT',
            body: JSON.stringify({ username, user_id: userId })
        });
        assignOwnerUsersCache = null;
        closeModal('modal-assign-owner');
        renderBuildingDetail(selectedBuildingId);
    } catch (err) {
        alert(err.message);
    }
});

document.getElementById('btn-unassign-owner')?.addEventListener('click', async () => {
    if (!assignApartmentId) return;
    if (!confirm('Unassign the current owner from this apartment?')) return;
    try {
        await apiFetch(`/api/apartments/${assignApartmentId}/assign-owner`, {
            method: 'PUT',
            body: JSON.stringify({ unassign: true })
        });
        closeModal('modal-assign-owner');
        renderBuildingDetail(selectedBuildingId);
    } catch (err) {
        alert(err.message);
    }
});

document.getElementById('btn-save-user-password')?.addEventListener('click', async () => {
    const newPassword = document.getElementById('input-admin-new-password').value;
    if (!resetUserId) return;
    if (!newPassword || newPassword.length < 8) return alert('Password must be at least 8 characters.');
    try {
        const result = await apiFetch(`/api/admin/users/${resetUserId}/password`, {
            method: 'PUT',
            body: JSON.stringify({ newPassword })
        });
        closeModal('modal-reset-user-password');
        alert(result.message || 'Password updated.');
    } catch (err) {
        alert(err.message);
    }
});

document.getElementById('btn-save-user-email')?.addEventListener('click', async () => {
    const email = document.getElementById('input-admin-user-email').value.trim();
    if (!emailUserId) return;
    try {
        await apiFetch(`/api/admin/users/${emailUserId}/email`, {
            method: 'PUT',
            body: JSON.stringify({ email: email || null })
        });
        closeModal('modal-edit-user-email');
        renderAdminUsers();
    } catch (err) {
        alert(err.message);
    }
});

document.getElementById('btn-save-edit-user')?.addEventListener('click', async () => {
    if (!editingUserId) return;
    const username = document.getElementById('input-edit-user-username').value.trim();
    const full_name = document.getElementById('input-edit-user-fullname').value.trim();
    const email = document.getElementById('input-edit-user-email').value.trim();
    const phone = document.getElementById('input-edit-user-phone').value.trim();
    const role = document.getElementById('input-edit-user-role').value;
    const apartment_ids = [...document.querySelectorAll('#edit-user-apartments input[type="checkbox"]:checked')]
        .map((box) => Number(box.value))
        .filter((id) => Number.isInteger(id));
    if (!username) return alert('Username is required.');
    try {
        await apiFetch(`/api/admin/users/${editingUserId}`, {
            method: 'PUT',
            body: JSON.stringify({
                username,
                full_name: full_name || null,
                email: email || null,
                phone: phone || null,
                role
            })
        });
        await apiFetch(`/api/admin/users/${editingUserId}/apartments`, {
            method: 'PUT',
            body: JSON.stringify({ apartment_ids })
        });
        assignOwnerUsersCache = null;
        closeModal('modal-edit-user');
        editingUserId = null;
        renderAdminUsers();
    } catch (err) {
        alert(err.message);
    }
});

if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
        localStorage.removeItem('authToken');
        window.location.reload();
    });
}

loadDashboard();
