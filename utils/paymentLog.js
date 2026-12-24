// One coloured line in the server log whenever Razorpay reports a payment,
// whether through the webhook or the browser's checkout callback, so you can
// see at a glance whether it came through:
//
//   14:05:22 razorpay ✔ PAID      ₹1,499.00  order COZ2512240001  upi  pay_QxYz  via checkout
//   14:05:23 razorpay · REPEAT    ₹1,499.00  order COZ2512240001  upi  paid, already recorded  pay_QxYz  via webhook payment.captured
//   14:06:10 razorpay ✖ FAILED    ₹1,499.00  order COZ2512240001  card  Card declined  pay_QyZa  via webhook payment.failed
//
// Lines that change nothing (repeats, other apps' payments) are greyed out.
// Colours appear only when the log is a terminal and NO_COLOR is unset;
// FORCE_COLOR=1 turns them on for piped logs (a hosting log viewer).
const Order = require('../model/order');
const Payment = require('../model/Payment');

const useColor = (() => {
    if (process.env.NO_COLOR) return false;
    if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
    return Boolean(process.stdout.isTTY);
})();

const paint = (code) => (text) =>
    useColor ? `\x1b[${code}m${text}\x1b[0m` : String(text);

const bold = paint('1');
const dim = paint('2');
const red = paint('1;31');
const green = paint('1;32');
const yellow = paint('1;33');
const cyan = paint('36');
const gray = paint('90');

// symbol, word, colour, whether the line is greyed out, console method
const KINDS = {
    paid: ['✔', 'PAID', green, false, 'log'],
    failed: ['✖', 'FAILED', red, false, 'log'],
    pending: ['…', 'PENDING', yellow, false, 'log'],
    mismatch: ['!', 'MISMATCH', yellow, false, 'warn'],
    double: ['!', 'DOUBLE', yellow, false, 'warn'],
    repeat: ['·', 'REPEAT', gray, true, 'log'],
    skipped: ['·', 'SKIPPED', gray, true, 'log'],
    rejected: ['✖', 'REJECTED', red, false, 'warn'],
    error: ['✖', 'ERROR', red, false, 'error'],
};

const formatAmount = (paise, currency = 'INR') => {
    if (typeof paise !== 'number') return null;
    try {
        return new Intl.NumberFormat('en-IN', {
            style: 'currency',
            currency,
        }).format(paise / 100);
    } catch {
        return `${paise / 100} ${currency}`;
    }
};

const time = () => new Date().toLocaleTimeString('en-GB', { hour12: false });

// kind: a key of KINDS. The rest fill the line left to right; any left out
// are skipped. amount is in paise, as Razorpay sends it; via says who
// reported it ("checkout", or "webhook <event>").
const logPayment = (
    kind,
    { amount, currency, subject, method, note, paymentId, via } = {},
) => {
    const [symbol, word, colour, quiet, level] = KINDS[kind] ?? KINDS.error;
    // A greyed-out line is grey throughout: no colours inside it.
    const style = (fn) => (text) => (quiet ? text : fn(text));
    const money = formatAmount(amount, currency);
    const parts = [
        money && style(bold)(money),
        subject,
        method,
        note,
        paymentId && style(gray)(paymentId),
        via && style(dim)(`via ${via}`),
    ].filter(Boolean);

    const badge = colour(`${symbol} ${word.padEnd(8)}`);
    const body = quiet ? gray(parts.join('  ')) : parts.join('  ');
    console[level](`${dim(time())} ${cyan('razorpay')} ${badge}  ${body}`);
};

// What a payment was for: "order COZ…" or "wallet top-up".
const describe = async (payment) => {
    if (payment.purpose === 'wallet_topup') return 'wallet top-up';
    const order = await Order.findById(payment.order).select('order_id').lean();
    return `order ${order?.order_id ?? payment.razorpay_order_id}`;
};

// Logs what settlePaymentDetailed() did with a payment Razorpay reported.
// payment is the Payment as it was before; entity is Razorpay's payment.
const logSettlement = async ({ via, payment, entity, result, newlyPaid }) => {
    const line = {
        amount: entity.amount,
        currency: entity.currency,
        method: entity.method,
        paymentId: entity.id,
        via,
        subject: await describe(payment),
    };

    if (result === 'paid') {
        if (newlyPaid) return logPayment('paid', line);
        // Another payment than the one recorded: the customer paid twice.
        const recorded = await Payment.findById(payment._id)
            .select('razorpay_payment_id')
            .lean();
        if (
            recorded?.razorpay_payment_id &&
            recorded.razorpay_payment_id !== entity.id
        ) {
            return logPayment('double', {
                ...line,
                note: `paid twice: ${recorded.razorpay_payment_id} was recorded, refund this one in the Razorpay Dashboard`,
            });
        }
        return logPayment('repeat', {
            ...line,
            note: 'paid, already recorded',
        });
    }
    if (result === 'failed') {
        const reason = entity.error_description || 'Payment failed';
        return payment.status === 'paid'
            ? logPayment('repeat', {
                  ...line,
                  note: `attempt failed, but it was already paid: ${reason}`,
              })
            : logPayment('failed', { ...line, note: reason });
    }
    if (result === 'mismatch') {
        return logPayment('mismatch', {
            ...line,
            note: `expected ${formatAmount(payment.amount, payment.currency)}, not applied`,
        });
    }
    // Authorized but not captured yet, or another in-between status.
    return logPayment('pending', {
        ...line,
        note: `Razorpay status: ${result}`,
    });
};

module.exports = { logPayment, logSettlement };
