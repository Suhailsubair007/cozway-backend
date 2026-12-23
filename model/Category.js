const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            unique: true,
            trim: true,
        },
        description: {
            type: String,
        },
        // Optional cover image (Cloudinary URL), cropped to 3:4.
        image: {
            type: String,
            trim: true,
            default: null,
        },
        is_active: {
            type: Boolean,
            default: true,
        },
    },
    { timestamps: true },
);

module.exports = mongoose.model('Category', categorySchema);
