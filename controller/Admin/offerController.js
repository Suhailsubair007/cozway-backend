const mongoose = require('mongoose');
const Offer = require('../../model/Offer');
const Category = require('../../model/Category');
const Product = require('../../model/Product');
const {
    applyCategoryOffer,
    applyProductOffer,
    removeCategoryOffer,
    removeProductOffer,
} = require('../../Helper/offerHelperFunctiions');
const { endOfIndiaDay, hasEnded } = require('../../utils/storeDate');
const { runInTransaction } = require('../../utils/transaction');

// Same limit as the admin form.
const MAX_OFFER_PERCENT = 80;

// GET- Controller for get all the offers for
const getOffers = async (req, res) => {
    try {
        const offers = await Offer.find({});

        const categoryOffers = offers.filter(
            (offer) => offer.target_type === 'category',
        );
        const productOffers = offers.filter(
            (offer) => offer.target_type === 'product',
        );

        res.status(200).json({
            success: true,
            message: 'Success',
            categoryOffers,
            productOffers,
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
};

// Checks the new-offer form. Returns { error } or the cleaned values.
// The target's name is read from the database, not taken from the form.
const readOfferInput = async (body) => {
    const { name, value, target, targetId, endDate } = body;

    if (typeof name !== 'string' || !name.trim()) {
        return { error: 'Offer name is required.' };
    }

    const offerValue = Number(value);
    if (
        value === '' ||
        value === null ||
        !Number.isFinite(offerValue) ||
        offerValue <= 0 ||
        offerValue > MAX_OFFER_PERCENT
    ) {
        return {
            error: `Offer value must be more than 0 and at most ${MAX_OFFER_PERCENT}%.`,
        };
    }

    if (target !== 'product' && target !== 'category') {
        return { error: 'Offer target must be a product or a category.' };
    }

    if (!mongoose.isValidObjectId(targetId)) {
        return { error: `Select a ${target} for this offer.` };
    }
    const targetDoc =
        target === 'product'
            ? await Product.findById(targetId, { name: 1 })
            : await Category.findById(targetId, { name: 1 });
    if (!targetDoc) {
        return { error: `The selected ${target} was not found.` };
    }

    const endOfDay = endOfIndiaDay(endDate);
    if (!endOfDay) {
        return { error: 'End date is required.' };
    }
    if (hasEnded(endOfDay)) {
        return { error: 'End date cannot be in the past.' };
    }

    return {
        values: {
            name: name.trim(),
            offer_value: offerValue,
            target_type: target,
            target_id: targetDoc._id,
            target_name: targetDoc.name,
            end_date: endOfDay,
        },
    };
};

//POST--Add offer Contoller...
const addOffer = async (req, res) => {
    try {
        const { error, values } = await readOfferInput(req.body);
        if (error) {
            return res.status(400).json({ success: false, message: error });
        }

        const existingName = await Offer.findOne({ name: values.name });
        if (existingName) {
            return res.status(400).json({
                success: false,
                message: 'An offer with this name already exists.',
            });
        }

        const existingOffer = await Offer.findOne({
            target_type: values.target_type,
            target_id: values.target_id,
        });
        if (existingOffer) {
            return res.status(400).json({
                success: false,
                message: `This ${values.target_type} already has an offer. Delete it before adding a new one.`,
            });
        }

        // The offer and the products it applies to change together.
        const newOffer = await runInTransaction(async () => {
            const offer = await Offer.create(values);
            if (values.target_type === 'product') {
                await applyProductOffer(values.target_id);
            } else {
                await applyCategoryOffer(values.target_id);
            }
            return offer;
        });

        res.status(201).json({
            success: true,
            newOffer,
        });
    } catch (err) {
        // Two requests for the same name or target at once.
        if (err.code === 11000) {
            return res.status(400).json({
                success: false,
                message:
                    'An offer with this name, or for this product/category, already exists.',
            });
        }
        if (err.name === 'ValidationError') {
            return res.status(400).json({
                success: false,
                message: Object.values(err.errors)[0].message,
            });
        }
        console.error(err);
        return res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
};

// DELETE--Delete offer controller...
const deleteOffer = async (req, res) => {
    try {
        const { offerId } = req.body;
        if (!mongoose.isValidObjectId(offerId)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid offer id',
            });
        }

        // The offer and the products it applied to change together.
        const existingOffer = await runInTransaction(async () => {
            const offer = await Offer.findOneAndDelete({ _id: offerId });
            if (!offer) return null;

            // Move the products to their other offer, if they have one.
            if (offer.target_type === 'product') {
                await removeProductOffer(offer.target_id);
            } else if (offer.target_type === 'category') {
                await removeCategoryOffer(offer.target_id);
            }
            return offer;
        });

        if (!existingOffer) {
            return res.status(404).json({
                success: false,
                message: 'Offer not found',
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Offer deleted successfully',
        });
    } catch (err) {
        console.error(err);
        return res
            .status(500)
            .json({ success: false, message: 'Server error' });
    }
};

//GET---controllerfor fetch the categories in the add category dropdown dynamically...
const getCategoriesForOffer = async (req, res) => {
    try {
        const categories = await Category.find({ is_active: true }, 'name');
        res.status(200).json(categories);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Server error' });
    }
};

module.exports = {
    addOffer,
    deleteOffer,
    getOffers,
    getCategoriesForOffer,
};
