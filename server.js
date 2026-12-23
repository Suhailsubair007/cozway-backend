const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');

const connectDB = require('./config/dbConfig');
const userRouter = require('./routes/userRoute');
const adminRouter = require('./routes/adminRoute');
const { startOfferExpiryJob } = require('./jobs/offerExpiryJob');

const app = express();
const PORT = process.env.PORT || 8000;

// ─── CORS ────────────────────────────────────────────────────────────────────

const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

const vercelPreviewPattern =
    /^https:\/\/cozway-[a-z0-9-]+-suhailsubair007s-projects\.vercel\.app$/;

const isAllowedOrigin = (origin) =>
    !origin ||
    allowedOrigins.includes(origin) ||
    vercelPreviewPattern.test(origin);

app.use(
    cors({
        origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
        credentials: true,
    }),
);

// ─── Middleware ──────────────────────────────────────────────────────────────

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());

// ─── Routes ──────────────────────────────────────────────────────────────────

const DB_STATES = ['disconnected', 'connected', 'connecting', 'disconnecting'];

app.get('/api/health', (req, res) => {
    const { readyState } = mongoose.connection;
    const isHealthy = readyState === 1;

    res.status(isHealthy ? 200 : 503).json({
        status: isHealthy ? 'ok' : 'error',
        db: DB_STATES[readyState] ?? 'unknown',
        uptime: process.uptime(),
    });
});

app.use('/api/users', userRouter);
app.use('/api/admin', adminRouter);

// ─── Start ───────────────────────────────────────────────────────────────────

const startServer = async () => {
    await connectDB();
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
    startOfferExpiryJob();
};

startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
});
