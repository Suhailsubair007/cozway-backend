const crypto = require('crypto');
const mongoose = require('mongoose');

function generateReferralCode(length = 12) {
    const characters =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let referralCode = '';
    for (let i = 0; i < length; i++) {
        referralCode += characters[crypto.randomInt(characters.length)];
    }
    return referralCode;
}

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
        },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        phone: {
            type: String,
            match: [/^\d{10}$/, 'Phone number must be 10 digits'],
        },
        password: {
            type: String,
        },
        is_blocked: {
            type: Boolean,
            default: false,
        },
        googleId: {
            type: String,
        },
        hasSeen: {
            type: Boolean,
            default: false,
        },
        referralCode: {
            type: String,
            unique: true,
        },
        // Cloudinary URL of the customer's photo; unset when they have none.
        profileImage: {
            type: String,
            trim: true,
        },
    },
    { timestamps: true },
);

userSchema.pre('save', function () {
    if (this.isNew && !this.referralCode) {
        this.referralCode = generateReferralCode();
    }
});

module.exports = mongoose.model('User', userSchema);
