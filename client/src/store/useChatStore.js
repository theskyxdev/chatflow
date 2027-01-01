import { create } from 'zustand';
import api from '../config/api';

const extractId = (value) => {
  if (!value) return '';
  if (typeof value === 'object') return String(value._id || '');
  return String(value);
};

const sortByUpdatedAtDesc = (conversations) =>
  [...conversations].sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));

const useChatStore = create((set, get) => ({
  conversations: [],
  currentConversation: null,
  messages: [],
  onlineUsers: new Set(),
  typingUsers: new Map(), // conversationId -> Set of userIds
  isLoadingConversations: false,
  isLoadingMessages: false,
  hasMoreMessages: true,
  messagePage: 1,

  // Fetch conversations
  fetchConversations: async () => {
    set({ isLoadingConversations: true });
    try {
      const { data } = await api.get('/conversations');
      const currentId = extractId(get().currentConversation);
      const conversations = (data.conversations || []).map((conv) => {
        // Keep online status accurate from live socket set if present
        const onlineUsers = get().onlineUsers;
        const participants = (conv.participants || []).map((p) => ({
          ...p,
          isOnline: onlineUsers.size > 0 ? onlineUsers.has(extractId(p)) : p.isOnline,
        }));
        return {
          ...conv,
          participants,
          unreadCount:
            currentId && extractId(conv) === currentId && document.visibilityState === 'visible'
              ? 0
              : conv.unreadCount || 0,
        };
      });
      set({ conversations, isLoadingConversations: false });
    } catch (error) {
      console.error('Fetch conversations error:', error);
      set({ isLoadingConversations: false });
    }
  },

  // Fetch messages for a conversation
  fetchMessages: async (conversationId, page = 1) => {
    set({ isLoadingMessages: true });
    try {
      const { data } = await api.get(`/messages/${conversationId}`, {
        params: { page, limit: 50 },
      });

      // Ignore stale responses if the user switched chats while fetching
      if (extractId(get().currentConversation) !== String(conversationId)) {
        set({ isLoadingMessages: false });
        return;
      }

      if (page === 1) {
        // Preserve any local failed/sending optimistic messages for this chat
        const pendingLocal = get().messages.filter(
          (m) =>
            String(m.conversationId) === String(conversationId) &&
            (m.status === 'sending' || m.status === 'failed')
        );
        const serverIds = new Set((data.messages || []).map((m) => String(m._id)));
        const merged = [
          ...(data.messages || []),
          ...pendingLocal.filter((m) => !serverIds.has(String(m._id))),
        ];
        set({
          messages: merged,
          hasMoreMessages: data.pagination.hasMore,
          messagePage: 1,
          isLoadingMessages: false,
        });
      } else {
        set((state) => {
          const existingIds = new Set(state.messages.map((m) => String(m._id)));
          const older = (data.messages || []).filter((m) => !existingIds.has(String(m._id)));
          return {
            messages: [...older, ...state.messages],
            hasMoreMessages: data.pagination.hasMore,
            messagePage: page,
            isLoadingMessages: false,
          };
        });
      }
    } catch (error) {
      console.error('Fetch messages error:', error);
      set({ isLoadingMessages: false });
    }
  },

  // Set current conversation
  setCurrentConversation: async (conversation) => {
    const convId = extractId(conversation);
    set((state) => ({
      currentConversation: conversation,
      messages: [],
      hasMoreMessages: true,
      messagePage: 1,
      conversations: convId
        ? state.conversations.map((conv) =>
            extractId(conv) === convId ? { ...conv, unreadCount: 0 } : conv
          )
        : state.conversations,
    }));

    if (conversation) {
      await get().fetchMessages(conversation._id);
    }
  },

  // Upsert a conversation (e.g. received via new_conversation socket event)
  upsertConversation: (conversation) => {
    if (!conversation?._id) return;
    const convId = extractId(conversation);
    const onlineUsers = get().onlineUsers;
    const participants = (conversation.participants || []).map((p) => ({
      ...p,
      isOnline: onlineUsers.size > 0 ? onlineUsers.has(extractId(p)) : p.isOnline,
    }));
    const normalized = { ...conversation, participants };

    set((state) => {
      const exists = state.conversations.some((c) => extractId(c) === convId);
      const next = exists
        ? state.conversations.map((c) =>
            extractId(c) === convId
              ? { ...c, ...normalized, unreadCount: c.unreadCount ?? normalized.unreadCount ?? 0 }
              : c
          )
        : [{ ...normalized, unreadCount: normalized.unreadCount ?? 0 }, ...state.conversations];

      return { conversations: sortByUpdatedAtDesc(next) };
    });
  },

  // Create or get conversation
  createConversation: async (participantId) => {
    try {
      const { data } = await api.post('/conversations', { participantId });
      get().upsertConversation(data.conversation);
      return data.conversation;
    } catch (error) {
      console.error('Create conversation error:', error);
      throw error;
    }
  },

  // Add message (optimistic or incoming live message)
  addMessage: (message, { tempId = null, currentUserId = null } = {}) => {
    if (!message || !message.conversationId) return;

    const msgConvId = String(message.conversationId);
    const msgId = String(message._id || tempId || '');
    const senderId = extractId(message.senderId);
    const isOwn = currentUserId ? senderId === String(currentUserId) : false;

    set((state) => {
      const isOpenConversation = extractId(state.currentConversation) === msgConvId;
      const isTabVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';

      let nextMessages = state.messages;
      if (isOpenConversation) {
        const alreadyExists = state.messages.some(
          (m) =>
            (msgId && String(m._id) === msgId) ||
            (tempId && (m.tempId === tempId || m._id === tempId))
        );
        if (!alreadyExists) {
          nextMessages = [...state.messages, tempId ? { ...message, tempId } : message];
        }
      }

      const nextConversations = state.conversations.map((conv) => {
        if (extractId(conv) !== msgConvId) return conv;

        // Only count as unread if it's from someone else and the chat isn't actively visible
        const shouldIncrementUnread =
          !isOwn && (!isOpenConversation || !isTabVisible) && message.status !== 'seen';

        const prevUnread = conv.unreadCount || 0;
        const alreadyCounted =
          msgId && extractId(conv.lastMessage) === msgId;

        return {
          ...conv,
          lastMessage: message,
          updatedAt: message.createdAt || new Date().toISOString(),
          unreadCount:
            shouldIncrementUnread && !alreadyCounted
              ? prevUnread + 1
              : isOpenConversation && isTabVisible
                ? 0
                : prevUnread,
        };
      });

      return {
        messages: nextMessages,
        conversations: sortByUpdatedAtDesc(nextConversations),
      };
    });
  },

  // Check if a tempId exists locally in the open messages list
  hasOptimisticMessage: (tempId) => {
    if (!tempId) return false;
    return get().messages.some((msg) => msg.tempId === tempId || msg._id === tempId);
  },

  // Replace an optimistic temp message with the persisted server message
  replaceOptimisticMessage: (tempId, realMessage) => {
    if (!tempId || !realMessage) return false;

    let replaced = false;
    set((state) => {
      const hasTemp = state.messages.some(
        (msg) => msg.tempId === tempId || msg._id === tempId
      );
      if (!hasTemp) return {};

      replaced = true;
      const realId = String(realMessage._id);
      const alreadyHasReal = state.messages.some(
        (msg) => String(msg._id) === realId && msg.tempId !== tempId
      );

      const nextMessages = alreadyHasReal
        ? state.messages.filter((msg) => msg.tempId !== tempId && msg._id !== tempId)
        : state.messages.map((msg) =>
            msg.tempId === tempId || msg._id === tempId
              ? { ...realMessage, tempId: null, error: null }
              : msg
          );

      const msgConvId = String(realMessage.conversationId);
      const nextConversations = state.conversations.map((conv) => {
        if (extractId(conv) !== msgConvId) return conv;
        const lastId = extractId(conv.lastMessage);
        if (lastId === tempId || lastId === realId || !conv.lastMessage) {
          return {
            ...conv,
            lastMessage: realMessage,
            updatedAt: realMessage.createdAt || conv.updatedAt,
          };
        }
        return conv;
      });

      return {
        messages: nextMessages,
        conversations: sortByUpdatedAtDesc(nextConversations),
      };
    });

    return replaced;
  },

  // Mark optimistic message as sending (used on retry)
  markMessageSending: (tempId) => {
    set((state) => ({
      messages: state.messages.map((msg) =>
        msg.tempId === tempId || msg._id === tempId
          ? { ...msg, status: 'sending', error: null }
          : msg
      ),
    }));
  },

  // Mark optimistic message as failed with error reason
  markMessageFailed: (tempId, error = 'Failed to send message') => {
    set((state) => ({
      messages: state.messages.map((msg) =>
        msg.tempId === tempId || msg._id === tempId
          ? { ...msg, status: 'failed', error }
          : msg
      ),
    }));
  },

  // Update message status
  updateMessageStatus: (messageId, status) => {
    const targetId = String(messageId);
    set((state) => ({
      messages: state.messages.map((msg) =>
        String(msg._id) === targetId ? { ...msg, status } : msg
      ),
    }));
  },

  // Clear unread badge for a conversation locally
  clearUnreadCount: (conversationId) => {
    const convId = String(conversationId);
    set((state) => ({
      conversations: state.conversations.map((conv) =>
        extractId(conv) === convId ? { ...conv, unreadCount: 0 } : conv
      ),
    }));
  },

  // Mark conversation as read (from socket event or local open)
  markConversationAsRead: (conversationId, { readerId = null, currentUserId = null } = {}) => {
    const convId = String(conversationId);
    const readerIsSelf = !readerId || (currentUserId && String(readerId) === String(currentUserId));
    const readerIsOther = !readerId || (currentUserId && String(readerId) !== String(currentUserId));

    set((state) => ({
      conversations: state.conversations.map((conv) =>
        extractId(conv) === convId && readerIsSelf
          ? { ...conv, unreadCount: 0 }
          : conv
      ),
      messages: state.messages.map((msg) => {
        if (String(msg.conversationId) !== convId || msg.status === 'seen' || msg.status === 'failed') {
          return msg;
        }
        const msgSenderId = extractId(msg.senderId);
        // Only mark messages seen that belong to someone other than the reader
        if (readerId && msgSenderId === String(readerId)) {
          return msg;
        }
        if (readerIsOther || !readerId) {
          return { ...msg, status: 'seen' };
        }
        return msg;
      }),
    }));
  },

  // Replace entire online user set (sent on socket connect)
  setOnlineUsers: (userIds = []) => {
    const onlineSet = new Set(userIds.map((id) => String(id)));
    set((state) => ({
      onlineUsers: onlineSet,
      conversations: state.conversations.map((conv) => ({
        ...conv,
        participants: (conv.participants || []).map((p) => ({
          ...p,
          isOnline: onlineSet.has(extractId(p)),
        })),
      })),
      currentConversation: state.currentConversation
        ? {
            ...state.currentConversation,
            participants: (state.currentConversation.participants || []).map((p) => ({
              ...p,
              isOnline: onlineSet.has(extractId(p)),
            })),
          }
        : null,
    }));
  },

  // Update a participant's avatar immediately across conversations and current chat
  updateUserAvatar: (userId, avatarUrl) => {
    const targetId = String(userId);
    set((state) => ({
      conversations: state.conversations.map((conv) => ({
        ...conv,
        participants: (conv.participants || []).map((p) =>
          extractId(p) === targetId ? { ...p, avatarUrl } : p
        ),
      })),
      currentConversation: state.currentConversation
        ? {
            ...state.currentConversation,
            participants: (state.currentConversation.participants || []).map((p) =>
              extractId(p) === targetId ? { ...p, avatarUrl } : p
            ),
          }
        : null,
    }));
  },

  // Update single user online status
  updateUserOnlineStatus: (userId, isOnline) => {
    const targetId = String(userId);
    set((state) => {
      const newOnlineUsers = new Set(state.onlineUsers);
      if (isOnline) {
        newOnlineUsers.add(targetId);
      } else {
        newOnlineUsers.delete(targetId);
      }

      return {
        onlineUsers: newOnlineUsers,
        conversations: state.conversations.map((conv) => ({
          ...conv,
          participants: (conv.participants || []).map((p) =>
            extractId(p) === targetId ? { ...p, isOnline } : p
          ),
        })),
        currentConversation: state.currentConversation
          ? {
              ...state.currentConversation,
              participants: (state.currentConversation.participants || []).map((p) =>
                extractId(p) === targetId ? { ...p, isOnline } : p
              ),
            }
          : null,
      };
    });
  },

  // Set typing status
  setTypingStatus: (conversationId, userId, isTyping) => {
    const convId = String(conversationId);
    const targetUserId = String(userId);
    set((state) => {
      const newTypingUsers = new Map(state.typingUsers);
      const nextSet = new Set(newTypingUsers.get(convId) || []);

      if (isTyping) {
        nextSet.add(targetUserId);
      } else {
        nextSet.delete(targetUserId);
      }

      if (nextSet.size === 0) {
        newTypingUsers.delete(convId);
      } else {
        newTypingUsers.set(convId, nextSet);
      }

      return { typingUsers: newTypingUsers };
    });
  },

  // Get all users
  getAllUsers: async () => {
    try {
      const { data } = await api.get('/users/all');
      return data.users;
    } catch (error) {
      console.error('Get all users error:', error);
      return [];
    }
  },

  // Search users
  searchUsers: async (query) => {
    try {
      const { data } = await api.get('/users/search', { params: { q: query } });
      return data.users;
    } catch (error) {
      console.error('Search users error:', error);
      return [];
    }
  },

  // Search messages
  searchMessages: async (query, conversationId = null) => {
    try {
      const params = { q: query };
      if (conversationId) params.conversationId = conversationId;

      const { data } = await api.get('/messages/search', { params });
      return data.messages;
    } catch (error) {
      console.error('Search messages error:', error);
      return [];
    }
  },

  // Remove a conversation locally (e.g. from conversation_deleted socket event)
  removeConversation: (conversationId) => {
    const targetId = String(conversationId);
    set((state) => ({
      conversations: state.conversations.filter((c) => extractId(c) !== targetId),
      currentConversation:
        extractId(state.currentConversation) === targetId
          ? null
          : state.currentConversation,
      messages:
        extractId(state.currentConversation) === targetId ? [] : state.messages,
    }));
  },

  // Delete conversation
  deleteConversation: async (conversationId) => {
    try {
      await api.delete(`/conversations/${conversationId}`);
      get().removeConversation(conversationId);
      return { success: true };
    } catch (error) {
      console.error('Delete conversation error:', error);
      return { success: false, error: error.response?.data?.message };
    }
  },

  // Clear chat state
  clearChatState: () => {
    set({
      conversations: [],
      currentConversation: null,
      messages: [],
      onlineUsers: new Set(),
      typingUsers: new Map(),
      hasMoreMessages: true,
      messagePage: 1,
    });
  },
}));

export default useChatStore;
