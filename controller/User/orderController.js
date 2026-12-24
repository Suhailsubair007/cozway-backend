const mongoose = require('mongoose');
const Order = require('../../model/order');
const Cart = require('../../model/cart');
const Wallet = require('../../model/Wallet');
const Address = require('../../model/Addres');
const Payment = require('../../model/Payment');
const razorpay = require('../../services/razorpay');
const {
    updateOrderItemIf,
    hasPaidForItem,
    getRefundAmount,
    restockItem,
    refundToWallet,
} = require('../../Helper/orderHelpers');
const {
    SHIPPING_FEE,
    COD_LIMIT,
    lineTotalOf,
    isOrderable,
    findOrderableProduct,
    priceItems,
    takeStock,
    removeFromCart,
} = require('../../Helper/checkoutHelpers');
const {
    evaluateCoupon,
    countCouponUse,
} = require('../../Helper/couponHelpers');
const {
    toPaise,
    newPayment,
    checkoutOptions,
} = require('../../Helper/paymentHelpers');
const { roundMoney } = require('../../Helper/salesRules');
const { runInTransaction, HttpError } = require('../../utils/transaction');

const PAYMENT_METHODS = ['Cash on Delivery', 'Wallet', 'RazorPay'];

// req.user is the logged-in customer's id (middleware/userAuth.js).
const isOrderOwner = (req, order) => req.user === String(order.userId);

// The checkout page's items, priced from the products as they are now (what
// createOrder will charge), with quantities capped at the stock left.
// Items that can't be bought at all are left out.
const getCheckoutCartItems = async (req, res) => {
    try {
        const { userId } = req.params;

        const cartItems = await Cart.findOne({ userId }).populate({
            path: 'products.productId',
            populate: [
                {
                    path: 'category',
                    select: 'name is_active',
                },
                {
                    path: 'offer',
                    select: 'offer_value',
                },
            ],
        });

        if (!cartItems) {
            return res.status(404).json({ message: 'Cart not found' });
        }

        const filtered = cartItems.products.filter((item) => {
            const product = item.productId;
            if (item.quantity <= 0 || !isOrderable(product)) return false;
            const sizeData = product.sizes.find((s) => s.size === item.size);
            // Shown as it can be bought; not saved to the cart.
            item.quantity = Math.min(item.quantity, sizeData?.stock ?? 0);
            if (item.quantity <= 0) return false;

            const offerValue = Number(product.offer?.offer_value) || 0;
            item.price = product.price;
            item.offerPrice = product.offerPrice;
            item.totalProductPrice = lineTotalOf(product, item.quantity);
            item.discount =
                (product.price
                    ? ((product.price - product.offerPrice) / product.price) *
                      100
                    : 0) + offerValue;
            return true;
        });

        const totalCartPrice = roundMoney(
            filtered.reduce((total, item) => total + item.totalProductPrice, 0),
        );

        res.status(200).json({
            success: true,
            message: 'CHECKOUT CART ITEMS FETCHED',
            products: filtered,
            totalCartPrice,
        });
    } catch (error) {
        console.error('Error fetching checkout cart items:', error);
        res.status(500).json({ message: 'Server error' });
    }
};

const checkStockAvailability = async (req, res) => {
    try {
        const { order_items } = req.body;

        for (const item of order_items) {
            const product = await findOrderableProduct(
                item.productId?._id ?? item.productId,
            );

            if (!isOrderable(product)) {
                return res.status(400).json({
                    success: false,
                    message: `The product ${item.productId?.name ?? ''} is no longer available.`,
                });
            }

            const currentProduct = product.sizes.find(
                (s) => s.size === item.size,
            );
            if (!currentProduct || currentProduct.stock < item.quantity) {
                return res.status(400).json({
                    success: false,
                    message: `Currently, the quantity of ${product.name} for size ${item.size} is out of stock!`,
                });
            }
        }

        return res.status(200).json({
            success: true,
            message: 'All items are in stock',
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: 'Error checking stock availability',
            error: error.message,
        });
    }
};

