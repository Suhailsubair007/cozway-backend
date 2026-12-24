// Coupon rules, shared by "apply coupon" at checkout (a quote) and by placing
// the order, which works the discount out again from the server's own
// subtotal, so the two always agree and the browser can't set the discount.
const Coupon = require('../model/coupun');
const { hasEnded } = require('../utils/storeDate');
const { HttpError } = require('../utils/transaction');

// The discount `code` gives `userId` on `subtotal` rupees.
// Returns { coupon, discountAmount }; throws HttpError when it doesn't apply.
const evaluateCoupon = async ({ code, userId, subtotal }) => {
    if (typeof code !== 'string' || !code.trim()) {
        throw new HttpError(400, 'Enter a coupon code');
    }
    if (!Number.isFinite(subtotal) || subtotal <= 0) {
        throw new HttpError(400, 'Invalid cart subtotal');
    }

    const coupon = await Coupon.findOne({ code: code.trim().toUpperCase() });
    if (!coupon) {
        throw new HttpError(404, 'Coupon not found');
    }

    // A coupon works until the end of its last day in India.
    if (hasEnded(coupon.expiration_date)) {
        throw new HttpError(400, 'Coupon has expired');
    }

    const userUsage = coupon.users_applied.find(
        (u) => u.user && u.user.toString() === String(userId),
    );
    if (
        userUsage &&
        coupon.usage_limit &&
        userUsage.used_count >= coupon.usage_limit
    ) {
        throw new HttpError(400, 'Coupon usage limit reached for this user');
    }

    if (subtotal < coupon.min_purchase_amount) {
        throw new HttpError(
            400,
            `Minimum purchase amount of ${coupon.min_purchase_amount} is required to apply this coupon`,
        );
    }

    let discountAmount =
        coupon.discount_type === 'percentage'
            ? Math.ceil((subtotal * coupon.discount_value) / 100)
            : coupon.discount_value;
    if (coupon.max_discount_amount) {
        discountAmount = Math.min(discountAmount, coupon.max_discount_amount);
    }
    // Never more than the cart itself.
    discountAmount = Math.min(discountAmount, subtotal);

    return { coupon, discountAmount };
};

// Counts one use of the coupon by the customer. Call inside the order's
// transaction.
const countCouponUse = async (code, userId) => {
    // One more use for a customer who used it before...
    const counted = await Coupon.updateOne(
        { code, 'users_applied.user': userId },
        { $inc: { 'users_applied.$.used_count': 1 } },
    );
    // ...or their first use.
    if (counted.modifiedCount === 0) {
        await Coupon.updateOne(
            { code, 'users_applied.user': { $ne: userId } },
            { $push: { users_applied: { user: userId, used_count: 1 } } },
        );
    }
};

// Gives the use back, for an order that was never paid for.
const releaseCouponUse = async (code, userId) => {
    await Coupon.updateOne(
        {
            code,
            users_applied: {
                $elemMatch: { user: userId, used_count: { $gt: 0 } },
            },
        },
        { $inc: { 'users_applied.$.used_count': -1 } },
    );
};

module.exports = { evaluateCoupon, countCouponUse, releaseCouponUse };
