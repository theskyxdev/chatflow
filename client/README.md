# ChatFlow Client

React 18 + Vite frontend for the ChatFlow 1:1 real-time chat application.

## Features

- React 18 with Hooks & React Router v6
- Vite build tool & Tailwind CSS (dark/light mode)
- Zustand state management (`useAuthStore`, `useChatStore`, `useThemeStore`)
- Socket.io real-time messaging with per-instance listener cleanup, dynamic token auth, and reconnect reload
- Optimistic message sending with server ack, failed state, and retry
- Visibility-aware read receipts (`IntersectionObserver` + `visibilitychange`)
- Unread count badges & live new/deleted conversation updates
- Scroll-up message pagination preserving scroll position
- Live conversation filtering & user search
- React Hook Form + Zod validation
- Initials fallback `Avatar` component (no external placeholder URLs)
- Optional Google/GitHub OAuth via `/auth/callback` one-time code exchange (buttons hidden when unconfigured)
- Sound chime (Web Audio API) & browser `Notification` API toggles

## Project Structure

```text
src/
├── components/
│   ├── chat/
│   │   ├── ChatWindow.jsx        # Messages, read receipts, pagination, header menu
│   │   ├── ConversationList.jsx  # Sidebar list with previews & unread badges
│   │   ├── MessageInput.jsx      # Input, emoji picker, throttled typing events
│   │   └── SearchUsers.jsx       # Search/browse users to start chats
│   ├── common/
│   │   ├── Avatar.jsx            # Image with initials fallback on error/missing
│   │   └── EmptyState.jsx
│   ├── layout/
│   │   └── MainLayout.jsx        # Header, single theme toggle, account dropdown
│   └── ProtectedRoute.jsx
├── config/
│   ├── api.js                    # Axios instance, excluded auth 401s, shared refresh
│   └── socket.js                 # Dynamic auth callback, refresh-on-error, reconnect hooks
├── hooks/
│   └── useSocket.js              # Ref-counted socket listeners & emit helpers
├── pages/
│   ├── Auth/                     # Login, Register, ForgotPassword, ResetPassword, OAuthCallback
│   ├── Chat/ChatPage.jsx         # Responsive list/chat switching & filter
│   ├── Profile/ProfilePage.jsx   # Profile edit, avatar upload, Start Chat
│   └── Settings/SettingsPage.jsx # Theme, sound, push notifications, password, logout
├── store/
│   ├── useAuthStore.js           # Auth state (tokens stored in localStorage)
│   ├── useChatStore.js           # Conversations, messages, presence, typing, unread
│   └── useThemeStore.js          # Persisted theme & notification preferences
├── utils/
│   ├── date.js                   # date-fns formatting helpers
│   ├── notifications.js          # Web Audio chime & browser Notification API helpers
│   └── validation.js             # Zod form schemas
├── App.jsx
├── main.jsx
└── index.css
```

## Setup

1. Install dependencies:
```bash
npm install
```

2. Create `.env` from `.env.example`:
```bash
cp .env.example .env
```

3. Set environment variables (no trailing slashes):
```env
VITE_API_URL=http://localhost:5000
VITE_SOCKET_URL=http://localhost:5000
```

4. Start the dev server:
```bash
npm run dev
```

## Available Scripts

- `npm run dev` — Start Vite development server (`http://localhost:5173`)
- `npm run build` — Build production bundle to `dist/`
- `npm run preview` — Preview production build
- `npm run lint` — Run ESLint with `--max-warnings 0`

## Auth & Storage Notes

- Access and refresh tokens are stored in **`localStorage`** (not HTTP-only cookies).
- `api.js` excludes auth routes from 401 refresh interception so invalid credentials never reload the page, and shares a single in-flight refresh request across parallel 401s and Socket.io reconnects.
- Logout disconnects the socket and clears `useChatStore` so the next logged-in user never sees prior session state.
- On OAuth redirect to `/auth/callback?code=...`, the one-time code is immediately scrubbed from the URL via `window.history.replaceState` and exchanged via `POST /api/auth/oauth/exchange`.

## License

MIT
