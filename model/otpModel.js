const mongoose = require('mongoose');
const mailSender = require('../config/mailSender');

const otpSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true,
    },
    otp: {
        type: String,
        required: true,
    },
    // MongoDB deletes the OTP 2 minutes after it's created.
    createdAt: {
        type: Date,
        default: Date.now,
        expires: 60 * 2,
    },
});

// Serves lookups by otp alone (the uniqueness check when generating) and by otp + email (verification).
otpSchema.index({ otp: 1, email: 1 });

async function sendVerificationEmail(email, otp) {
    try {
        await mailSender(
            email,
            'Verification Email',
            `<h1>Please confirm your OTP</h1>
             <p>Here is your OTP code: ${otp}</p>`,
        );
    } catch (error) {
        console.log('Error occurred while sending email: ', error);
        throw error;
    }
}

// Emails the code when a new OTP is created. If the email fails, the OTP isn't saved.
otpSchema.pre('save', async function () {
    if (this.isNew) {
        await sendVerificationEmail(this.email, this.otp);
    }
});

module.exports = mongoose.model('OTP', otpSchema);
