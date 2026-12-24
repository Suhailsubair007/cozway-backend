const mongoose = require('mongoose');

// One signed-in browser of a customer or an admin. The browser keeps a random
// refresh token in a cookie; only its hash is stored, so a copy of the
// database can't be used to sign in. Every refresh swaps the token for a new
// one (rotation), and logging out deletes the session.
const sessionSchema = new mongoose.Schema(
    {
        // The User (role 'user') or Admin (role 'admin') signed in.
        subject: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
        },
        role: {
            type: String,
            enum: ['user', 'admin'],
            required: true,
        },
        tokenHash: {
            type: String,
            required: true,
            unique: true,
        },
        // The token the current one replaced. Sent again shortly after the
        // swap, it's a second tab that refreshed at the same moment; sent
        // again later, a copy of the old token is in use, and the session
        // is ended.
        previousTokenHash: {
            type: String,
            index: { sparse: true },
        },
        rotatedAt: {
            type: Date,
        },
        // Moves forward on every refresh (idle timeout), never past maxExpiresAt.
        expiresAt: {
            type: Date,
            required: true,
        },
        maxExpiresAt: {
            type: Date,
            required: true,
        },
        userAgent: {
            type: String,
        },
        ip: {
            type: String,
        },
    },
    { timestamps: true },
);

// MongoDB deletes a session once it has expired.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// Ending every session of one account.
sessionSchema.index({ subject: 1, role: 1 });

module.exports = mongoose.model('Session', sessionSchema);
