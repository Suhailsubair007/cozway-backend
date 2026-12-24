// Starts the API: loads the settings, connects the database, then listens.
// The app itself (middleware and routes) is in app.js.
const env = require('./config/env');
const mongoose = require('mongoose');
const app = require('./app');
const connectDB = require('./config/dbConfig');
const { startOfferExpiryJob } = require('./jobs/offerExpiryJob');
const { startPaymentExpiryJob } = require('./jobs/paymentExpiryJob');

const SHUTDOWN_TIMEOUT_MS = 10 * 1000;

const startServer = async () => {
    await connectDB();

    const server = app.listen(env.port, () =>
        console.log(`Server running on port ${env.port} (${env.nodeEnv})`),
    );
    startOfferExpiryJob();
    startPaymentExpiryJob();

    // On a deploy or Ctrl+C: stop taking requests, let open ones finish,
    // then close the database connection.
    const shutdown = (signal) => {
        console.log(`${signal} received, shutting down`);
        setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
        server.close(async () => {
            await mongoose.connection.close();
            process.exit(0);
        });
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
};

startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
});
