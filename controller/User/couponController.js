const Coupon = require('../../model/coupun');
const { notEndedFilter } = require('../../utils/storeDate');
const { evaluateCoupon } = require('../../Helper/couponHelpers');
const { HttpError } = require('../../utils/transaction');

//POST - Apply coupen controller
// A quote for the checkout page. Placing the order works the discount out
// again from the server's own subtotal (controller/User/orderController.js).
const applyCoupon = async (req, res) => {
    try {
        const { coupon, discountAmount } = await evaluateCoupon({
            code: req.body.code,
            // Usage is counted for the signed-in user, not an id from the request.
            userId: req.user,
            subtotal: Number(req.body.subtotal),
        });

        // Other customers' usage isn't theirs to see.
        const { users_applied, ...couponDetails } = coupon.toObject();

        return res.status(200).json({
            coupon: couponDetails,
            discountAmount,
            message: 'Coupon applied successfully',
        });
    } catch (error) {
        if (error instanceof HttpError) {
            return res.status(error.status).json({ message: error.message });
        }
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