// Places an order. The browser says only what to buy (product, size and
// quantity), where to send it, how to pay and which coupon to use; every
// price, discount and total is worked out here from the products as they
// are now. For RazorPay the order waits for its payment: the response
// carries what Checkout needs, and only Razorpay's confirmation marks it
// paid (Helper/paymentHelpers.js).
const createOrder = async (req, res) => {
    try {
        const userId = req.user;
        const {
            items,
            address_id,
            payment_method,
            coupon: couponCode,
            expected_total,
        } = req.body;

        if (!PAYMENT_METHODS.includes(payment_method)) {
            throw new HttpError(400, 'Choose a payment method');
        }
        if (payment_method === 'RazorPay' && !razorpay.isConfigured()) {
            throw new HttpError(
                503,
                'Online payment is not available right now. Please choose another payment method.',
            );
        }

        const address = mongoose.isValidObjectId(address_id)
            ? await Address.findOne({ _id: address_id, user: userId }).lean()
            : null;
        if (!address) {
            throw new HttpError(400, 'Choose a delivery address');
        }

        const { lines, subtotal, productSavings } = await priceItems(items);
        const applied = couponCode
            ? await evaluateCoupon({ code: couponCode, userId, subtotal })
            : null;
        const couponDiscount = applied?.discountAmount ?? 0;
        const total = roundMoney(subtotal - couponDiscount + SHIPPING_FEE);

        if (total <= 0) {
            throw new HttpError(400, 'Cannot place the order');
        }
        // The customer agreed to the total the checkout showed. If it changed
        // since (an offer ended, a price was edited), they see it first.
        if (
            expected_total !== undefined &&
            !(Math.abs(Number(expected_total) - total) < 0.01)
        ) {
            return res.status(409).json({
                success: false,
                code: 'PRICE_CHANGED',
                message:
                    'Prices in your cart have changed. Please check your order and try again.',
                total,
            });
        }
        if (payment_method === 'Cash on Delivery' && total > COD_LIMIT) {
            throw new HttpError(
                400,
                `Cash on delivery is available for orders up to ₹${COD_LIMIT}`,
            );
        }

        const orderData = {
            _id: new mongoose.Types.ObjectId(),
            order_id: Order.newOrderNumber(),
            userId,
            order_items: lines.map((line) => ({
                product: line.product._id,
                selectedSize: line.size,
                quantity: line.quantity,
                price: line.unitPrice,
                totalProductPrice: line.total,
                order_status: 'pending',
            })),
            total_amount: subtotal,
            // A copy, so later edits to the saved address don't change it.
            shipping_address: {
                name: address.name,
                phone: address.phone,
                alternatePhone: address.alternatePhone,
                address: address.address,
                landmark: address.landmark,
                city: address.city,
                district: address.district,
                state: address.state,
                pincode: address.pincode,
            },
            payment_method,
            // Wallet orders are paid from the wallet below; cash on delivery
            // when an item is delivered (Admin/orderController.js); RazorPay
            // when Razorpay confirms the payment.
            payment_status: payment_method === 'Wallet' ? 'Paid' : 'Pending',
            total_discount: roundMoney(productSavings + couponDiscount),
            coupon_discount: couponDiscount,
            total_price_with_discount: total,
            shipping_fee: SHIPPING_FEE,
            coupon: applied ? applied.coupon.code : null,
        };

        // A network call, so before the transaction (which may be retried).
        // If the transaction then fails, the Razorpay order is simply never
        // paid.
        let razorpayOrder = null;
        if (payment_method === 'RazorPay') {
            try {
                razorpayOrder = await razorpay.createOrder({
                    amount: toPaise(total),
                    receipt: orderData.order_id,
                    notes: { purpose: 'order', order_id: orderData.order_id },
                });
            } catch (err) {
                console.error('Razorpay order creation failed:', err.message);
                throw new HttpError(
                    502,
                    "Couldn't start the payment. Please try again.",
                );
            }
            orderData.razorpay_order_id = razorpayOrder.id;
        }

        // The order, stock, cart, wallet, coupon and payment record change
        // together: if any step fails (e.g. a size sold out a moment ago),
        // none of them do.
        const { order, payment } = await runInTransaction(async () => {
            const order = await Order.create(orderData);
            await takeStock(lines);
            await removeFromCart(userId, lines);

            if (payment_method === 'Wallet') {
                // Only while the balance covers it, so two orders at once
                // can't take the wallet below zero.
                const charged = await Wallet.updateOne(
                    { user: userId, balance: { $gte: total } },
                    {
                        $inc: { balance: -total },
                        $push: {
                            transactions: {
                                order_id: order._id,
                                transaction_date: new Date(),
                                transaction_type: 'debit',
                                transaction_status: 'completed',
                                amount: total,
                            },
                        },
                    },
                );
                if (charged.modifiedCount !== 1) {
                    throw new HttpError(400, 'Insufficient wallet balance');
                }
            }

            if (applied) {
                await countCouponUse(applied.coupon.code, userId);
            }

            const payment = razorpayOrder
                ? await Payment.create(
                      newPayment({
                          user: userId,
                          purpose: 'order',
                          order: order._id,
                          razorpayOrder,
                      }),
                  )
                : null;
            return { order, payment };
        });

        return res.status(201).json({
            success: true,
            message: payment
                ? 'Order placed, waiting for payment'
                : 'Order Placed',
            order,
            payment: payment
                ? await checkoutOptions(payment, {
                      description: `Order ${order.order_id}`,
                      name: address.name,
                      contact: address.phone,
                  })
                : null,
        });
    } catch (error) {
        if (error instanceof HttpError) {
            return res
                .status(error.status)
                .json({ success: false, message: error.message });
        }
        console.error(error);
        return res.status(500).json({
            success: false,
            message: 'Failed to place order',
        });
    }
};

