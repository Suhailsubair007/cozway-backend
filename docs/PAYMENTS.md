# Payments (Razorpay)

The server owns every payment. The browser never sends a price, a total or a
"paid" flag that the server believes. It says what to buy; the server prices
it, creates the Razorpay order for that amount, and marks it paid only when
Razorpay itself confirms the money was captured.

## How a payment flows

```
Browser                         API server                          Razorpay
───────                         ──────────                          ────────
POST /api/users/order  ───────▶ price items from the DB,
  { items, address_id,          check coupon, stock, total
    payment_method,             create Razorpay order  ─────────────▶ order_XXXX (amount fixed)
    coupon, expected_total }    one transaction: order (Pending),
                                stock, cart, coupon, Payment record
                      ◀──────── { order, payment: { key, order_id, amount, ... } }
open Checkout(order_id) ──────────────────────────────────────────▶ customer pays
handler(response)     ◀─────────────────────────────────────────── signed response
POST /api/users/payments/razorpay/verify
  { razorpay_order_id,  ──────▶ check HMAC signature (key secret)
    razorpay_payment_id,        GET /payments/:id  ─────────────────▶ status: captured
    razorpay_signature }        (capture it if only authorized)
                                one transaction: Payment paid +
                                order Paid (or wallet credited)
                      ◀──────── { status: "paid", order }

                                POST /api/payments/razorpay/webhook ◀─ payment.captured
                                check signature (webhook secret),     (server to server,
                                same idempotent settle step            even if the tab closed)

                                every minute: unpaid payments past
                                PAYMENT_WINDOW → ask Razorpay once
                                more → apply if paid, else expire:
                                cancel items, release stock + coupon
```

All three paths (checkout callback, webhook, expiry job) end in
`settlePayment()` in `Helper/paymentHelpers.js`. It is idempotent: whichever
arrives first applies the payment, the rest change nothing. Wallet top-ups use
the same flow (`POST /api/users/payments/razorpay/wallet`).

### Rules worth knowing

- **Prices**: from the product (`offerPrice` less its offer). The cart's stored
  prices and anything the browser sends are ignored. If the total differs from
  what checkout showed (`expected_total`), the order is refused with
  `409 PRICE_CHANGED` and the page reloads the prices.
- **Unpaid orders**: a Razorpay order is saved as `Pending` and holds its stock.
  It can't be shipped (admin can only cancel it) and isn't counted in sales.
  A failed attempt makes it `Failed`; the customer can still "Pay now".
- **Payment window**: `PAYMENT_WINDOW` (default 30 minutes, restarted by
  "Pay now"). After it, the order's items are cancelled, stock and coupon use
  go back.
- **Late payment**: if money arrives for items already cancelled (expired, or
  cancelled while unpaid), the order is marked paid and those items are
  refunded to the customer's wallet, as other cancellations are.
- **Double payment** of one Razorpay order (rare, slow UPI/bank): the second
  payment is not applied and the server logs
  `... was paid twice ... Refund pay_XXX from the Razorpay Dashboard`.

## Settings (`.env`)

| Variable | What |
|---|---|
| `RAZORPAY_KEY_ID` | Dashboard → Account & Settings → API Keys. `rzp_test_…` in test mode, `rzp_live_…` live. Sent to the browser by the API; the storefront needs no key of its own. |
| `RAZORPAY_KEY_SECRET` | Same place. Server only; never in the frontend. |
| `RAZORPAY_WEBHOOK_SECRET` | The secret you type when creating the webhook (below). Any long random string; the same value in the Dashboard and here. |
| `PAYMENT_WINDOW` | Optional, default `30m`. |
| `STORE_NAME` | Optional, default `Cozway`, shown in Checkout. |

Generate a webhook secret:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Restart the server after changing `.env`.

## Registering the webhook

Razorpay must be able to reach the URL over the internet with HTTPS, so
`localhost` doesn't work. Test mode and live mode have separate webhooks:
set up one for each.

1. Log in to the [Razorpay Dashboard](https://dashboard.razorpay.com) and
   switch to **Test Mode** (or Live Mode for production) at the top.
2. Go to **Account & Settings → Webhooks** (under "Website and app
   settings"), then **+ Add New Webhook**.
3. Fill in:
   - **Webhook URL**: `https://<your-api-domain>/api/payments/razorpay/webhook`
   - **Secret**: the value of `RAZORPAY_WEBHOOK_SECRET` in the server's `.env`
   - **Alert email**: where Razorpay writes if deliveries keep failing
   - **Active events**: `payment.authorized`, `payment.captured`,
     `payment.failed`, `order.paid`
4. **Create Webhook**.

The server answers `200` once an event is handled. Anything else (a wrong
secret gives `400`, a missing one `503`, a database error `500`) makes
Razorpay retry for up to 24 hours. Delivery attempts and responses are listed
on the webhook's page in the Dashboard; handled events are also saved in the
`webhookevents` collection for 90 days.

Also recommended: **Account & Settings → Payment Capture → Automatic**. The
server captures authorized payments itself if it's manual, but automatic is
simpler.

### Webhooks while developing locally

Payments complete without the webhook (the checkout callback and the expiry
job both confirm with Razorpay), so local development works as is. To receive
webhooks on your machine, expose port 8000 with a tunnel and register that URL
as a **test mode** webhook:

```
cloudflared tunnel --url http://localhost:8000
# or: ngrok http 8000
```

Use `https://<tunnel-host>/api/payments/razorpay/webhook`. The tunnel host
changes each run unless you reserve one; edit the webhook URL when it does.

## Testing in test mode

- UPI ID `success@razorpay` succeeds, `failure@razorpay` fails.
- Cards: [Razorpay test cards](https://razorpay.com/docs/payments/payments/test-card-details/).
  Test mode then shows a page to choose success or failure.
- Close Checkout without paying: the order shows "Awaiting payment" with
  "Pay now" in My orders, and is cancelled after `PAYMENT_WINDOW`.

## Going live

1. Complete KYC/activation in the Dashboard and generate **live** API keys.
2. Put the live `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` in production's
   environment (the server warns at startup if production uses test keys).
3. Create the **live mode** webhook as above, with its own secret, and set
   that as production's `RAZORPAY_WEBHOOK_SECRET`.
4. Place one small real order, then check: order Paid, the payment under
   Transactions in the Dashboard, and the webhook delivery shown as `200`.

Never commit `.env`, and never put the key secret or webhook secret in the
frontend.
