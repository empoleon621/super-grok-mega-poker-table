# Super Grok Mega Poker Table research notes

## Hosting

Cloudflare Workers can serve the static app and route each room to a SQLite-backed Durable Object. The room owns hidden cards, validates actions, persists session data, and sends player-specific WebSocket updates. Local SQLite keeps each hand and its accounting in one transaction. D1 would be useful if the app needed queries across rooms. [Durable Objects overview](https://developers.cloudflare.com/durable-objects/)

GitHub Pages with PeerJS Cloud would simplify static hosting and signaling. A browser would still have to act as host, hold the deck, and preserve the game when peers disconnect. A dedicated Node.js host would also support authoritative games, with persistence and availability depending on the provider. Cloudflare fits the small-group budget while keeping room state available when the host browser closes. [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), [PeerJS FAQ](https://peerjs.com/client/faq), [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)

The Workers Free plan lists 100,000 requests per day and 10 ms CPU per invocation. SQLite Durable Objects have their own allowances, including 100,000 requests and 13,000 GB-s of active duration per day. Using WebSocket hibernation lets an idle object retain connections without keeping its process active. Optional D1 has separate read, write, and storage limits. Recheck the pricing tables before rollout. [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)

WebRTC uses direct connections for camera footage. STUN helps discover reachable addresses. A restrictive firewall or symmetric NAT may require TURN, which relays media and can incur bandwidth charges. With eight seats, an individual camera may upload to seven peers, so Super Grok Mega Poker Table requests a modest resolution and frame rate. [WebRTC peer connections](https://webrtc.org/getting-started/peer-connections), [PeerJS FAQ](https://peerjs.com/client/faq)

GitHub Pages can also host the browser assets while Cloudflare remains the game backend. Invite URLs use a room query parameter, which lets the same static page load any room. [GitHub Pages overview](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

## Interface

Poker Now shows the private-room flow of sharing a link, choosing seats, and dealing in the browser. Its desktop and phone previews show why the board, pot, and seat positions need to remain recognizable at both sizes. Super Grok Mega Poker Table arranges occupied seats around an expanding blue felt oval and keeps betting controls underneath it. [Poker Now](https://www.pokernow.com/)

Linear's redesign favors stable navigation and visual hierarchy. Super Grok Mega Poker Table uses a compact header, with session details in a side rail on desktop and below the table on mobile. Player statistics and the ledger open on demand. [Linear’s interface redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)
