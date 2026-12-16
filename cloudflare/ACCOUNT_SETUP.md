# Cloudflare account setup — DICE RPG

## Free-plan allowance (current published limits)

- Workers Free: 100,000 requests/day and 10 ms CPU time per request.
- D1 Free: 5 million rows read/day, 100,000 rows written/day, and 5 GB total storage across the account.
- Durable Objects are available on Workers Free with SQLite storage. The published free allowance is 100,000 requests/day and 13,000 GB-s/day.

These are usage limits, not a promise of unlimited free hosting. If a limit is reached, requests can fail until the quota resets. Check the Cloudflare dashboard billing/usage page periodically. Do not enable a paid plan or add a payment method just to follow this setup.

## Create the D1 database in the dashboard

1. Open the Cloudflare dashboard.
2. Open **Workers & Pages** and find **D1 SQL Database** (the navigation may show D1 under Storage & databases).
3. Select **Create database**.
4. Name it exactly: `dice-rpg-db`.
5. If a Location hint is offered, choose **Asia-Pacific (apac)**.
6. Select **Create**.
7. Open the new database and its **Console** tab.
8. Do not paste SQL yet; the schema will be applied after the Worker binding is prepared.

Send a screenshot of the created database's overview page. The database name and ID are enough; hide account identifiers, email addresses, and any API tokens.

## Important

Creating the D1 database does not move any existing users. The current Render SQLite database still needs a consistent backup/export. The export JSON contains password hashes and private messages; never upload it to GitHub or share it in chat.