//get the order details in the my orders page also pagination applied here...
const getUserOrders = async (req, res) => {
    try {
        const { userId } = req.params;
        const page = parseInt(req.query.page);
        const limit = parseInt(req.query.limit);
        const skip = (page - 1) * limit;

        const totalOrders = await Order.countDocuments({ userId });
        const totalPages = Math.ceil(totalOrders / limit);

        const orders = await Order.find({ userId })
            .populate({
                path: 'order_items.product',
                model: 'Product',
                select: 'name price images category',
                populate: {
                    path: 'category',
                    select: 'name',
                },
            })
            .skip(skip)
            .limit(limit)
            .sort({ placed_at: -1 });

        if (!orders.length) {
            return res.status(404).json({
                success: false,
                message: 'No orders found for this user',
            });
        }

        res.status(200).json({
            success: true,
            message: 'User orders fetched successfully',
            orders,
            currentPage: page,
            totalPages,
            totalOrders,
        });
    } catch (error) {
        console.error('Error fetching user orders:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
            error,
        });
    }
};

//Detailed display of order......
const getOrderById = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findOne({ _id: orderId }).populate({
            path: 'order_items.product',
            model: 'Product',
            select: 'name price offerPrice images category offer',
            populate: [
                {
                    path: 'offer',
                    select: 'name offer_value',
                },
                {
                    path: 'category',
                    select: 'name',
                },
            ],
        });

        if (!order || !isOrderOwner(req, order)) {
            return res
                .status(404)
                .json({ success: false, message: 'Order not found' });
        }
        res.status(200).json({
            success: true,
            message: 'Order fetched successfully',
            order,
        });
    } catch (error) {
        console.error('Error fetching order:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
            error: error.message,
        });
    }
};

