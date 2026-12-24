const mongoose = require('mongoose');
const Review = require('../../model/Review');
const Order = require('../../model/order');
const Product = require('../../model/Product');
// Registers the model that populate('user') reads the reviewer's name from.
require('../../model/User');

const PAGE_SIZE = 10;
const MIN_LENGTH = 10;
const MAX_LENGTH = 1000;

// Only customers who received the shirt may review it. A returned item was
// delivered first, so it counts too.
const hasReceived = (userId, productId) =>
    Order.exists({
        userId,
        order_items: {
            $elemMatch: {
                product: productId,
                order_status: { $in: ['delivered', 'returned'] },
            },
        },
    });

// "Suhail Subair" -> "Suhail S.": enough to be personal, not the full name.
const shortName = (name) => {
    const parts = String(name ?? '')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (parts.length === 0) return 'Customer';
    if (parts.length === 1) return parts[0];
    return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
};

const toReview = (review, userId) => ({
    _id: review._id,
    rating: review.rating,
    description: review.description,
    name: shortName(review.user?.name),
    createdAt: review.createdAt,
    updatedAt: review.updatedAt,
    isMine: String(review.user?._id ?? review.user) === userId,
});

// Average, count and how many reviews gave each star rating.
const getSummary = async (productId) => {
    const groups = await Review.aggregate([
        { $match: { product: new mongoose.Types.ObjectId(productId) } },
        { $group: { _id: '$rating', count: { $sum: 1 } } },
    ]);
    const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let count = 0;
    let total = 0;
    for (const { _id: rating, count: n } of groups) {
        breakdown[rating] = n;
        count += n;
        total += rating * n;
    }
    return {
        count,
        average: count ? Math.round((total / count) * 10) / 10 : 0,
        breakdown,
    };
};

// GET /users/reviews/:productId?page=1
// The product's reviews, newest first, with the summary, the customer's own
// review and whether they may write one.
const getProductReviews = async (req, res) => {
    try {
        const { productId } = req.params;
        if (!mongoose.isValidObjectId(productId)) {
            return res.status(400).json({ message: 'Invalid product' });
        }
        const userId = req.user;
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

        const [summary, reviews, myReview, received] = await Promise.all([
            getSummary(productId),
            Review.find({ product: productId })
                .sort({ createdAt: -1, _id: -1 })
                .skip((page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .populate('user', 'name')
                .lean(),
            Review.findOne({ product: productId, user: userId })
                .populate('user', 'name')
                .lean(),
            hasReceived(userId, productId),
        ]);

        return res.status(200).json({
            summary,
            reviews: reviews.map((review) => toReview(review, userId)),
            page,
            hasMore: page * PAGE_SIZE < summary.count,
            myReview: myReview ? toReview(myReview, userId) : null,
            canReview: Boolean(received),
        });
    } catch (error) {
        console.error('Error fetching reviews:', error);
        return res.status(500).json({ message: 'Server error' });
    }
};

// POST /users/reviews/:productId { rating, description }
// Writes the customer's review of a shirt they received, or updates it.
const saveReview = async (req, res) => {
    try {
        const { productId } = req.params;
        if (!mongoose.isValidObjectId(productId)) {
            return res.status(400).json({ message: 'Invalid product' });
        }
        const userId = req.user;
        const rating = Number(req.body.rating);
        const description =
            typeof req.body.description === 'string'
                ? req.body.description.trim()
                : '';

        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
            return res
                .status(400)
                .json({ message: 'Choose a rating from 1 to 5 stars' });
        }
        if (description.length < MIN_LENGTH) {
            return res.status(400).json({
                message: `Write at least ${MIN_LENGTH} characters`,
            });
        }
        if (description.length > MAX_LENGTH) {
            return res.status(400).json({
                message: `Keep your review under ${MAX_LENGTH} characters`,
            });
        }

        const product = await Product.exists({ _id: productId });
        if (!product) {
            return res.status(404).json({ message: 'Product not found' });
        }
        if (!(await hasReceived(userId, productId))) {
            return res.status(403).json({
                message: 'Only customers who received this shirt can review it',
            });
        }

        const existing = await Review.exists({
            product: productId,
            user: userId,
        });
        const review = await Review.findOneAndUpdate(
            { product: productId, user: userId },
            { rating, description },
            { upsert: true, returnDocument: 'after', runValidators: true },
        ).populate('user', 'name');

        return res.status(existing ? 200 : 201).json({
            message: existing ? 'Review updated' : 'Review posted',
            review: toReview(review.toObject(), userId),
        });
    } catch (error) {
        // Two saves at once can both try to insert; the unique index keeps one.
        if (error.code === 11000) {
            return res.status(409).json({
                message: 'Your review was just saved. Reload to see it.',
            });
        }
        console.error('Error saving review:', error);
        return res.status(500).json({ message: 'Server error' });
    }
};

// DELETE /users/reviews/:productId
// Removes the customer's own review of the shirt.
const deleteReview = async (req, res) => {
    try {
        const { productId } = req.params;
        if (!mongoose.isValidObjectId(productId)) {
            return res.status(400).json({ message: 'Invalid product' });
        }
        const result = await Review.deleteOne({
            product: productId,
            user: req.user,
        });
        if (result.deletedCount === 0) {
            return res.status(404).json({ message: 'Review not found' });
        }
        return res.status(200).json({ message: 'Review deleted' });
    } catch (error) {
        console.error('Error deleting review:', error);
        return res.status(500).json({ message: 'Server error' });
    }
};

module.exports = {
    getProductReviews,
    saveReview,
    deleteReview,
};
