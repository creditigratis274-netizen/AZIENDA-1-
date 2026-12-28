# frontend (fastapi-vite-shadcn)

React 19 + JavaScript on **Vite**, Tailwind CSS **v4** via `@tailwindcss/vite` (theme tokens live in
`src/index.css` under `@theme`; there is no `tailwind.config.js`/`postcss.config.js`), shadcn/ui (Radix),
react-router-dom, axios, TanStack Query (`QueryClientProvider` mounted in `src/index.js`, client in
`src/lib/queryClient.js`).

Same conventions as the classic `shadcn` (fastapi_react_mongo_shadcn) template: JSX lives in `.js` files (`src/index.js`,
`src/App.js`), the `@/*` alias maps to `src/*`, and the frontend reads
`REACT_APP_BACKEND_URL` from `frontend/.env` as the development proxy target.

For local setup, copy `frontend/.env.example` to `frontend/.env` and set the backend URL.
Copy `backend/.env.example` to `backend/.env` and replace its placeholders with your local
database connection and private credentials. Never commit the populated `.env` files.
During Vite development, API requests use the same-origin `/__api` path and are proxied to
`REACT_APP_BACKEND_URL`; this lets remote workspace previews reach the backend without the
browser trying to connect to its own `localhost`. Production builds use the same-origin `/api`
route, which the deployed host proxies to the backend; they do not embed a machine-local backend
URL in browser assets.

## AI chat

The AI chat is available only to the Global Owner while the active profile is
SUPERIQFOAM; the backend enforces the same restriction on all assistant APIs.
It is text-only and uses the backend AI Gateway. Configure
`AI_GATEWAY_URL` and `AI_GATEWAY_SECRET` in `backend/.env`; the URL must be an
HTTPS streaming chat-completions endpoint. The chat can answer general questions,
and has no voice or general-purpose tools/integrations. “Nuovo promemoria
Manus” extracts a reminder draft from natural language; the owner can edit it
and must confirm before the ERP saves it. Saving is a backend ERP operation,
not a call to the AI Gateway or Manus API. Manus reads the saved reminder from
the direct integration endpoints below. The dedicated “Nuovo ordine” flow can
look up customer/product names to prepare a draft and creates an order only
after the owner reviews the preview. Product/customer typos are resolved only
when the match is sufficiently close and unambiguous. “Create Order” submits the reviewed draft;
“Download and Submit” attempts to download its PDF first and submits the order
even if the download fails, showing an error notification. “Cancel” discards
the draft without creating an order. In SUPERIQFOAM order drafts, a size and
quantity without a product name default to Simple; “mix” and “mix color” also
mean Simple. “Ribbon” or “pink” selects Ribbon Pink, while “black” selects
Ribbon Black. The selected category is matched against the active product
catalog before the draft can be submitted.
The custom PDF drafting skill and its backend endpoint have been removed.

## Manus reminders integration

Set `MANUS_ERP_API_KEY` as a backend runtime secret. Never commit or log its
value. Manus must send `Authorization: Bearer <key>` and
`Content-Type: application/json` on every request to `/api/integrations/manus`.
The integration is restricted to company `super-iq-foam` and reminder
read/create/complete permissions; it has no order endpoints.

- `GET /auth/me` verifies the integration.
- `GET /reminders?status=active|completed|all&due_only=true&limit=50` lists reminders.
- `GET /reminders/{reminder_id}` reads one reminder.
- `POST /reminders` accepts `{"message":"...","target_date":"YYYY-MM-DD"}`.
  If `target_date` is omitted, the next day in `Africa/Johannesburg` is used.
  Every request must include an `Idempotency-Key` header. Reusing the same key
  with the same payload returns the existing reminder; reusing it with a
  different payload returns HTTP 409.
- `POST /reminders/{reminder_id}/complete` completes a reminder idempotently.

ERP-created reminders use the owner-authenticated AI Chat endpoints
`POST /api/assistant/reminder-draft` and `POST /api/assistant/reminders`.
The draft is not stored until the owner confirms it. These endpoints do not
require or expose `MANUS_ERP_API_KEY`; Manus uses that secret only when calling
the integration endpoints above.

The ERP shows due reminders once per day to owners during 08:20–17:30 in
`Africa/Johannesburg`; owners can reopen that day's reminders manually. Set
`CORS_ORIGINS` to the exact authorized HTTPS browser origins in production.
Manus server-to-server requests do not require CORS.

## Scripts

- `yarn start` / `yarn dev` — Vite dev server on port 3000 (supervisor runs `yarn start`)
- `yarn build` — production bundle into `build/`
- `yarn preview` — serve the production bundle locally

Hot reload is enabled via Vite HMR and polling, so edits made in the current Emergent workspace
are reflected in its preview. HMR does not fetch commits from GitHub: pushing a commit, changing
branches, or opening the preview in a new browser tab does not synchronize the workspace checkout.
Before testing a GitHub change in Emergent, use its repository/source-control sync to select
`editfoto391-del/AZIENDA-1-` on `feature/multicompany-erp`, then verify the checked-out commit
matches the commit on GitHub. A browser refresh reloads the current workspace only. Restart the
`frontend` supervisor program after syncing if the preview did not pick up the changed files, and
always after changing `.env` or `vite.config.mjs`, or after installing dependencies (`yarn add`,
never npm). The Vite development server sends `Cache-Control: no-store`; if the workspace commit
matches but the page still looks old, reload the browser without cache before investigating the
preview runtime.

Visual edits: the packaged `@emergentbase/visual-edits` plugin tags `.jsx`/`.tsx`; because this
template keeps JSX in `.js`, `vite.config.mjs` stamps the same `x-*` metadata on `src/**/*.js`
before compiling the JSX (dev server only; `DISABLE_VISUAL_EDITS=true` turns it off).
