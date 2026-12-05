/**
 * Lightweight email helper.
 * Configure SMTP_* env vars to send real mail. Without them, links are logged only.
 */
function env(key) {
    const value = process.env[key];
    if (!value) return value;
    return value.replace(/^["']|["']$/g, '');
}

async function sendMail({ to, subject, text, html }) {
    const host = env('SMTP_HOST');
    const port = Number(env('SMTP_PORT') || 587);
    const user = env('SMTP_USER');
    const pass = env('SMTP_PASS');
    const from = env('SMTP_FROM') || user || 'noreply@buildinghub.local';

    if (!host || !user || !pass) {
        console.log('[mail] SMTP not configured. Email was not sent.');
        console.log(`[mail] To: ${to}`);
        console.log(`[mail] Subject: ${subject}`);
        console.log(`[mail] Body:\n${text}`);
        return { sent: false, reason: 'smtp_not_configured' };
    }

    let nodemailer;
    try {
        nodemailer = require('nodemailer');
    } catch (err) {
        console.error('[mail] nodemailer is not installed. Run: npm install nodemailer');
        console.log(`[mail] Fallback log — To: ${to}\n${text}`);
        return { sent: false, reason: 'nodemailer_missing' };
    }

    const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass }
    });

    await transporter.sendMail({ from, to, subject, text, html: html || text });
    return { sent: true };
}

module.exports = { sendMail };