const cancelOrder = async (req, res) => {
    try {
        const { orderId, productId } = req.params;
        const order = await Order.findById(orderId);
        if (!order || !isOrderOwner(req, order)) {
            return res.status(404).json({
                success: false,
                message: 'Order not found.',
            });
        }

        const orderItem = order.order_items.find(
            (item) => item._id.toString() === productId,
        );

        if (!orderItem) {
            return res.status(404).json({
                success: false,
                message: 'Product not found in order...',
            });
        }
        if (orderItem.order_status === 'cancelled') {
            return res.status(400).json({
                success: false,
                message: 'Order is already canceled.',
            });
        }
        if (orderItem.order_status !== 'pending') {
            return res.status(400).json({
                success: false,
                message: 'Cannot cancel shipped or delivered products',
            });
        }
        // An unpaid RazorPay order can be cancelled too: nothing was paid,
        // so nothing is refunded, and its stock goes back. If the payment
        // still arrives, Helper/paymentHelpers.js refunds the item then.

        // Decided before the item changes: see hasPaidForItem.
        const refundAmount = hasPaidForItem(order, orderItem)
            ? getRefundAmount(order, orderItem)
            : 0;

        // The status, stock and refund change together, or not at all.
        const cancelled = await runInTransaction(async () => {
            // Only cancel if nobody (e.g. the admin) changed the item or the
            // payment status meanwhile, so the stock and refund go back once.
            const changed = await updateOrderItemIf(
                orderId,
                productId,
                { order_status: 'pending' },
                { 'order_items.$.order_status': 'cancelled' },
                { payment_status: order.payment_status },
            );
            if (!changed) return false;

            await restockItem(orderItem);
            if (refundAmount > 0) {
                await refundToWallet(order, refundAmount);
            }
            return true;
        });
        if (!cancelled) {
            return res.status(409).json({
                success: false,
                message:
                    'This product was just updated. Refresh and try again.',
            });
        }

        res.status(200).json({
            success: true,
            message:
                'Order canceled, stock updated, and wallet refunded successfully.',
        });
    } catch (error) {
        console.error('Error canceling order:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to cancel order',
            error: error.message,
        });
    }
};

const returnRequest = async (req, res) => {
    try {
        const { productId, orderId } = req.params;
        const { returnReason, returnComments } = req.body;

        const order = await Order.findOne({ _id: orderId });

        if (!order || !isOrderOwner(req, order)) {
            return res.status(404).json({
                sucess: false,
                message: 'Order not found..',
            });
        }

        const product = order.order_items.find(
            (item) => item._id.toString() === productId,
        );

        if (!product) {
            return res.status(404).json({
                sucess: false,
                message: 'product not found..',
            });
        }

        if (product.return_request.is_requested) {
            return res.status(400).json({
                sucess: false,
                message: 'Return request alredy exist..',
            });
        }

        if (product.order_status !== 'delivered') {
            return res.status(400).json({
                success: false,
                message: 'Only delivered products can be returned.',
            });
        }

        const returnDetails = {
            is_requested: true,
            reason: returnReason,
            comment: returnComments,
            is_approved: false,
            is_response_send: false,
        };
        const requested = await updateOrderItemIf(
            orderId,
            productId,
            {
                order_status: 'delivered',
                'return_request.is_requested': { $ne: true },
            },
            { 'order_items.$.return_request': returnDetails },
        );
        if (!requested) {
            return res.status(409).json({
                success: false,
                message:
                    'This product was just updated. Refresh and try again.',
            });
        }
        product.return_request = returnDetails;

        res.status(200).json({
            success: true,
            message: 'Return request submitted successfully.',
            order,
        });
    } catch (error) {
        console.error('Error requesting return:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to request the return',
            error: error.message,
        });
    }
};

module.exports = {
    createOrder,
    getCheckoutCartItems,
    getUserOrders,
    getOrderById,
    cancelOrder,
    returnRequest,
    checkStockAvailability,
};
