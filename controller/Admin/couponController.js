const mongoose = require('mongoose');
const Coupon = require('../../model/coupun');
const { endOfIndiaDay, hasEnded } = require('../../utils/storeDate');

// Same limit as the admin form.
const MAX_PERCENT = 80;

const isBlank = (value) =>
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '');

// Number(value), or NaN for blanks (Number('') would be 0).
const toNumber = (value) => (isBlank(value) ? NaN : Number(value));

// Checks the add/edit coupon form. Returns { error } or the cleaned values.
// Maximum discount and usage limit may be left out (no cap, no limit).
const readCouponInput = (body) => {
    const {
        code,
        description,
        discount_type,
        discount_value,
        min_purchase_amount,
        max_discount_amount,
        expiration_date,
        usage_limit,
    } = body;

    if (typeof code !== 'string' || !code.trim()) {
        return { error: 'Coupon code is required.' };
    }
    const cleanCode = code.trim().toUpperCase();
    if (!/^[A-Z0-9]+$/.test(cleanCode)) {
        return { error: 'Coupon code can only contain letters and numbers.' };
    }

    if (!isBlank(description) && typeof description !== 'string') {
        return { error: 'Description must be text.' };
    }

    if (discount_type !== 'percentage' && discount_type !== 'fixed') {
        return { error: 'Discount type must be percentage or fixed.' };
    }

    const discountValue = toNumber(discount_value);
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
        return { error: 'Discount value must be more than 0.' };
    }
    if (discount_type === 'percentage' && discountValue > MAX_PERCENT) {
        return {
            error: `A percentage discount cannot be more than ${MAX_PERCENT}%.`,
        };
    }

    const minPurchase = toNumber(min_purchase_amount);
    if (!Number.isFinite(minPurchase) || minPurchase <= 0) {
        return { error: 'Minimum purchase amount must be more than 0.' };
    }
    // Keeps the order total above zero: the cart is at least the minimum.
    if (discount_type === 'fixed' && discountValue >= minPurchase) {
        return {
            error: 'A fixed discount must be less than the minimum purchase amount.',
        };
    }

    let maxDiscount = null;
    if (!isBlank(max_discount_amount)) {
        maxDiscount = Number(max_discount_amount);
        if (!Number.isFinite(maxDiscount) || maxDiscount <= 0) {
            return { error: 'Maximum discount amount must be more than 0.' };
        }
    }

    let usageLimit = null;
    if (!isBlank(usage_limit)) {
        usageLimit = Number(usage_limit);
        if (!Number.isInteger(usageLimit) || usageLimit < 1) {
            return {
                error: 'Usage limit must be a whole number of at least 1.',
            };
        }
    }

    // Saved as the end of the chosen day in India, so the coupon works for
    // the whole of its last day.
    const expiresAt = endOfIndiaDay(expiration_date);
    if (!expiresAt) {
        return { error: 'Expiration date is required.' };
    }
    if (hasEnded(expiresAt)) {
        return { error: 'Expiration date cannot be in the past.' };
    }

    return {
        values: {
            code: cleanCode,
            description: isBlank(description) ? '' : description.trim(),
            discount_type,
            discount_value: discountValue,
            min_purchase_amount: minPurchase,
            max_discount_amount: maxDiscount,
            expiration_date: expiresAt,
            usage_limit: usageLimit,
        },
    };
};

// 400 with a readable message for bad input that got past readCouponInput;
// null for anything else.
const inputErrorMessage = (error) => {
    if (error.code === 11000) return 'Coupon code already exists.';
    if (error.name === 'ValidationError') {
        return Object.values(error.errors)[0].message;
    }
    if (error.name === 'CastError') return `Invalid ${error.path}.`;
    return null;
};

//POST--Add a new coupen discount....
const addCoupon = async (req, res) => {
    try {
        const { error, values } = readCouponInput(req.body);
        if (error) {
            return res.status(400).json({ message: error });
        }

        const existingCoupon = await Coupon.findOne({ code: values.code });
        if (existingCoupon) {
            return res.status(400).json({
                message: 'Coupon code already exists.',
            });
        }

        const newCoupon = new Coupon(values);

        await newCoupon.save();
        return res.status(201).json({
            message: 'Coupon added successfully',
            coupon: newCoupon,
        });
    } catch (error) {
        const message = inputErrorMessage(error);
        if (message) {
            return res.status(400).json({ message });
        }
        console.error(error);
        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};

//DELETE---To delete the ccoupen...
const deleteCoupon = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ message: 'Invalid coupon id' });
        }

        const coupon = await Coupon.findOneAndDelete({ _id: id });

        if (!coupon) {
            return res.status(404).json({
                message: 'Coupon not found',
            });
        }

        return res.status(200).json({
            message: 'Coupon deleted successfully',
            // coupon: coupon
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};

//GET---To Display the coupens in table in the admin side...
const getAllCoupons = async (req, res) => {
    try {
        const coupons = await Coupon.find();

        return res.status(200).json({
            message: 'Coupons fetched...',
            coupons: coupons,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};

const getCouponById = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ message: 'Invalid coupon id' });
        }
        const coupon = await Coupon.findById(id);

        if (!coupon) {
            return res.status(404).json({
                message: 'Coupon not found',
            });
        }

        return res.status(200).json({
            message: 'Coupon fetched successfully',
            coupon: coupon,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};

// PUT - Edit coupon details
const editCoupon = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ message: 'Invalid coupon id' });
        }

        const coupon = await Coupon.findById(id);

        if (!coupon) {
            return res.status(404).json({
                message: 'Coupon not found',
            });
        }

        const { error, values } = readCouponInput(req.body);
        if (error) {
            return res.status(400).json({ message: error });
        }

        const existingCoupon = await Coupon.findOne({
            code: values.code,
            _id: { $ne: coupon._id },
        });
        if (existingCoupon) {
            return res.status(400).json({
                message: 'Coupon code already exists.',
            });
        }

        coupon.set(values);

        await coupon.save();

        return res.status(200).json({
            message: 'Coupon updated successfully',
            coupon: coupon,
        });
    } catch (error) {
        const message = inputErrorMessage(error);
        if (message) {
            return res.status(400).json({ message });
        }
        console.error(error);
        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};
module.exports = {
    addCoupon,
    deleteCoupon,
    getAllCoupons,
    editCoupon,
    getCouponById,
};
