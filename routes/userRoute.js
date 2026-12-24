const express = require('express');
const router = express.Router();
const verifyOTP = require('../middleware/verifyOtp');
const userController = require('../controller/User/userController');
const address = require('../controller/User/addressController');
const categoryController = require('../controller/User/categoryController');
const contactController = require('../controller/User/contactController');
const productController = require('../controller/User/productController');
const profileController = require('../controller/User/profileController');
const cartController = require('../controller/User/cartController');
const orderController = require('../controller/User/orderController');
const wishlistController = require('../controller/User/wishlistController');
const walletController = require('../controller/User/walletController');
const couponController = require('../controller/User/couponController');
const bannerController = require('../controller/User/bannerController');
const offerController = require('../controller/User/offerController');
const reviewController = require('../controller/User/reviewController');
const paymentController = require('../controller/User/paymentController');

//Middleware for the Authorisation...
// verifyUser: logged in, account not blocked; sets req.user to the customer's id.
// ownUser: the user id the request names (URL, query or body) must be req.user.
const verifyUser = require('../middleware/userAuth');
const ownUser = require('../middleware/ownUser');
const {
    loginLimiter,
    otpSendLimiter,
    otpVerifyLimiter,
    passwordLimiter,
    refreshLimiter,
    contactLimiter,
    paymentLimiter,
} = require('../middleware/rateLimiter');

//LOGIN AND SIGNUP ROUTES
router.post('/login', loginLimiter, userController.login);
router.post(
    '/signup',
    otpVerifyLimiter,
    verifyOTP,
    userController.registerUser,
);
router.post('/send-otp', otpSendLimiter, userController.sendOTP);

//SESSION ROUTES: the refresh-token cookie is sent only to /auth/* paths.
router.post('/auth/refresh', refreshLimiter, userController.refreshUserSession);
router.post('/auth/logout', userController.UserLogout);
// Older storefront builds log out here; it works with the access token alone.
router.post('/logout', userController.UserLogout);

//CONTACT FORM (public)
router.post('/contact', contactLimiter, contactController.sendContactMessage);

//REFERAL OFFER ROUTES...
router.get('/refferalCode', verifyUser, offerController.getReferralCode);
router.post('/refferal', verifyUser, offerController.applyReferralCode);
router.get(
    '/seen/:userId',
    verifyUser,
    ownUser('params', 'userId'),
    offerController.getHasSeen,
);
router.post('/skip', verifyUser, offerController.skipRefferalOffer);

//PROFILE BASRED ROUTES
router.patch(
    '/profile/:id',
    verifyUser,
    ownUser('params', 'id'),
    profileController.updateProfile,
);
router.get(
    '/user/:id',
    verifyUser,
    ownUser('params', 'id'),
    profileController.getUserData,
);
router.put('/profile/photo', verifyUser, profileController.updateProfileImage);
router.delete(
    '/profile/photo',
    verifyUser,
    profileController.removeProfileImage,
);
router.post(
    '/update_password',
    verifyUser,
    passwordLimiter,
    profileController.changePassword,
);
router.post(
    '/invoice',
    verifyUser,
    ownUser('body', 'userId'),
    profileController.OrderInvoice,
);

//FORGOT PASSWORD RELATED ROUTES
router.post('/reset', otpSendLimiter, userController.sendOTPForPasswordReset);
router.post('/reset-password', passwordLimiter, userController.resetPassword);
router.post(
    '/verify',
    otpVerifyLimiter,
    verifyOTP,
    userController.verifyResetOTP,
);

//GOOGLE LOGIN ROUTES
router.post('/auth/google-signup', loginLimiter, userController.googleSignIn);
router.post('/auth/google-login', loginLimiter, userController.googleLoginUser);

//PRODUCT RELAED ROUTES TO GET PRODUCTS BASED ON RELATED PRODUCT ,ACTIVE PRODUCTS...
router.get('/advanced-search', verifyUser, productController.advancedSearch);
router.get('/latest', productController.fetchLatestProduct);
router.get('/casual', productController.fetchCasualProducts);
router.get('/formal', productController.fetchFormalShirts);
router.get('/active', verifyUser, productController.fetchActiveProduct);
router.get('/product/:id', verifyUser, productController.fetchProductById);
router.get('/related/:id', verifyUser, productController.fetchRelatedProducts);

//PRODUCT REVIEWS: anyone signed in can read them; only customers who
//received the shirt can write one (checked in the controller).
router.get(
    '/reviews/:productId',
    verifyUser,
    reviewController.getProductReviews,
);
router.post('/reviews/:productId', verifyUser, reviewController.saveReview);
router.delete('/reviews/:productId', verifyUser, reviewController.deleteReview);

