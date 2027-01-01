import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import useChatStore from '../../store/useChatStore';
import useAuthStore from '../../store/useAuthStore';
import useSocket from '../../hooks/useSocket';
import { formatMessageTime, getMessageGroupDate } from '../../utils/date';
import MessageInput from './MessageInput';
import Avatar from '../common/Avatar';

const extractId = (value) => {
  if (!value) return '';
  if (typeof value === 'object') return String(value._id || '');
  return String(value);
};

function ChatWindow({ conversation, onBack }) {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const {
    messages,
    typingUsers,
    clearUnreadCount,
    fetchMessages,
    hasMoreMessages,
    isLoadingMessages,
    messagePage,
    deleteConversation,
  } = useChatStore();
  const {
    sendMessage,
    retryMessage,
    markMessageAsSeen,
    markConversationAsReadSocket,
    joinConversation,
    leaveConversation,
  } = useSocket();

  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const seenEmittedRef = useRef(new Set());
  const messageNodeMapRef = useRef(new Map());
  const observerRef = useRef(null);
  const headerMenuRef = useRef(null);
  const isPrependingRef = useRef(false);
  const prevScrollHeightRef = useRef(0);
  const prevScrollTopRef = useRef(0);
  const initialScrollDoneForRef = useRef(null);

  const [isScrolledToBottom, setIsScrolledToBottom] = useState(true);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);

  const conversationId = conversation?._id || null;
  const currentUserId = user?._id ? String(user._id) : null;

  // Close header menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target)) {
        setHeaderMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Join conversation and mark read only when tab is visible
  useEffect(() => {
    seenEmittedRef.current.clear();
    messageNodeMapRef.current.clear();
    isPrependingRef.current = false;
    initialScrollDoneForRef.current = null;
    setHeaderMenuOpen(false);
    setIsScrolledToBottom(true);

    if (!conversationId) return;

    joinConversation(conversationId);

    if (document.visibilityState === 'visible') {
      clearUnreadCount(conversationId);
      markConversationAsReadSocket(conversationId);
    }

    return () => {
      leaveConversation(conversationId);
    };
  }, [
    conversationId,
    joinConversation,
    leaveConversation,
    markConversationAsReadSocket,
    clearUnreadCount,
  ]);

  // Mark currently visible unseen incoming messages when the tab becomes visible
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !conversationId || !currentUserId) return;

      clearUnreadCount(conversationId);
      markConversationAsReadSocket(conversationId);

      const container = messagesContainerRef.current;
      if (!container) return;
      const containerRect = container.getBoundingClientRect();

      messageNodeMapRef.current.forEach((node, msgId) => {
        if (seenEmittedRef.current.has(msgId)) return;
        const rect = node.getBoundingClientRect();
        const isVisible =
          rect.bottom > containerRect.top && rect.top < containerRect.bottom;
        if (isVisible) {
          seenEmittedRef.current.add(msgId);
          markMessageAsSeen(msgId, conversationId);
        }
      });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [conversationId, currentUserId, clearUnreadCount, markConversationAsReadSocket, markMessageAsSeen]);

  // IntersectionObserver marks other user's messages seen only when on screen & tab visible
  useEffect(() => {
    if (!conversationId || !currentUserId) return;
    const root = messagesContainerRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (document.visibilityState !== 'visible') return;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const msgId = entry.target.getAttribute('data-message-id');
          if (!msgId || seenEmittedRef.current.has(msgId)) continue;
          seenEmittedRef.current.add(msgId);
          markMessageAsSeen(msgId, conversationId);
          observer.unobserve(entry.target);
        }
      },
      {
        root,
        threshold: 0.5,
      }
    );

    observerRef.current = observer;

    messageNodeMapRef.current.forEach((node, msgId) => {
      if (!seenEmittedRef.current.has(msgId)) {
        observer.observe(node);
      }
    });

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [conversationId, currentUserId, markMessageAsSeen]);

  const setIncomingMessageRef = useCallback(
    (msgId, shouldObserve) => (node) => {
      const prevNode = messageNodeMapRef.current.get(msgId);
      if (prevNode && observerRef.current) {
        observerRef.current.unobserve(prevNode);
      }

      if (node && shouldObserve) {
        messageNodeMapRef.current.set(msgId, node);
        if (observerRef.current && !seenEmittedRef.current.has(msgId)) {
          observerRef.current.observe(node);
        }
      } else {
        messageNodeMapRef.current.delete(msgId);
      }
    },
    []
  );

  // Preserve scroll position when prepending older messages; scroll to bottom otherwise
  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    if (isPrependingRef.current) {
      const delta = container.scrollHeight - prevScrollHeightRef.current;
      container.scrollTop = prevScrollTopRef.current + delta;
      isPrependingRef.current = false;
      return;
    }

    if (messages.length > 0 && initialScrollDoneForRef.current !== conversationId) {
      initialScrollDoneForRef.current = conversationId;
      container.scrollTop = container.scrollHeight;
      return;
    }

    if (isScrolledToBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, conversationId, isScrolledToBottom]);

  // Handle scroll: track bottom state & load older messages on scroll up
  const handleScroll = useCallback(
    (e) => {
      const container = e.target;
      const { scrollTop, scrollHeight, clientHeight } = container;
      const isBottom = scrollHeight - scrollTop - clientHeight < 40;
      setIsScrolledToBottom(isBottom);

      if (
        scrollTop < 60 &&
        hasMoreMessages &&
        !isLoadingMessages &&
        !isPrependingRef.current &&
        conversationId &&
        messages.length > 0
      ) {
        isPrependingRef.current = true;
        prevScrollHeightRef.current = scrollHeight;
        prevScrollTopRef.current = scrollTop;
        fetchMessages(conversationId, messagePage + 1).catch(() => {
          isPrependingRef.current = false;
        });
      }
    },
    [hasMoreMessages, isLoadingMessages, conversationId, messages.length, fetchMessages, messagePage]
  );

  const handleDeleteConversation = useCallback(async () => {
    setHeaderMenuOpen(false);
    if (!conversationId) return;
    if (!confirm('Delete this conversation and all its messages for both users?')) return;

    const result = await deleteConversation(conversationId);
    if (result.success) {
      toast.success('Conversation deleted');
    } else {
      toast.error(result.error || 'Failed to delete conversation');
    }
  }, [conversationId, deleteConversation]);

  // Early return is safe now that all hooks have been called unconditionally
  if (!user || !user._id) {
    return (
      <div className="flex flex-col h-full items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600"></div>
        <p className="mt-4 text-gray-500">Loading...</p>
      </div>
    );
  }

  const otherUser = conversation.participants.find(
    (p) => extractId(p) !== currentUserId
  );
  const typingUserIds = typingUsers.get(conversationId) || new Set();

  // Group messages by date
  const groupedMessages = messages.reduce((acc, message) => {
    const date = getMessageGroupDate(message.createdAt);
    if (!acc[date]) acc[date] = [];
    acc[date].push(message);
    return acc;
  }, {});

  const renderStatusIndicator = (message) => {
    if (message.status === 'sending') return '…';
    if (message.status === 'failed') return '!';
    if (message.status === 'seen') return '✓✓';
    if (message.status === 'delivered') return '✓';
    return '○';
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-dark-800">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="md:hidden p-2 hover:bg-gray-100 dark:hover:bg-dark-800 rounded-lg"
            aria-label="Back to conversations"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>

          <Avatar
            src={otherUser?.avatarUrl}
            name={otherUser?.name || otherUser?.username}
            className="w-10 h-10 cursor-pointer"
            onClick={() => otherUser?._id && navigate(`/profile/${otherUser._id}`)}
          />

          <div className="flex-1 min-w-0">
            <p className="font-medium truncate">{otherUser?.name}</p>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {otherUser?.isOnline ? '🟢 Online' : '🔘 Offline'}
            </p>
          </div>
        </div>

        {/* Header menu */}
        <div className="relative" ref={headerMenuRef}>
          <button
            type="button"
            onClick={() => setHeaderMenuOpen((open) => !open)}
            className="p-2 hover:bg-gray-100 dark:hover:bg-dark-800 rounded-lg"
            aria-label="Conversation options"
            aria-expanded={headerMenuOpen}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
            </svg>
          </button>

          {headerMenuOpen && (
            <div className="absolute right-0 mt-1 w-48 bg-white dark:bg-dark-800 rounded-lg shadow-lg border border-gray-200 dark:border-dark-700 z-30">
              <button
                type="button"
                onClick={() => {
                  setHeaderMenuOpen(false);
                  if (otherUser?._id) navigate(`/profile/${otherUser._id}`);
                }}
                className="w-full text-left px-4 py-2 hover:bg-gray-100 dark:hover:bg-dark-700 rounded-t-lg"
              >
                View profile
              </button>
              <button
                type="button"
                onClick={handleDeleteConversation}
                className="w-full text-left px-4 py-2 hover:bg-red-100 dark:hover:bg-red-900 text-red-600 rounded-b-lg"
              >
                Delete conversation
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Messages */}
      <div
        ref={messagesContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto p-4 space-y-4"
      >
        {isLoadingMessages && messages.length > 0 && (
          <div className="text-center text-xs text-gray-500 dark:text-gray-400 py-2">
            Loading older messages...
          </div>
        )}
        {!hasMoreMessages && messages.length > 0 && (
          <div className="text-center text-xs text-gray-400 dark:text-gray-500 py-1">
            Beginning of conversation
          </div>
        )}

        {Object.entries(groupedMessages).map(([date, dateMessages]) => (
          <div key={date}>
            {/* Date separator */}
            <div className="flex items-center gap-3 my-4">
              <div className="flex-1 h-px bg-gray-300 dark:bg-dark-700"></div>
              <p className="text-xs text-gray-500 dark:text-gray-400">{date}</p>
              <div className="flex-1 h-px bg-gray-300 dark:bg-dark-700"></div>
            </div>

            {/* Messages */}
            <div className="space-y-2">
              {dateMessages.map((message) => {
                const messageSenderId = extractId(message.senderId);
                const isOwn = messageSenderId === currentUserId;
                const isPersisted =
                  message._id && !String(message._id).startsWith('temp_');
                const shouldObserveSeen =
                  !isOwn && isPersisted && message.status !== 'seen';
                const messageKey = message.tempId || message._id;

                return (
                  <div
                    key={messageKey}
                    data-message-id={isPersisted ? String(message._id) : undefined}
                    ref={setIncomingMessageRef(String(message._id), shouldObserveSeen)}
                    className={`flex gap-2 items-end ${isOwn ? 'justify-end' : 'justify-start'} mb-1`}
                  >
                    {/* Show avatar for other person's messages on the left */}
                    {!isOwn && (
                      <Avatar
                        src={otherUser?.avatarUrl}
                        name={otherUser?.name || otherUser?.username}
                        className="w-8 h-8"
                      />
                    )}

                    {/* Message bubble */}
                    <div className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'} max-w-xs lg:max-w-md`}>
                      <div
                        className={`px-4 py-2 rounded-lg shadow-sm ${
                          isOwn
                            ? message.status === 'failed'
                              ? 'bg-red-600 text-white rounded-br-none'
                              : 'bg-primary-600 text-white rounded-br-none'
                            : 'bg-gray-200 dark:bg-dark-700 text-gray-900 dark:text-gray-100 rounded-bl-none'
                        }`}
                        title={formatMessageTime(message.createdAt)}
                      >
                        <p className="text-sm break-words">{message.text}</p>
                        <div className={`flex items-center gap-1 mt-1 ${isOwn ? 'justify-end' : 'justify-start'}`}>
                          <p className="text-xs opacity-70">
                            {formatMessageTime(message.createdAt)}
                          </p>
                          {isOwn && (
                            <p className="text-xs">
                              {renderStatusIndicator(message)}
                            </p>
                          )}
                        </div>
                      </div>

                      {isOwn && message.status === 'failed' && (
                        <div className="flex items-center gap-2 mt-1 text-xs text-red-500">
                          <span>{message.error || 'Failed to send'}</span>
                          <button
                            type="button"
                            onClick={() => retryMessage(message.tempId || message._id)}
                            className="underline font-medium hover:text-red-600"
                          >
                            Retry
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Spacer for own messages to maintain visual balance */}
                    {isOwn && <div className="w-8 flex-shrink-0"></div>}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {/* Typing indicator */}
        {typingUserIds.size > 0 && (
          <div className="flex gap-2 items-end">
            <div className="flex gap-1">
              <div className="w-2 h-2 bg-gray-400 rounded-full animate-pulse"></div>
              <div className="w-2 h-2 bg-gray-400 rounded-full animate-pulse" style={{ animationDelay: '0.2s' }}></div>
              <div className="w-2 h-2 bg-gray-400 rounded-full animate-pulse" style={{ animationDelay: '0.4s' }}></div>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {otherUser?.name} is typing...
            </p>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Message input */}
      <MessageInput conversation={conversation} sendMessage={sendMessage} />
    </div>
  );
}

export default ChatWindow;
