# Little Monsters shop

A handmade-crafts shop for 7-10 year olds, with a grown-up admin area.
No installs needed: it only needs Node.js 18 or newer (https://nodejs.org).

## Run it
    ADMIN_PASSWORD="pick-something-good" node server.js

Windows PowerShell:
    $env:ADMIN_PASSWORD="pick-something-good"; node server.js

- Shop:  http://localhost:3000/
- Admin: http://localhost:3000/admin   (log in with ADMIN_PASSWORD; default is "monster123", change it!)

## Admin
- **Orders**: new orders appear at the top. Change status (New, Making it, Ready, Posted, Cancelled).
  Cancelling an order puts the stock back. The page refreshes itself every 30 seconds.
- **Items**: add, edit, hide or delete items. Upload a photo (big phone photos are shrunk automatically)
  or leave it blank and a made-up monster is drawn instead. "How many?" is the stock: when it hits 0 the shop shows "All gone!".

## How ordering works
There is no card payment. A child fills in their name and a grown-up's email, and the order lands in the admin.
Reply by email (there's a link on each order) to arrange payment and delivery. This is deliberate for a children's shop;
adding real payments (e.g. Stripe or PayPal) is a separate step best done by a grown-up.

## Your data
Everything lives in the `data/` folder (`db.json` = items and orders, `uploads/` = photos). Back that folder up.

## Putting it online
Needs a host that can run Node (Render, Railway, Fly.io, a small VPS). Set `ADMIN_PASSWORD` and `PORT`,
keep the `data/` folder on persistent storage, and serve it over HTTPS.
