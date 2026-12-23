const nodemailer = require('nodemailer');

// Contact form: emails the message to the store inbox (CONTACT_EMAIL, or the
// mailbox the store sends from) with Reply-To set to the customer, so a reply
// goes straight back to them.

const LIMITS = { name: 80, email: 120, subject: 120, messageMin: 10, messageMax: 2000 };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// At most 5 messages per IP an hour, so the form can't flood the inbox.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const recentByIp = new Map();

const isRateLimited = (ip) => {
    const now = Date.now();
    const recent = (recentByIp.get(ip) || []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= MAX_PER_WINDOW) {
        recentByIp.set(ip, recent);
        return true;
    }
    recent.push(now);
    recentByIp.set(ip, recent);
    return false;
};

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

const sendContactMessage = async (req, res) => {
    const name = clean(req.body?.name);
    const email = clean(req.body?.email);
    const subject = clean(req.body?.subject);
    const message = clean(req.body?.message);

    if (!name || name.length > LIMITS.name) {
        return res.status(400).json({ message: 'Please enter your name.' });
    }
    if (!EMAIL_PATTERN.test(email) || email.length > LIMITS.email) {
        return res.status(400).json({ message: 'Please enter a valid email address.' });
    }
    if (!subject || subject.length > LIMITS.subject) {
        return res.status(400).json({ message: 'Please choose a topic.' });
    }
    if (message.length < LIMITS.messageMin || message.length > LIMITS.messageMax) {
        return res.status(400).json({
            message: `Your message should be ${LIMITS.messageMin} to ${LIMITS.messageMax} characters.`,
        });
    }
    if (isRateLimited(req.ip)) {
        return res.status(429).json({
            message: 'You have sent several messages already. Please try again in an hour.',
        });
    }

    const inbox = process.env.CONTACT_EMAIL || process.env.MAIL_USER;
    try {
        const transporter = nodemailer.createTransport({
            host: process.env.MAIL_HOST,
            auth: {
                user: process.env.MAIL_USER,
                pass: process.env.MAIL_PASS,
            },
        });
        await transporter.sendMail({
            from: `"Cozway contact form" <${process.env.MAIL_USER}>`,
            to: inbox,
            replyTo: { name, address: email },
            subject: `[Contact] ${subject} - ${name}`,
            text: `From: ${name} <${email}>\nTopic: ${subject}\n\n${message}`,
        });
        return res.status(200).json({ message: 'Message sent.' });
    } catch (error) {
        console.error('Error sending contact message:', error.message);
        return res.status(500).json({
            message: "We couldn't send your message. Please try again later.",
        });
    }
};

module.exports = { sendContactMessage };
