import { useState, useEffect, useRef, useMemo } from 'react';
import { toast } from 'sonner';
import useChatStore from '../../store/useChatStore';
import Avatar from '../common/Avatar';

const isSubsequence = (needle, haystack) => {
  let i = 0;
  let j = 0;
  while (i < needle.length && j < haystack.length) {
    if (needle[i] === haystack[j]) i += 1;
    j += 1;
  }
  return i === needle.length;
};

const scoreUser = (user, rawQuery) => {
  const q = rawQuery.toLowerCase();
  const username = (user.username || '').toLowerCase();
  const name = (user.name || '').toLowerCase();

  if (username === q) return 0;
  if (username.startsWith(q)) return 1;
  if (name.startsWith(q)) return 2;
  if (name.split(/\s+/).some((word) => word.startsWith(q))) return 3;
  if (username.includes(q) || name.includes(q)) return 4;
  if (q.length >= 2 && (isSubsequence(q, username) || isSubsequence(q, name))) return 5;
  return 99;
};

const rankUsers = (users, rawQuery) => {
  const cleaned = rawQuery.trim().replace(/^@+/, '');
  if (!cleaned) return users;

  return users
    .map((user) => ({ user, score: scoreUser(user, cleaned) }))
    .filter((entry) => entry.score < 99)
    .sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (Boolean(a.user.isOnline) !== Boolean(b.user.isOnline)) {
        return a.user.isOnline ? -1 : 1;
      }
      return (a.user.username || '').localeCompare(b.user.username || '');
    })
    .slice(0, 10)
    .map((entry) => entry.user);
};

// Safely highlights matching query characters without dangerouslySetInnerHTML
function HighlightText({ text = '', query = '' }) {
  const cleaned = query.trim().replace(/^@+/, '');
  if (!cleaned || !text) return text;

  const lowerText = text.toLowerCase();
  const lowerQuery = cleaned.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);

  if (idx !== -1) {
    return (
      <>
        {text.slice(0, idx)}
        <mark className="bg-primary-100 dark:bg-primary-900/60 text-primary-700 dark:text-primary-300 rounded px-0.5">
          {text.slice(idx, idx + cleaned.length)}
        </mark>
        {text.slice(idx + cleaned.length)}
      </>
    );
  }

  return text;
}

