# BeachRanker

BeachRanker is a private full-stack app for ranking beach volleyball doubles matches with individual Elo ratings.

## Stack

- React + Vite web client
- Expo React Native mobile client
- Cloudflare Worker API
- Cloudflare D1 persistence
- Shared domain rules and API client packages

## Local development

Install dependencies:

```sh
npm install
```

Start the web client and Worker together:

```sh
npm run dev:web
```

The web client runs on `http://localhost:5173`; the Worker runs on `http://localhost:8787`.

For a mobile development build using a LAN address:

```sh
npm run ios:dev-build:local
npm run ios:local
```

Override the detected host/device when necessary:

```sh
API_HOST=192.168.1.42 IOS_DEVICE_ID=YOUR_DEVICE_UDID npm run ios:local
```

The local iOS script passes temporary environment variables to each process and does not rewrite project environment files.

## Chat and external assistants

Apply `npm run d1:migrate:local` before local testing. Migration `0012_assistant.sql` stores hashed MCP access tokens, pending drafts and per-account usage counters. It does not store chat transcripts.

Open **Chat** in the web header or under **Add Match** on mobile. General questions and follow-ups send up to 11 recent messages to the model. Standings and up to five of your recent matches are optional. Start a new chat to clear the conversation. Recognized results such as “Jeg og Håkon vant 21-17 mot Andreas og Magnus” go directly to the editable form without inference. Use **Quick log** for local-only entry, including when parsing fails.

Production chat uses the `AI` binding and `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. Confirm Workers AI availability and [usage costs](https://developers.cloudflare.com/workers-ai/platform/pricing/) before deploying. For local inference, run `OLLAMA_HOST=127.0.0.1:11587 OLLAMA_NO_CLOUD=1 ollama serve`, pull a model with `OLLAMA_HOST=127.0.0.1:11587 ollama pull qwen2.5:0.5b`, then run `npm run build` and `npx wrangler dev --local --var LOCAL_CHAT_MODEL:qwen2.5:0.5b` with the usual local authentication setup. Open the app on the loopback Worker URL. Do not set `LOCAL_CHAT_MODEL` in production.

To connect an external assistant:

1. On the web, open **Profile → External MCP → Create access token**. Copy the token once into the trusted client's secret store.
2. Choose **Streamable HTTP**, use the displayed `/api/mcp` URL and set `Authorization: Bearer <token>` via the client's secret settings. Use HTTPS outside local development. The client must support custom bearer headers; never put the token in a URL or prompt.
3. Use `rankings`, `player_stats`, `my_matches` (linked player only) or `draft_match`. Open the returned review link while signed in to the same account. A new draft replaces the previous pending one; links expire after 24 hours. Only saving in BeachRanker records a result or changes Elo.

Each account has one token, valid for up to 30 days. Sign out or use **Revoke access** to disconnect. Limits per account per minute: 60 MCP requests and 10 chat requests. MCP does not require model access on the Worker.

## Checks

```sh
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

## Cloudflare setup

Create a D1 database and set its ID in `wrangler.jsonc` or the deployment environment:

```sh
npx wrangler d1 create beach-ranker
npx wrangler secret put JWT_SECRET
```

Apply local migrations with:

```sh
npm run d1:migrate:local
```

Production migrations are intentionally separate from deployment. Apply them only through the approved production migration workflow:

```sh
npm run d1:migrate:remote
```

Deploy the Worker and built web assets with:

```sh
npm run worker:deploy
```

Seed the first admin user by generating SQL and executing it against the intended database:

```sh
ADMIN_EMAIL="admin@example.com" ADMIN_NAME="Beach Admin" ADMIN_PASSWORD="change-me" \
  npm run d1:seed:sql > /tmp/beach-ranker-admin.sql
npx wrangler d1 execute beach-ranker --remote --file /tmp/beach-ranker-admin.sql
```
