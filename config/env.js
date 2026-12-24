// Loads .env and turns the environment into one checked settings object.
// Required first by server.js, so every other module sees the variables.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const REQUIRED = ['MONGO_URI', 'ACCESS_TOKEN_SECRET', 'REFRESH_TOKEN_SECRET'];
const MIN_SECRET_LENGTH = 32;
const SAME_SITE_VALUES = ['strict', 'lax', 'none'];

const missing = REQUIRED.filter((key) => !process.env[key]);
if (missing.length) {
    throw new Error(`Missing environment variables: ${missing.join(', ')}`);
}

const nodeEnv = process.env.NODE_ENV || 'production';
const isDevelopment = nodeEnv === 'development';
const isProduction = nodeEnv === 'production';

const UNITS = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
};

// '15m', '12h', '7d' -> milliseconds.
const duration = (name, fallback) => {
    const value = process.env[name] || fallback;
    const match = /^(\d+)\s*([smhd])$/.exec(value.trim());
    if (!match) {
        throw new Error(`${name} must look like 30s, 15m, 12h or 7d`);
    }
    return Number(match[1]) * UNITS[match[2]];
};

const integer = (name, fallback) => {
    const value = process.env[name];
    if (value === undefined || value === '') return fallback;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0) {
        throw new Error(`${name} must be a whole number`);
    }
    return number;
};

const boolean = (name, fallback) => {
    const value = process.env[name];
    if (value === undefined || value === '') return fallback;
    return value.trim().toLowerCase() === 'true';
};

const list = (value) =>
    (value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

// Express 'trust proxy': how many proxies (load balancer, CDN) sit in front of
// the server. Needed for the real client IP, which rate limiting counts by.
// Never "trust everyone": clients could then fake their IP.
const trustProxy = () => {
    const value = (process.env.TRUST_PROXY || '').trim().toLowerCase();
    if (!value || value === 'false') return false;
    if (value === 'true') return 1;
    return integer('TRUST_PROXY', 0);
};

const checkSecret = (name) => {
    if (process.env[name].length >= MIN_SECRET_LENGTH) return;
    const message = `${name} should be at least ${MIN_SECRET_LENGTH} characters`;
    if (isProduction) throw new Error(message);
    console.warn(`Warning: ${message}`);
};
checkSecret('ACCESS_TOKEN_SECRET');
checkSecret('REFRESH_TOKEN_SECRET');

const cookieSecure = boolean('COOKIE_SECURE', !isDevelopment);
const cookieSameSite = (process.env.COOKIE_SAME_SITE || 'strict').toLowerCase();
if (!SAME_SITE_VALUES.includes(cookieSameSite)) {
    throw new Error(
        `COOKIE_SAME_SITE must be one of ${SAME_SITE_VALUES.join(', ')}`,
    );
}
if (cookieSameSite === 'none' && !cookieSecure) {
    throw new Error(
        'COOKIE_SAME_SITE=none needs secure cookies (COOKIE_SECURE=true)',
    );
}

// Online payments. Without the keys the API still runs; Razorpay checkout
// and wallet top-ups answer "not available". Without the webhook secret,
// payments still complete from the checkout callback and the expiry job's
// check, but a customer who closes the tab mid-payment waits for that check.
const razorpayKeyId = (process.env.RAZORPAY_KEY_ID || '').trim();
const razorpayKeySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
const razorpayWebhookSecret = (
    process.env.RAZORPAY_WEBHOOK_SECRET || ''
).trim();
if (!razorpayKeyId || !razorpayKeySecret) {
    console.warn(
        'Warning: RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not set: online payments are off',
    );
} else {
    if (!razorpayWebhookSecret) {
        console.warn(
            'Warning: RAZORPAY_WEBHOOK_SECRET not set: Razorpay webhooks will be refused',
        );
    }
    if (isProduction && razorpayKeyId.startsWith('rzp_test_')) {
        console.warn(
            'Warning: production is using Razorpay TEST keys: no real money is collected',
        );
    }
}

module.exports = {
    nodeEnv,
    isDevelopment,
    isProduction,
    port: integer('PORT', 8000),
    mongoUri: process.env.MONGO_URI,
    trustProxy: trustProxy(),

    cors: {
        // The storefront's address(es), comma separated.
        origins: list(process.env.CLIENT_URL || 'http://localhost:5173'),
        // Vercel preview deployments of the storefront.
        allowVercelPreviews: boolean('CORS_ALLOW_VERCEL_PREVIEWS', true),
    },

    cookies: {
        secure: cookieSecure,
        sameSite: cookieSameSite,
        domain: process.env.COOKIE_DOMAIN || undefined,
    },

    auth: {
        accessTokenSecret: process.env.ACCESS_TOKEN_SECRET,
        refreshTokenSecret: process.env.REFRESH_TOKEN_SECRET,
        accessTokenTtlMs: duration('ACCESS_TOKEN_TTL', '15m'),
        // A session ends after this long without use...
        userSessionIdleMs: duration('USER_SESSION_IDLE', '7d'),
        adminSessionIdleMs: duration('ADMIN_SESSION_IDLE', '12h'),
        // ...and after this long in any case; then the person logs in again.
        userSessionMaxMs: duration('USER_SESSION_MAX', '30d'),
        adminSessionMaxMs: duration('ADMIN_SESSION_MAX', '7d'),
    },

    rateLimit: {
        windowMs: duration('RATE_LIMIT_WINDOW', '15m'),
        // Requests per IP per window, across the whole API.
        max: integer('RATE_LIMIT_MAX', 1000),
    },

    // Shown at the top of Razorpay Checkout.
    storeName: process.env.STORE_NAME || 'Cozway',

    razorpay: {
        keyId: razorpayKeyId,
        keySecret: razorpayKeySecret,
        webhookSecret: razorpayWebhookSecret,
        // How long a customer has to pay for a Razorpay order before it is
        // cancelled and its stock goes back. Starts again on "Pay now".
        paymentWindowMs: duration('PAYMENT_WINDOW', '30m'),
    },
};
