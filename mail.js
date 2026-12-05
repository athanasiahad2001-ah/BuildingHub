/**
 * Email helper.
 * Prefer RESEND_API_KEY (HTTPS — works on Render).
 * Fallback: SMTP_* env vars (often blocked on Render free/web hosts).
 */
function env(key) {
    const value = process.env[key];
    if (!value) return value;
    return value.replace(/^["']|["']$/g, '');
}

async function sendWithResend({ to, subject, text, html, from }) {
    const apiKey = env('RESEND_API_KEY');
    if (!apiKey) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from,
                to: [to],
                subject,
                text,
                html: html || text
            }),
            signal: controller.signal
        });

        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
            console.error('[mail] Resend failed:', response.status, JSON.stringify(body));
            return { sent: false, reason: 'resend_failed', detail: body.message || String(response.status) };
        }
        return { sent: true, provider: 'resend' };
    } catch (err) {
        console.error('[mail] Resend error:', err.message);
        return { sent: false, reason: 'resend_failed', detail: err.message };
    } finally {
        clearTimeout(timer);
    }
}

async function sendWithSmtp({ to, subject, text, html, from }) {
    const host = env('SMTP_HOST');
    const port = Number(env('SMTP_PORT') || 587);
    const user = env('SMTP_USER');
    const pass = env('SMTP_PASS');

    if (!host || !user || !pass) {
        return { sent: false, reason: 'smtp_not_configured' };
    }

    let nodemailer;
    try {
        nodemailer = require('nodemailer');
    } catch (err) {
        console.error('[mail] nodemailer is not installed. Run: npm install nodemailer');
        return { sent: false, reason: 'nodemailer_missing' };
    }

    const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
    });

    try {
        await transporter.sendMail({ from, to, subject, text, html: html || text });
        return { sent: true, provider: 'smtp' };
    } catch (err) {
        console.error('[mail] SMTP send failed:', err.message);
        return { sent: false, reason: 'smtp_send_failed', detail: err.message };
    } finally {
        transporter.close();
    }
}

async function sendMail({ to, subject, text, html }) {
    const from =
        env('SMTP_FROM') ||
        env('MAIL_FROM') ||
        'BuildingHub <onboarding@resend.dev>';

    const resendResult = await sendWithResend({ to, subject, text, html, from });
    if (resendResult) return resendResult;

    const smtpResult = await sendWithSmtp({ to, subject, text, html, from });
    if (smtpResult.reason === 'smtp_not_configured') {
        console.log('[mail] No RESEND_API_KEY or SMTP_* configured. Email was not sent.');
        console.log(`[mail] To: ${to}`);
        console.log(`[mail] Subject: ${subject}`);
        console.log(`[mail] Body:\n${text}`);
    }
    return smtpResult;
}

module.exports = { sendMail };
