const Category = require('../../model/Category');

const DUPLICATE_NAME = 'A category with this name already exists.';

// Category names are compared ignoring case, so "Casual" and "casual" count as
// the same name. exceptId skips the category being renamed.
const nameTaken = (name, exceptId) =>
    Category.exists({
        name,
        ...(exceptId && { _id: { $ne: exceptId } }),
    }).collation({ locale: 'en', strength: 2 });

const cleanName = (name) => (typeof name === 'string' ? name.trim() : '');

//POST controller for add hte categories for admin....
const addCategory = async (req, res) => {
    try {
        const { description } = req.body;
        const name = cleanName(req.body.name);
        if (!name) {
            return res
                .status(400)
                .json({ message: 'Category name is required.' });
        }

        if (await nameTaken(name)) {
            return res.status(400).json({ message: DUPLICATE_NAME });
        }

        const newCategory = new Category({
            name,
            description,
            isActive: true,
            createdAt: new Date(),
        });

        await newCategory.save();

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
        const { description } = req.body;
        const { id } = req.params;
        const name = cleanName(req.body.name);
        if (!name) {
            return res
                .status(400)
                .json({ message: 'Category name is required.' });
        }

        if (await nameTaken(name, id)) {
            return res.status(400).json({ message: DUPLICATE_NAME });
        }

        const updatedCategory = await Category.findByIdAndUpdate(
            id,
            { name, description },
            { returnDocument: 'after', runValidators: true },
        );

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
        if (error.name === 'CastError') {
            return res.status(404).json({ message: 'Category not found' });
        }
        console.error(error);
        res.status(500).json({
            error: 'Server error',
        });
    }
};

//GET-- get the categories for displa in the admin...
const getCategories = async (req, res) => {
    try {
        const categories = await Category.find(
            {},
            '_id name description is_active',
        );
        res.status(200).json(categories);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Server error' });
    }
};

//GET-- fetch the purticular cateegories to edit...
const fetchCategoryById = async (req, res) => {
    const { categoryId } = req.params;
    try {
        const category = await Category.findById(categoryId);

        if (!category) {
            return res.status(404).json({
                message: 'Category not found',
            });
        }

        res.status(200).json(category);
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
