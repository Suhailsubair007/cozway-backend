const express = require('express');
const mongoose = require('mongoose');
const userRouter = require('./userRoute');
const adminRouter = require('./adminRoute');

const router = express.Router();

const DB_STATES = ['disconnected', 'connected', 'connecting', 'disconnecting'];

// For uptime checks and load balancers.
router.get('/health', (req, res) => {
    const { readyState } = mongoose.connection;
    const isHealthy = readyState === 1;

    res.status(isHealthy ? 200 : 503).json({
        status: isHealthy ? 'ok' : 'error',
        db: DB_STATES[readyState] ?? 'unknown',
        uptime: process.uptime(),
    });
});

router.use('/users', userRouter);
router.use('/admin', adminRouter);

module.exports = router;
