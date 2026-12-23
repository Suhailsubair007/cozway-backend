const mongoose = require('mongoose');

const addressSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
        },
        phone: {
            type: String,
            required: true,
            match: [/^\d{10}$/, 'Phone number must be 10 digits'],
        },
        address: {
            type: String,
            required: true,
        },
        district: {
            type: String,
            required: true,
        },
        state: {
            type: String,
            required: true,
        },
        city: {
            type: String,
            required: true,
        },
        alternatePhone: {
            type: String,
            match: [/^\d{10}$/, 'Alternate phone number must be 10 digits'],
        },
        landmark: {
            type: String,
        },
        pincode: {
            type: String,
            match: [/^\d{6}$/, 'Pincode must be 6 digits'],
        },
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },
    },
    { timestamps: true },
);

const Address = mongoose.model('Address', addressSchema);

module.exports = Address;
