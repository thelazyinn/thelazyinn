# Counter

A small Cloudflare Worker that adds up anonymous totals about sync, so we know how many people use
it and whether it keeps working. It holds numbers and a few fixed words, never names, emails,
accounts, device or room ids, internet addresses or anything written in the app. It refuses a
request with anything else in it.

| What | From | When |
| :--- | :--- | :--- |
| Google Drive sign-ins and renewals | the sign-in helper in `apps/site/api/drive` | always; one renewal in ten is counted, as ten |
| Devices connecting to the relay | the relay's own optional counter, in `packages/knapsync/relay` | always |
| Kind of storage, number of devices, rough range of changes, app version, kind of device | the app | once a day while sync is on, unless the person turned it off |

## Putting it online

From this folder, with the relay's copy of `wrangler`:

```sh
../../packages/knapsync/relay/node_modules/.bin/wrangler deploy
../../packages/knapsync/relay/node_modules/.bin/wrangler secret put HELPER_KEY
```

Give it the address `count.thelazyinn.app`, then set `COUNT_URL` and `COUNT_KEY` (the same value as
`HELPER_KEY`) where the website runs. Without them the sign-in helper counts nothing.

Cloudflare's free plan takes 100,000 points a day and keeps them for three months. Above that,
points are dropped and nothing else is affected.

Anyone can send a report, so treat the reports as a rough guide.

## Reading the totals

In Cloudflare's dashboard or its SQL API. Reports per day by storage:

```sql
SELECT toDate(timestamp) AS day, blob2 AS storage, SUM(_sample_interval * double1) AS devices
FROM lazyinn_counts WHERE blob1 = 'report' GROUP BY day, storage ORDER BY day
```