function SearchUsers({ onSelect }) {
  const [query, setQuery] = useState('');
  const [allUsers, setAllUsers] = useState([]);
  const [remoteResults, setRemoteResults] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isFetchingRemote, setIsFetchingRemote] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const requestIdRef = useRef(0);
  const optionRefs = useRef([]);
  const { getAllUsers, searchUsers, createConversation } = useChatStore();

  // Load initial user list once on mount for instant client-side suggestions
  useEffect(() => {
    let active = true;
    const loadAllUsers = async () => {
      setIsLoading(true);
      try {
        const users = await getAllUsers();
        if (active) setAllUsers(users || []);
      } catch (error) {
        console.error('Load users error:', error);
        if (active) toast.error('Failed to load users');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadAllUsers();
    return () => {
      active = false;
    };
  }, [getAllUsers]);

  // Query backend quickly as user types to catch users beyond the initial 50
  useEffect(() => {
    const cleaned = query.trim().replace(/^@+/, '');
    if (!cleaned) {
      setRemoteResults(null);
      setIsFetchingRemote(false);
      return;
    }

    const reqId = ++requestIdRef.current;
    setIsFetchingRemote(true);

    const timeout = setTimeout(async () => {
      try {
        const users = await searchUsers(cleaned);
        if (requestIdRef.current === reqId) {
          setRemoteResults(users || []);
        }
      } catch (error) {
        console.error('Search error:', error);
        if (requestIdRef.current === reqId) {
          setRemoteResults(null);
        }
      } finally {
        if (requestIdRef.current === reqId) {
          setIsFetchingRemote(false);
        }
      }
    }, 150);

    return () => clearTimeout(timeout);
  }, [query, searchUsers]);

  // Instant suggestions combine local cache immediately + remote results once returned
  const suggestions = useMemo(() => {
    const cleaned = query.trim().replace(/^@+/, '');
    if (!cleaned) return allUsers;

    const mergedMap = new Map();
    for (const user of allUsers) mergedMap.set(String(user._id), user);
    for (const user of remoteResults || []) mergedMap.set(String(user._id), user);

    return rankUsers(Array.from(mergedMap.values()), cleaned);
  }, [allUsers, remoteResults, query]);

  // Reset highlighted option whenever suggestions list changes
  useEffect(() => {
    setActiveIndex(query.trim() && suggestions.length > 0 ? 0 : -1);
  }, [query, suggestions.length]);

  // Keep active keyboard-selected option scrolled into view
  useEffect(() => {
    if (activeIndex >= 0 && optionRefs.current[activeIndex]) {
      optionRefs.current[activeIndex].scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const handleSelectUser = async (selectedUser) => {
    if (!selectedUser?._id) return;
    try {
      const conversation = await createConversation(selectedUser._id);
      await useChatStore.getState().setCurrentConversation(conversation);
      setQuery('');
      onSelect?.();
      toast.success(`Started chat with @${selectedUser.username}`);
    } catch (error) {
      toast.error('Failed to start conversation');
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (query) {
        e.preventDefault();
        setQuery('');
      } else {
        onSelect?.();
      }
      return;
    }

    if (suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      handleSelectUser(suggestions[activeIndex]);
    }
  };

  const cleanedQuery = query.trim().replace(/^@+/, '');

  return (
    <div className="relative">
      <div className="relative">
        <input
          type="text"
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls="user-search-suggestions"
          aria-activedescendant={
            activeIndex >= 0 && suggestions[activeIndex]
              ? `user-suggestion-${suggestions[activeIndex]._id}`
              : undefined
          }
          placeholder="Search by name or @username..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          className="input py-2 text-sm w-full pr-14"
          autoFocus
        />

        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          {isFetchingRemote && (
            <div
              className="w-3.5 h-3.5 border-2 border-primary-500 border-t-transparent rounded-full animate-spin"
              aria-label="Searching"
            />
          )}
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 px-1"
              aria-label="Clear search"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Suggestions dropdown */}
      {suggestions.length > 0 && (
        <div
          id="user-search-suggestions"
          role="listbox"
          className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-dark-800 rounded-lg shadow-lg border border-gray-200 dark:border-dark-700 z-20 max-h-80 overflow-y-auto"
        >
          <div className="sticky top-0 px-3 py-2 bg-gray-50 dark:bg-dark-900 border-b border-gray-200 dark:border-dark-700 text-xs text-gray-500 dark:text-gray-400 flex items-center justify-between">
            <span>
              {cleanedQuery
                ? `${suggestions.length} suggestion${suggestions.length !== 1 ? 's' : ''}`
                : `Suggested users (${suggestions.length})`}
            </span>
            <span className="hidden sm:inline text-[11px] opacity-75">↑↓ Enter</span>
          </div>

          {suggestions.map((user, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={user._id}
                id={`user-suggestion-${user._id}`}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={isActive}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => handleSelectUser(user)}
                className={`w-full text-left p-3 border-b border-gray-200 dark:border-dark-700 last:border-b-0 flex items-center gap-3 transition ${
                  isActive
                    ? 'bg-primary-50 dark:bg-dark-700'
                    : 'hover:bg-gray-100 dark:hover:bg-dark-700'
                }`}
              >
                <div className="relative flex-shrink-0">
                  <Avatar
                    src={user.avatarUrl}
                    name={user.name || user.username}
                    className="w-10 h-10"
                  />
                  {user.isOnline && (
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-green-500 rounded-full border-2 border-white dark:border-dark-800" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="font-medium text-sm truncate">
                    <HighlightText text={user.name || user.username} query={cleanedQuery} />
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                    @<HighlightText text={user.username} query={cleanedQuery} />
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {isLoading && suggestions.length === 0 && (
        <div className="absolute top-full left-0 right-0 mt-2 p-3 bg-white dark:bg-dark-800 rounded-lg shadow-lg border border-gray-200 dark:border-dark-700 text-center text-sm text-gray-500 dark:text-gray-400 z-20">
          Loading users...
        </div>
      )}

      {cleanedQuery && suggestions.length === 0 && !isLoading && !isFetchingRemote && (
        <div className="absolute top-full left-0 right-0 mt-2 p-3 bg-white dark:bg-dark-800 rounded-lg shadow-lg border border-gray-200 dark:border-dark-700 text-center text-sm text-gray-500 dark:text-gray-400 z-20">
          No users found matching "{cleanedQuery}"
        </div>
      )}
    </div>
  );
}

export default SearchUsers;
