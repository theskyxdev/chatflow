# ChatFlow - Real-Time Chat Application

A 1:1 real-time chat application built with the MERN stack (MongoDB, Express.js, React, Node.js) and Socket.io.

## Features

- Real-time 1:1 messaging with Socket.io (routed via personal user rooms with send acknowledgements, failed-message state, and retry)
- JWT authentication (access + refresh tokens stored in `localStorage`) with single-flight silent refresh
- Message status (`sending`, `sent`, `delivered`, `seen`, `failed`)
- Visibility-aware read receipts (`IntersectionObserver` + tab visibility check, server-verified)
- Throttled typing indicators & live online/offline presence
- Unread message badges (increment live when inactive/hidden, clear when opened)
- Live new conversation creation & conversation deletion sync
- Scroll-up pagination for older messages (preserving scroll position)
- Search users and filter conversations
- User profiles with initials fallback avatars and optional Cloudinary uploads
- Dark/Light mode, sound notifications (Web Audio API), and browser push notifications
- Responsive mobile & desktop layout (single-pane switching on mobile)
- Optional OAuth login (Google, GitHub) using one-time authorization code exchange

## Tech Stack

**Frontend:** React 18, Vite, Tailwind CSS, Zustand, Socket.io-client, React Hook Form, Zod, Axios  
**Backend:** Node.js, Express, MongoDB (Mongoose), Socket.io, JWT, Passport.js, Helmet, express-rate-limit, Cloudinary (optional), Nodemailer (optional)

---

## Quick Start (Local Development)

### Prerequisites
- Node.js v18+ (tested on v24)
- MongoDB (local or MongoDB Atlas)
- Optional: Cloudinary account (avatar uploads), Gmail with App Password (emails), Google/GitHub OAuth credentials

### 1. Install Dependencies

```bash
# Server
cd server
npm install

# Client
cd ../client
npm install
```

### 2. Configure Environment Variables

**server/.env** (copy from `server/.env.example`):

Required variables (the server validates these at startup and exits with a clear error listing any missing name):
```env
MONGODB_URI=mongodb://localhost:27017/chatflow
JWT_ACCESS_SECRET=your_random_secret_min_32_chars
JWT_REFRESH_SECRET=your_random_secret_min_32_chars
RESET_PASSWORD_SECRET=your_random_secret_min_32_chars
CLIENT_URL=http://localhost:5173
```

Optional variables (features disable cleanly with startup warnings if unset):
```env
NODE_ENV=development
PORT=5000
TRUST_PROXY=1
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX_REQUESTS=600

# Cloudinary (avatar uploads return 503 if unset)
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Email (welcome emails skipped, password reset returns error if unset)
EMAIL_SERVICE=gmail
EMAIL_USER=
EMAIL_PASS=
EMAIL_FROM=ChatFlow <noreply@chatflow.com>

# OAuth (login buttons hidden automatically if unset)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=http://localhost:5000/api/auth/google/callback
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_CALLBACK_URL=http://localhost:5000/api/auth/github/callback
```

**client/.env** (copy from `client/.env.example`):
```env
VITE_API_URL=http://localhost:5000
VITE_SOCKET_URL=http://localhost:5000
```

### 3. Run the App

```bash
# Terminal 1 - Server
cd server
npm run dev

# Terminal 2 - Client
cd client
npm run dev
```

Frontend: `http://localhost:5173`  
Backend: `http://localhost:5000` (health check: `GET /health`)

---

## Available Scripts

### Server (`server/`)
```bash
npm run dev      # Development with nodemon
npm start        # Production
npm test         # Run automated tests (node --test)
npm run seed     # Seed test data (WARNING: deletes all users, conversations, and messages)
```

### Client (`client/`)
```bash
npm run dev      # Development server
npm run build    # Production build
npm run preview  # Preview production build
npm run lint     # Run ESLint (--max-warnings 0)
```

---

## Deployment Notes

- **Database:** MongoDB Atlas (network access allowed for your backend host).
- **Backend:** Deploy `server/` on a persistent Node.js host (**Render**, **Railway**, or **Fly.io** — not serverless functions, because of Socket.io). Keep **1 instance** unless you add a Socket.io Redis adapter (socket presence/typing maps and one-time OAuth codes are in-memory).
  - Build: `npm install`
  - Start: `npm start`
  - Health check: `/health`
  - Set `CLIENT_URL` to your exact frontend origin (**no trailing slash**).
  - `TRUST_PROXY` defaults to `1` for accurate IP rate limiting behind reverse proxies.
- **Frontend:** Deploy `client/` on **Vercel** or **Netlify**.
  - Build: `npm run build`
  - Output: `dist`
  - Set `VITE_API_URL` and `VITE_SOCKET_URL` to your exact backend origin (**no trailing slash**).
  - Configure an SPA rewrite rule to `/index.html` so refreshing `/chat`, `/login`, `/auth/callback`, or `/reset-password/:token` does not 404 (e.g., `client/vercel.json` or `client/public/_redirects`).

### Existing Database Migration Notes
- **Old TTL index:** Earlier versions put `expires: 604800` on `users.refreshTokens.createdAt`, which creates a MongoDB TTL index capable of deleting whole user documents. That option has been removed and expired tokens are pruned in code. If upgrading an existing database, inspect and drop the old index in `mongosh`:
  ```javascript
  db.users.getIndexes()
  db.users.dropIndex("refreshTokens.createdAt_1")
  ```
- **Email normalization:** `register`, `forgot-password`, and `login` (when the identifier contains `@`) all apply `normalizeEmail()`, which strips Gmail dots and `+aliases`. Existing Gmail accounts can be inspected read-only with:
  ```javascript
  db.users.find({ email: /@(gmail|googlemail)\.com$/i }, { email: 1, username: 1, createdAt: 1 })
  ```

