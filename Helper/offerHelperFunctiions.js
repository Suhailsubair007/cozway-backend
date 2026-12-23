const Product = require('../model/Product');
const Offer = require('../model/Offer');
const { notEndedFilter } = require('../utils/storeDate');

// Points every product matching `productFilter` at the offer it should carry:
// its own offer or its category's, whichever is bigger (the category offer
// wins a tie). Offers whose end date has passed are ignored, so a product
// falls back to the other offer, or to none.
async function refreshProductOffers(productFilter, now = new Date()) {
    const products = await Product.find(productFilter, {
        _id: 1,
        category: 1,
        offer: 1,
    }).lean();
    if (products.length === 0) return;

    const categoryIds = [
        ...new Map(
            products
                .filter((p) => p.category)
                .map((p) => [String(p.category), p.category]),
        ).values(),
    ];
    const offers = await Offer.find(
        {
            end_date: notEndedFilter(now),
            $or: [
                {
                    target_type: 'product',
                    target_id: { $in: products.map((p) => p._id) },
                },
                { target_type: 'category', target_id: { $in: categoryIds } },
            ],
        },
        { _id: 1, target_type: 1, target_id: 1, offer_value: 1 },
    ).lean();

    const offerFor = new Map(
        offers.map((o) => [`${o.target_type}:${o.target_id}`, o]),
    );

    const updates = [];
    for (const product of products) {
        const categoryOffer = offerFor.get(`category:${product.category}`);
        const productOffer = offerFor.get(`product:${product._id}`);
        let best = categoryOffer || null;
        if (
            productOffer &&
            (!best || productOffer.offer_value > best.offer_value)
        ) {
            best = productOffer;
        }

        const bestId = best ? best._id : null;
        if (String(product.offer ?? null) !== String(bestId)) {
            updates.push({
                updateOne: {
                    filter: { _id: product._id },
                    update: { $set: { offer: bestId } },
                },
            });
        }
    }

    if (updates.length > 0) {
        await Product.bulkWrite(updates);
    }
}

// Call these after an offer is added or deleted. Each one recomputes the
// affected products from the offers in the database, so the order of calls
// doesn't matter and running one twice is harmless.
async function applyProductOffer(productId) {
    await refreshProductOffers({ _id: productId });
}

async function applyCategoryOffer(categoryId) {
    await refreshProductOffers({ category: categoryId });
}

async function removeProductOffer(productId) {
    await refreshProductOffers({ _id: productId });
}

async function removeCategoryOffer(categoryId) {
    await refreshProductOffers({ category: categoryId });
}

module.exports = {
    refreshProductOffers,
    applyProductOffer,
    applyCategoryOffer,
    removeProductOffer,
    removeCategoryOffer,
};
