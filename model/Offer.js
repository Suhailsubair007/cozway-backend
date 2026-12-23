const mongoose = require('mongoose');

const offerSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            unique: true,
            trim: true,
        },
        // Percentage off the product's offer price.
        offer_value: {
            type: Number,
            required: true,
            min: [0, 'Offer value cannot be negative'],
            max: [100, 'Offer value cannot be more than 100%'],
        },
        target_type: {
            type: String,
            enum: ['product', 'category'],
            required: true,
        },
        target_id: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
        },
        target_name: {
            type: String,
            required: true,
        },
        end_date: {
            type: Date,
            required: true,
        },
    },
    { timestamps: true },
);

// One offer per product or category. Leading with target_id also serves lookups that omit target_type.
offerSchema.index({ target_id: 1, target_type: 1 }, { unique: true });

// MongoDB deletes the offer once end_date passes. That bypasses the offer helpers, so products
// keep a reference to the deleted offer (it populates as null) and don't fall back to a category offer.
offerSchema.index({ end_date: 1 }, { expireAfterSeconds: 0 });

const Offer = mongoose.model('Offer', offerSchema);

module.exports = Offer;