//CATEGORY ROUTES FOR FETC THE CATEGORY DYNAMICALLY...
router.get(
    '/get_active_categories',
    verifyUser,
    categoryController.getActiveCategories,
);

//ADDRESS ADD,DELETE,UPDATE,GET ROUTES...
router.post(
    '/addresses',
    verifyUser,
    ownUser('body', 'user'),
    address.userAddAddress,
);
router.get(
    '/addresses/:userId',
    verifyUser,
    ownUser('params', 'userId'),
    address.getUserAddresses,
);
router.delete(
    '/address/:addressId',
    verifyUser,
    address.deleteUserAddress,
);
router.get('/address/:id', verifyUser, address.getAddressById);
router.patch(
    '/addresses/:id',
    verifyUser,
    address.updateUserAddress,
);

//CART RELATED ROUTES
router.post(
    '/add-to-cart',
    verifyUser,
    ownUser('body', 'userId'),
    cartController.addToCart,
);
router.get(
    '/get-cart-details',
    verifyUser,
    ownUser('query', 'userId'),
    cartController.getCartDetails,
);
router.get(
    '/cart/:userId',
    verifyUser,
    ownUser('params', 'userId'),
    cartController.getAllCartItems,
);
router.get(
    '/cartLength/:id',
    verifyUser,
    ownUser('params', 'id'),
    cartController.getUserCartProductCount,
);
router.delete(
    '/delete/:id/:pr_id',
    verifyUser,
    ownUser('params', 'id'),
    cartController.deleteItem,
);
router.patch(
    '/quantity/add/:userId/:itemId',
    verifyUser,
    ownUser('params', 'userId'),
    cartController.incrementCartItemQuantity,
);
router.patch(
    '/quantity/min/:userId/:itemId',
    verifyUser,
    ownUser('params', 'userId'),
    cartController.decrementCartItemQuantity,
);

//ORDER RELATED ROUTES
router.get(
    '/items/:userId',
    verifyUser,
    ownUser('params', 'userId'),
    orderController.getCheckoutCartItems,
);
router.post(
    '/order',
    verifyUser,
    ownUser('body', 'userId'),
    paymentLimiter,
    orderController.createOrder,
);
router.get(
    '/orders/:userId',
    verifyUser,
    ownUser('params', 'userId'),
    orderController.getUserOrders,
);
router.get('/order/:orderId', verifyUser, orderController.getOrderById);
router.patch(
    '/order/:orderId/cancel/:productId',
    verifyUser,
    orderController.cancelOrder,
);
router.post(
    '/order/:orderId/return/:productId',
    verifyUser,
    orderController.returnRequest,
);
router.post(
    '/check-stock',
    verifyUser,
    orderController.checkStockAvailability,
);

//WISHLIST RELATED ROUTES
router.post(
    '/wishlist/add',
    verifyUser,
    ownUser('body', 'userId'),
    wishlistController.AddItemToWishlist,
);
router.post(
    '/wishlist/remove',
    verifyUser,
    ownUser('body', 'userId'),
    wishlistController.removeItemFromWishlist,
);
router.get(
    '/wishlist/:userId',
    verifyUser,
    ownUser('params', 'userId'),
    wishlistController.getAllWishlistItems,
);
router.get(
    '/inwishlist',
    verifyUser,
    ownUser('query', 'userId'),
    wishlistController.isInWishlist,
);
router.post(
    '/movetocart',
    verifyUser,
    ownUser('body', 'userId'),
    wishlistController.moveToCart,
);
router.get(
    '/wishlist/length/:id',
    verifyUser,
    ownUser('params', 'id'),
    wishlistController.getWishlishProductCount,
);

//RAZORPAY PAYMENTS (Helper/paymentHelpers.js). Only the server decides a
//payment is paid: from Razorpay's signature and API, or its webhook
//(POST /api/payments/razorpay/webhook, in app.js).
router.post(
    '/payments/razorpay/order/:orderId',
    verifyUser,
    paymentLimiter,
    paymentController.startOrderPayment,
);
router.post(
    '/payments/razorpay/wallet',
    verifyUser,
    paymentLimiter,
    paymentController.startWalletTopup,
);
router.post(
    '/payments/razorpay/verify',
    verifyUser,
    paymentController.verifyPayment,
);

//WALLET RELATED ROUTES. Money is added through Razorpay (above).
router.get(
    '/wallet',
    verifyUser,
    ownUser('query', 'userId'),
    walletController.getUserWallet,
);

//COUPEN RELATED ROUTES
router.post('/coupon/apply', verifyUser, couponController.applyCoupon);
router.get('/coupons', verifyUser, couponController.getCoupens);

//ROUTES FOR GETTING ALL BANNERS
router.get('/banners', bannerController.getAllBanners);

module.exports = router;
