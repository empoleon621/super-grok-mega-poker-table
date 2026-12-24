# Super Grok Mega Poker Table

Super Grok Mega Poker Table is a private Texas Hold’em table for friends. A room is shared by URL/code, supports eight seats, and requires no account. Chips and dollar equivalents are session bookkeeping only. No payments or money transfers are handled.

[Play on GitHub Pages](https://empoleon621.github.io/super-grok-mega-poker-table/)

## Run locally

Requirements: Node.js 22 or newer and npm.

```sh
npm install
npm test
npm run dev
```

Open the local URL Wrangler prints. Use a separate browser profile or private window for each player. To exercise production Durable Object behavior locally, Wrangler runs the SQLite Durable Object binding from `wrangler.jsonc`.

## Deploy

Create a Cloudflare account, authenticate Wrangler with `npx wrangler login`, then run:

```sh
npm run deploy
```

The configuration deploys the static `public/` assets and the Worker API together on a `workers.dev` address. Custom domains are optional and have separate domain-registration costs. For a shareable 60-minute preview without signing in, run `npx wrangler deploy --temporary`. Claim the preview through the URL Wrangler prints to keep it live.

## GitHub Pages

GitHub Pages can serve the browser interface alongside a Cloudflare Worker backend. Invite links use the Pages URL with a room query parameter, such as `https://your-name.github.io/your-repo/?room=ABCDEF2345`. The room, chat, and WebSocket connection live on the Worker.

1. Deploy the Worker with `npm run deploy -- --var PUBLIC_APP_ORIGIN:https://your-name.github.io`. Use the Pages origin without the repository path. To keep this setting across future deployments, set it in `wrangler.jsonc` under `vars` or pass the same flag each time.
2. Run `node scripts/build-pages.js https://your-worker.workers.dev`. Publish the contents of the resulting `dist-pages/` directory at the root of a `gh-pages` branch.
3. Under the repository's Pages settings, select **Deploy from a branch**, then choose **gh-pages** and **/ (root)**.

The Pages URL stays the same when you create a new room. Each invite gets its own room code. Keep the Worker deployed so Pages can create and serve rooms. A temporary Worker must be claimed before it expires.

## Playing

Create a room, set blinds and the chip-to-dollar reference, then share its room URL or code. Choose an open seat and record an initial buy-in. The table scales to the number of seated players. Players can edit their nicknames and turn cameras on or off. Live video appears in a circle beside the player’s seat. Click or tap the circle to open a larger view. Guests waiting for a seat can receive existing feeds while video spots are available. Up to eight connections participate in video, with seats taking priority. Hands deal automatically when at least two online players have chips. The host can set the delay to 3–20 seconds in the session rail. The default is 8 seconds. **Pause dealing** lets the current hand finish and stops the next one from starting. After 90 seconds, an inactive turn checks if possible or folds. Use fold, check, call, the preset pot sizes, or enter a raise amount. Queue **Auto check/fold** or **Call any** while waiting for your turn. The queued option runs once, clears after use, and stays active through a refresh until it runs or the hand ends. **Call any** can commit your full stack if the current bet covers it. Table chat retains the last 100 messages for room members. If everyone else folds, the winner can click **Show cards** before the next hand to reveal both cards. Click a player to inspect session results and hand history. The ledger records buy-ins and rebuys. The pot presets add the selected fraction of the pot after calling to your call, rounded down to whole chips and bounded by the legal raise range.

**Settle up** suggests the fewest direct payments between players with negative and positive balances. Pause dealing and let the hand finish first. The calculation includes all recorded buy-ins, rebuys, and remaining stacks for the room, including players who left. It rounds the whole ledger together to preserve a zero total in cents. No payments are initiated.

The exchange ratio is a display convention for calculating equivalent dollar values. It does not represent an account balance or payment service. The session ledger is stored by the room and survives refreshes.

## Hosting and camera limits

Room state and poker actions are authoritative in one SQLite-backed Durable Object per room. Browser clients receive only their own private cards until showdown. Static assets use Cloudflare Workers asset hosting. The Workers Free plan is currently limited to 100,000 requests per day and 10 ms CPU per request. SQLite Durable Objects have separate limits for requests, active compute, and storage operations. Check [Cloudflare’s pricing table](https://developers.cloudflare.com/durable-objects/platform/pricing/) for the current allowances. Free D1 limits are documented in [Cloudflare's D1 pricing guide](https://developers.cloudflare.com/d1/platform/pricing/). This app does not require D1 for its room loop.

Cameras use WebRTC peer-to-peer mesh connections. STUN helps peers discover viable direct paths, but symmetric NATs, restrictive firewalls, or blocked UDP can prevent connection. Without TURN, video may fail for those peers while poker continues to work. With eight cameras, a camera may upload separate streams to as many as seven peers, so bandwidth and battery use can rise. Camera footage is never recorded or persisted. A TURN relay can improve reachability but relayed media consumes provider bandwidth and may cost money. The bundled configuration uses STUN with direct connections. If adding TURN, use short-lived client credentials from a relay provider and keep the provider signing secret on the server.

## Web security

SQLite statements use fixed SQL with bound values. Player text is rendered with text nodes or HTML escaping. Both deployments enforce a Content Security Policy that blocks inline scripts. The Worker serves its HTML with a CSP response header. The Pages build places its policy in the document head and scopes API and WebSocket connections to the configured backend. Frame restrictions are sent as headers on Worker-served pages.

Room API calls and WebSocket handshakes require the Worker origin or the exact `PUBLIC_APP_ORIGIN`. POST requests require JSON. WebSockets authenticate each seat with its own token before sending room data. The Pages origin is trusted as a whole, so host only trusted content on that origin. Scripts calling the room API directly must supply an allowed `Origin` header.

## Verification

```sh
npm test
npx playwright install chromium
npm run test:browser
```

The browser suite starts Wrangler and opens separate desktop and mobile browser contexts. To use installed Google Chrome, set `FELT_HOUSE_CHROME_CHANNEL=chrome`. Set `FELT_HOUSE_TEST_URL` to run the same test against a deployed instance. When the static site and Worker have different origins, also set `FELT_HOUSE_TEST_API_URL` to the Worker origin. The suite creates test rooms.

## Project structure

- `src/poker.js` contains hand evaluation and betting rules.
- `src/session.js` contains room configuration, buy-in, and session accounting.
- `src/worker.js` provides room APIs, authoritative Durable Object state, persistence, and WebSocket events.
- `public/video.js` contains browser camera and WebRTC behavior.
- `public/` contains the browser application.
- `docs/research.md` summarizes architecture and interface research.
