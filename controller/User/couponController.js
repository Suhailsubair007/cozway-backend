const Coupon = require('../../model/coupun');
const { hasEnded, notEndedFilter } = require('../../utils/storeDate');

// The signed-in user's id. verifyUser sets req.user to the id from the access
// token, or to the user document after a token refresh.
const currentUserId = (req) => String(req.user?._id ?? req.user ?? '');

//POST - Apply coupen controller
const applyCoupon = async (req, res) => {
    try {
        const { code } = req.body;
        const subtotal = Number(req.body.subtotal);
        // Usage is counted for the signed-in user, not an id from the request.
        const userId = currentUserId(req);

        if (typeof code !== 'string' || !code.trim()) {
            return res.status(400).json({
                message: 'Enter a coupon code',
            });
        }
        if (!Number.isFinite(subtotal) || subtotal <= 0) {
            return res.status(400).json({
                message: 'Invalid cart subtotal',
            });
        }

        const coupon = await Coupon.findOne({
            code: code.trim().toUpperCase(),
        });

        if (!coupon) {
            return res.status(404).json({
                message: 'Coupon not found',
            });
        }

        // A coupon works until the end of its last day in India.
        if (hasEnded(coupon.expiration_date)) {
            return res.status(400).json({
                message: 'Coupon has expired',
            });
        }

        const userUsage = coupon.users_applied.find(
            (u) => u.user && u.user.toString() === userId,
        );

        if (
            userUsage &&
            coupon.usage_limit &&
            userUsage.used_count >= coupon.usage_limit
        ) {
            return res.status(400).json({
                message: 'Coupon usage limit reached for this user',
            });
        }

        if (subtotal < coupon.min_purchase_amount) {
            return res.status(400).json({
                message: `Minimum purchase amount of ${coupon.min_purchase_amount} is required to apply this coupon`,
            });
        }

        let discountAmount;
        if (coupon.discount_type === 'percentage') {
            discountAmount = Math.ceil(
                (subtotal * coupon.discount_value) / 100,
            );
            if (coupon.max_discount_amount) {
                discountAmount = Math.min(
                    discountAmount,
                    coupon.max_discount_amount,
                );
            }
        } else {
            discountAmount = coupon.discount_value;
            if (coupon.max_discount_amount) {
                discountAmount = Math.min(
                    discountAmount,
                    coupon.max_discount_amount,
                );
            }
        }
        // Never more than the cart itself.
        discountAmount = Math.min(discountAmount, subtotal);

        // Other customers' usage isn't theirs to see.
        const { users_applied, ...couponDetails } = coupon.toObject();

        return res.status(200).json({
            coupon: couponDetails,
            discountAmount,
            message: 'Coupon applied successfully',
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};

//Get coupen controller
const getCoupens = async (req, res) => {
    try {
        // Only coupons that can still be used, without other customers' usage.
        const coupens = await Coupon.find(
            { expiration_date: notEndedFilter() },
            { users_applied: 0 },
        );

        res.status(200).json({
            sucess: true,
            message: 'fetched...',
            coupens,
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            sucess: false,
            message: 'Failed to load coupons',
        });
    }
};

module.exports = {
    applyCoupon,
    getCoupens,
};