---

## Authentication & Security Notes

- Access and refresh tokens are stored in **`localStorage`** on the client (not HTTP-only cookies). Refresh tokens are also stored on the user document (pruned to 7 days and capped at 5 newest).
- The Axios response interceptor excludes auth endpoints (`/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/logout`, `/auth/oauth/exchange`) and shares a single in-flight refresh promise across concurrent 401s and Socket.io reconnects.
- OAuth callbacks issue a 60-second single-use authorization code (`/auth/callback?code=...`) exchanged via `POST /api/auth/oauth/exchange` so tokens never appear in redirect URLs.
- All rate limiters return JSON `{ message }`:
  - General API: `600` requests / 15 min (configurable via `RATE_LIMIT_MAX_REQUESTS` & `RATE_LIMIT_WINDOW_MS`)
  - Auth endpoints: `10` failed attempts / 15 min
  - Password reset: `5` requests / hour
  - Messages (HTTP and Socket.io): `30` messages / minute per user
- Socket.io validates message payloads (`conversationId`, non-empty string, max 5000 chars) and checks conversation membership on every conversation event.
- `GET /api/users/:id` returns only public fields (`name`, `username`, `avatarUrl`, `bio`, `isOnline`, `lastSeen`, `createdAt`) for other users, and never exposes `oauthProviders.providerId`.
- All `$regex` search queries escape user input.
- Deleting a conversation (`DELETE /api/conversations/:id`) requires participant membership, deletes the conversation and messages for both users, and emits `conversation_deleted` live.

---

## Project Structure

```text
chatflow/
├── client/                  # React + Vite frontend
│   ├── src/
│   │   ├── components/
│   │   │   ├── chat/        # ChatWindow, ConversationList, MessageInput, SearchUsers
│   │   │   ├── common/      # Avatar, EmptyState
│   │   │   └── layout/      # MainLayout
│   │   ├── config/          # api.js, socket.js
│   │   ├── hooks/           # useSocket.js
│   │   ├── pages/           # Auth (incl. OAuthCallbackPage), Chat, Profile, Settings
│   │   ├── store/           # useAuthStore, useChatStore, useThemeStore
│   │   └── utils/           # date.js, notifications.js, validation.js
│   ├── .eslintrc.cjs
│   ├── .env.example
│   └── package.json
│
├── server/                  # Node.js + Express + Socket.io backend
│   ├── src/
│   │   ├── config/          # env.js, database.js, cloudinary.js, passport.js
│   │   ├── controllers/     # auth, user, conversation, message
│   │   ├── middleware/      # auth, validators, rateLimiter, upload, errorHandler
│   │   ├── models/          # User, Conversation, Message
│   │   ├── routes/          # auth, user, conversation, message
│   │   ├── scripts/         # seed.js
│   │   ├── socket/          # socketHandler.js
│   │   └── utils/           # jwt.js, email.js, emailNormalize.js, regex.js
│   ├── tests/               # auth.test.js, messaging.test.js, seen.test.js
│   ├── .env.example
│   └── package.json
│
└── README.md
```

---

## API Endpoints

### Authentication
- `POST /api/auth/register` — Register
- `POST /api/auth/login` — Login (email or username)
- `POST /api/auth/logout` — Logout (requires valid access token)
- `POST /api/auth/refresh` — Exchange refresh token for new access token
- `POST /api/auth/forgot-password` — Request password reset email
- `POST /api/auth/reset-password/:token` — Reset password
- `GET /api/auth/providers` — List configured OAuth providers (`{ google, github }`)
- `POST /api/auth/oauth/exchange` — Exchange one-time OAuth code for tokens
- `GET /api/auth/google`, `GET /api/auth/github` — Start OAuth flow (returns `503` if unconfigured)

### Users
- `GET /api/users/me` — Current user
- `GET /api/users/all` — List users (minimal fields)
- `GET /api/users/online` — Online users
- `GET /api/users/search?q=` — Search users by username
- `GET /api/users/:id` — Public profile (or own profile without `providerId`)
- `PUT /api/users/profile` — Update profile
- `POST /api/users/avatar` — Upload avatar (requires Cloudinary; `503` if unconfigured)
- `PUT /api/users/password` — Change password

### Conversations
- `GET /api/conversations` — List conversations with unread counts
- `GET /api/conversations/search?q=` — Search conversations by other participant
- `GET /api/conversations/:id` — Get conversation by ID
- `POST /api/conversations` — Create or get 1:1 conversation (emits `new_conversation` when new)
- `DELETE /api/conversations/:id` — Delete conversation & messages for both participants (emits `conversation_deleted`)

### Messages
- `GET /api/messages/search?q=&conversationId=` — Search messages in your conversations
- `GET /api/messages/:conversationId?page=&limit=` — Paginated message history
- `POST /api/messages` — Send message (also emits via Socket.io)
- `PUT /api/messages/:id/seen` — Mark single message seen (other user's message only)
- `PUT /api/messages/conversation/:conversationId/seen` — Mark all incoming messages in chat seen
- `DELETE /api/messages/:id` — Delete own message

### Socket.io Events
**Client → Server:**  
`send_message` (with ack callback), `typing`, `stop_typing`, `message_seen`, `conversation_seen`, `join_conversation`, `leave_conversation`

**Server → Client:**  
`receive_message`, `new_conversation`, `conversation_deleted`, `online_users`, `user_online`, `user_offline`, `user_typing`, `user_stop_typing`, `message_delivered`, `message_read`, `conversation_read`, `error`

<<<<<<< HEAD
## License

MIT
=======
-AKASH KUMBHAR
>>>>>>> origin/main
