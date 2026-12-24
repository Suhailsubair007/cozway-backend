// The Express app: security, parsing and routes. server.js starts it.
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');

const env = require('./config/env');
const { corsOptions } = require('./config/cors');
const originCheck = require('./middleware/originCheck');
const { apiLimiter } = require('./middleware/rateLimiter');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const apiRouter = require('./routes');
const { razorpayWebhook } = require('./controller/paymentWebhookController');

const app = express();

// Behind a proxy, the client's real IP (for rate limiting) and https.
app.set('trust proxy', env.trustProxy);

// ─── Security ────────────────────────────────────────────────────────────────

// Security headers (HSTS, nosniff, frame and content policies) and no
// X-Powered-By.
app.use(helmet());
// First, so even refusals (429, 404, errors) carry the CORS headers the
// storefront needs to read them.
app.use(cors(corsOptions));

// ─── Static files ────────────────────────────────────────────────────────────

// The status page (health.html) has its script and styles inline.
const STATIC_PAGE_CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "frame-ancestors 'none'",
].join('; ');

app.use(
    express.static(path.join(__dirname, 'public'), {
        setHeaders: (res, filePath) => {
            // The logo is shown on other sites too (emails).
            res.set('Cross-Origin-Resource-Policy', 'cross-origin');
            if (filePath.endsWith('.html')) {
                res.set('Content-Security-Policy', STATIC_PAGE_CSP);
            }
        },
    }),
);

// ─── Webhooks ────────────────────────────────────────────────────────────────

// Razorpay, server to server. Before the JSON parser: its signature is over
// the exact bytes sent. Not rate limited or origin checked, as nothing here
// comes from a browser: the signature is the check.
app.post(
    '/api/payments/razorpay/webhook',
    express.raw({ type: '*/*', limit: '1mb' }),
    razorpayWebhook,
);

// ─── Parsing ─────────────────────────────────────────────────────────────────

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser());

// ─── Routes ──────────────────────────────────────────────────────────────────

app.use('/api', apiLimiter, originCheck, apiRouter);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
