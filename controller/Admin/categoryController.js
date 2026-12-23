const mongoose = require('mongoose');
const Category = require('../../model/Category');
const Product = require('../../model/Product');
const Offer = require('../../model/Offer');
const { CATEGORY_LIMITS } = require('../../utils/productOptions');

const DUPLICATE_NAME = 'A category with this name already exists.';
const IMAGE_URL = /^https:\/\/\S+$/;

// Category names are compared ignoring case, so "Casual" and "casual" count as
// the same name. exceptId skips the category being renamed.
const nameTaken = (name, exceptId) =>
    Category.exists({
        name,
        ...(exceptId && { _id: { $ne: exceptId } }),
    }).collation({ locale: 'en', strength: 2 });

// Checks the add/edit form. Returns { error } or { data } with clean values.
// image is optional: a Cloudinary https URL, or empty/null for none.
const parseCategoryInput = (body = {}) => {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const description =
        typeof body.description === 'string' ? body.description.trim() : '';
    const image =
        typeof body.image === 'string' && body.image.trim()
            ? body.image.trim()
            : null;

    if (!name) {
        return { error: 'Category name is required.' };
    }
    if (name.length > CATEGORY_LIMITS.nameMax) {
        return {
            error: `Category name must be ${CATEGORY_LIMITS.nameMax} characters or fewer.`,
        };
    }
    if (!description) {
        return { error: 'Description is required.' };
    }
    if (description.length > CATEGORY_LIMITS.descriptionMax) {
        return {
            error: `Description must be ${CATEGORY_LIMITS.descriptionMax} characters or fewer.`,
        };
    }
    if (image && !IMAGE_URL.test(image)) {
        return { error: 'The cover image must be an uploaded image link.' };
    }
    return { data: { name, description, image } };
};

//POST controller for add hte categories for admin....
const addCategory = async (req, res) => {
    try {
        const { error, data } = parseCategoryInput(req.body);
        if (error) {
            return res.status(400).json({ message: error });
        }

        if (await nameTaken(data.name)) {
            return res.status(400).json({ message: DUPLICATE_NAME });
        }

        const newCategory = await new Category(data).save();

        res.status(201).json({
            message: 'Category added successfully',
            category: newCategory,
        });
    } catch (error) {
        // Two requests adding the same name at once: the unique index catches the second.
        if (error.code === 11000) {
            return res.status(400).json({ message: DUPLICATE_NAME });
        }
        console.error(error);
        res.status(500).json({
            error: 'Server error',
        });
    }
};

//PUT --Update the categories in the admin...
const updateCategory = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ message: 'Category not found' });
        }

        const { error, data } = parseCategoryInput(req.body);
        if (error) {
            return res.status(400).json({ message: error });
        }

        if (await nameTaken(data.name, id)) {
            return res.status(400).json({ message: DUPLICATE_NAME });
        }

        const updatedCategory = await Category.findByIdAndUpdate(id, data, {
            returnDocument: 'after',
            runValidators: true,
        });

        if (!updatedCategory) {
            return res.status(404).json({
                message: 'Category not found',
            });
        }

        res.status(200).json({
            message: 'Category updated successfully',
            category: updatedCategory,
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ message: DUPLICATE_NAME });
        }
        console.error(error);
        res.status(500).json({
            error: 'Server error',
        });
    }
};

// Product counts per category id: { products, listedProducts, totalStock }.
const productStats = async (match = {}) => {
    const rows = await Product.aggregate([
        { $match: match },
        {
            $group: {
                _id: '$category',
                products: { $sum: 1 },
                listedProducts: { $sum: { $cond: ['$is_active', 1, 0] } },
                totalStock: { $sum: '$totalStock' },
            },
        },
    ]);
    return new Map(rows.map(({ _id, ...stats }) => [String(_id), stats]));
};

const EMPTY_STATS = { products: 0, listedProducts: 0, totalStock: 0 };

//GET-- get the categories for displa in the admin, with product counts...
const getCategories = async (req, res) => {
    try {
        const [categories, stats] = await Promise.all([
            Category.find(
                {},
                '_id name description image is_active createdAt',
            ).sort({ createdAt: -1 }),
            productStats(),
        ]);
        res.status(200).json(
            categories.map((category) => {
                const { products, listedProducts } =
                    stats.get(String(category._id)) ?? EMPTY_STATS;
                return {
                    ...category.toObject(),
                    productCount: products,
                    listedProductCount: listedProducts,
                };
            }),
        );
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Server error' });
    }
};

//GET-- fetch the purticular category to edit, with its product stats and offer...
const fetchCategoryById = async (req, res) => {
    const { categoryId } = req.params;
    try {
        if (!mongoose.isValidObjectId(categoryId)) {
            return res.status(404).json({ message: 'Category not found' });
        }

        const category = await Category.findById(categoryId);
        if (!category) {
            return res.status(404).json({
                message: 'Category not found',
            });
        }

        const [stats, offer] = await Promise.all([
            productStats({ category: category._id }),
            Offer.findOne(
                { target_type: 'category', target_id: category._id },
                'name offer_value end_date',
            ),
        ]);

        res.status(200).json({
            ...category.toObject(),
            stats: stats.get(String(category._id)) ?? EMPTY_STATS,
            offer,
        });
    } catch (error) {
        console.error('Error fetching category:', error);
        res.status(500).json({
            message: 'Server error. Please try again later.',
        });
    }
};

//PATCH -- Update the category ststus...
const updateCategoryStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { is_active } = req.body;

        const updatedCategory = await Category.findByIdAndUpdate(
            id,
            { is_active },
            { returnDocument: 'after' },
        );

        if (!updatedCategory) {
            return res.status(404).json({
                message: 'Category not found',
            });
        }

        res.status(200).json(updatedCategory);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Error updating category status',
        });
    }
};

module.exports = {
    addCategory,
    updateCategory,
    getCategories,
    fetchCategoryById,
    updateCategoryStatus,
};
