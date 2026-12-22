# Little Monsters shop

A handmade-crafts shop for 7-10 year olds, with a grown-up admin area at `/admin`.

- **Shop:** browse items, fill a basket, send an order (a grown-up's email is asked for).
- **Admin:** add, edit, hide and delete items with photos; see orders and move them through
  New, Making it, Ready, Posted or Cancelled. Cancelling puts the stock back.
- No card payments. Orders arrive in the admin and you reply by email to arrange payment and delivery.

## Put it online on Cloudflare (free plan is fine)

The shop is a Cloudflare Worker (`src/worker.mjs`) with a D1 database. Pages come from `public/`.
Items, orders and photos all live in D1, so there is nothing else to set up.

1. In the Cloudflare dashboard open **Workers & Pages**, choose **Create**, then **Import a repository**
   (create a *Worker*, not a Pages project) and pick `little-monsters`.
2. Leave the build command empty and keep the deploy command `npx wrangler deploy`. Click **Deploy**.
   The first deploy creates the `little-monsters` D1 database for you.
3. Open the new Worker, then **Settings > Variables and secrets > Add**. Add a **Secret** named
   `ADMIN_PASSWORD` with a good password, and deploy again.
4. Visit the `*.workers.dev` address Cloudflare shows you. The admin is at `/admin`.

Until `ADMIN_PASSWORD` is set the admin stays locked, so a forgotten password can never be guessed.
Every push to `main` redeploys the shop. Your data is in D1, so a redeploy never wipes orders.

If the first deploy says the database can't be created automatically, run this once from a computer
with Node installed, then put the printed `database_id` into `wrangler.jsonc` and push:

    npx wrangler login
    npx wrangler d1 create little-monsters

A custom domain can be added under the Worker's **Settings > Domains & Routes**.

## Run it on your own computer

Cloudflare version (needs Node 20+ and `npm install` first):

    echo 'ADMIN_PASSWORD=pick-something' > .dev.vars
    npm run dev

The older plain-Node version (no install, stores data in `data/`) still works for quick local use:

    ADMIN_PASSWORD="pick-something" node server.js

## Tests

    npm test

Runs the Worker against a stand-in database (needs Node 22).
