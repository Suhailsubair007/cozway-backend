const { rateLimit } = require('express-rate-limit');
const env = require('../config/env');

const MINUTE = 60 * 1000;

const waitText = (resetTime) => {
    const ms = resetTime ? resetTime.getTime() - Date.now() : MINUTE;
    const minutes = Math.max(1, Math.ceil(ms / MINUTE));
    return minutes === 1 ? '1 minute' : `${minutes} minutes`;
};

// Counts requests per client IP (IPv6 per /56 network). The counts live in
// this server's memory: with several server instances, give them a shared
// store (e.g. Redis) instead.
const createLimiter = ({ message, ...options }) =>
    rateLimit({
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        handler: (req, res, next, { statusCode }) => {
            res.status(statusCode).json({
                success: false,
                code: 'RATE_LIMITED',
                message: `${message} Please try again in ${waitText(req.rateLimit.resetTime)}.`,
            });
        },
        ...options,
    });

// Every API request. Far above what a shopper or admin ever sends; it stops
// scripts and floods.
const apiLimiter = createLimiter({
    windowMs: env.rateLimit.windowMs,
    limit: env.rateLimit.max,
    skip: (req) => req.path === '/health',
    message: 'Too many requests.',
});

// Password and Google sign-in. Only failed attempts count, so someone who
// logs in fine is never slowed down.
const loginLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 10,
    skipSuccessfulRequests: true,
    message: 'Too many sign-in attempts.',
});

const adminLoginLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 5,
    skipSuccessfulRequests: true,
    message: 'Too many sign-in attempts.',
});

// Sending an email code (signup, forgot password): each request sends an email.
const otpSendLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 5,
    message: 'Too many codes requested.',
});

// Checking an email code: a 5-digit code can be guessed, so wrong tries are capped.
const otpVerifyLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 10,
    skipSuccessfulRequests: true,
    message: 'Too many incorrect codes.',
});

// Changing the password while logged in: each try guesses the current one.
const passwordLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 5,
    skipSuccessfulRequests: true,
    message: 'Too many password attempts.',
});

// Token refresh: about one per open tab every 15 minutes is normal.
const refreshLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 60,
    message: 'Too many requests.',
});

// Contact form: each message emails the shop.
const contactLimiter = createLimiter({
    windowMs: 60 * MINUTE,
    limit: 5,
    message: 'Too many messages sent.',
});

// Starting a payment (placing an order, "Pay now", adding money): each one
// creates a Razorpay order and, for orders, holds stock.
const paymentLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 30,
    message: 'Too many payment attempts.',
});

module.exports = {
    apiLimiter,
    paymentLimiter,
    loginLimiter,
    adminLoginLimiter,
    otpSendLimiter,
    otpVerifyLimiter,
    passwordLimiter,
    refreshLimiter,
    contactLimiter,
};
