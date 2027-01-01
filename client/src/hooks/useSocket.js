import { useEffect, useCallback, useState } from 'react';
import { getSocket, subscribeSocket, onSocketReconnect } from '../config/socket';
import useChatStore from '../store/useChatStore';
import useAuthStore from '../store/useAuthStore';
import useThemeStore from '../store/useThemeStore';
import { playMessageSound, showMessageNotification } from '../utils/notifications';

// Track active listener registration per socket instance (ref-counted so
// multiple components using useSocket share a single set of listeners and
// clean them up cleanly on logout/socket change/unmount).
const socketListenerRegistry = new WeakMap();

const attachListenersForSocket = (socket) => {
  const existing = socketListenerRegistry.get(socket);
  if (existing) {
    existing.count += 1;
    return () => detachListenersForSocket(socket);
  }

  const handleReceiveMessage = (payload) => {
    const { message, tempId } = payload || {};
    if (!message) return;

    const chatStore = useChatStore.getState();
    const currentUserId = useAuthStore.getState().user?._id;

    // Replace optimistic message ONLY if this client actually owns that tempId locally
    if (tempId && chatStore.hasOptimisticMessage(tempId)) {
      chatStore.replaceOptimisticMessage(tempId, message);
      return;
    }

    chatStore.addMessage(message, { currentUserId });

    // Notify on incoming messages from other users when not actively viewing this chat
    const senderId =
      typeof message.senderId === 'object' ? message.senderId?._id : message.senderId;
    const isFromOther = senderId && String(senderId) !== String(currentUserId);
    const isOpenChat =
      String(chatStore.currentConversation?._id || '') === String(message.conversationId || '');
    const isTabVisible =
      typeof document === 'undefined' || document.visibilityState === 'visible';

    if (isFromOther && (!isOpenChat || !isTabVisible)) {
      const { soundEnabled, notificationsEnabled } = useThemeStore.getState();
      if (soundEnabled) {
        playMessageSound();
      }
      if (notificationsEnabled && !isTabVisible) {
        const senderName =
          typeof message.senderId === 'object'
            ? message.senderId?.name || message.senderId?.username
            : 'New message';
        showMessageNotification({
          title: senderName,
          body: message.text,
          onClick: () => {
            const targetConv = useChatStore
              .getState()
              .conversations.find((c) => String(c._id) === String(message.conversationId));
            if (targetConv) {
              useChatStore.getState().setCurrentConversation(targetConv);
            }
          },
        });
      }
    }
  };

  const handleNewConversation = (conversation) => {
    if (!conversation?._id) return;
    useChatStore.getState().upsertConversation(conversation);
  };

  const handleConversationDeleted = ({ conversationId } = {}) => {
    if (!conversationId) return;
    useChatStore.getState().removeConversation(conversationId);
  };

  const handleOnlineUsers = ({ userIds } = {}) => {
    useChatStore.getState().setOnlineUsers(userIds || []);
  };

  const handleMessageDelivered = ({ messageId } = {}) => {
    if (!messageId) return;
    useChatStore.getState().updateMessageStatus(messageId, 'delivered');
  };

  const handleMessageRead = ({ messageId } = {}) => {
    if (!messageId) return;
    useChatStore.getState().updateMessageStatus(messageId, 'seen');
  };

  const handleUserOnline = ({ userId, isOnline = true } = {}) => {
    if (!userId) return;
    const currentUserId = useAuthStore.getState().user?._id;
    if (String(userId) !== String(currentUserId)) {
      useChatStore.getState().updateUserOnlineStatus(userId, isOnline);
    }
  };

  const handleUserOffline = ({ userId, isOnline = false } = {}) => {
    if (!userId) return;
    const currentUserId = useAuthStore.getState().user?._id;
    if (String(userId) !== String(currentUserId)) {
      useChatStore.getState().updateUserOnlineStatus(userId, isOnline);
    }
  };

  const handleUserTyping = ({ userId, conversationId } = {}) => {
    if (!userId || !conversationId) return;
    const currentUserId = useAuthStore.getState().user?._id;
    if (String(userId) === String(currentUserId)) return;
    useChatStore.getState().setTypingStatus(conversationId, userId, true);
  };

  const handleUserStopTyping = ({ userId, conversationId } = {}) => {
    if (!userId || !conversationId) return;
    useChatStore.getState().setTypingStatus(conversationId, userId, false);
  };

  const handleConversationRead = ({ conversationId, userId: readerId } = {}) => {
    if (!conversationId) return;
    const currentUserId = useAuthStore.getState().user?._id;
    useChatStore.getState().markConversationAsRead(conversationId, {
      readerId,
      currentUserId,
    });
  };

  const unsubscribeReconnect = onSocketReconnect(() => {
    const chatStore = useChatStore.getState();
    chatStore.fetchConversations();
    if (chatStore.currentConversation?._id) {
      chatStore.fetchMessages(chatStore.currentConversation._id, 1);
    }
  });

  socket.on('receive_message', handleReceiveMessage);
  socket.on('new_conversation', handleNewConversation);
  socket.on('conversation_deleted', handleConversationDeleted);
  socket.on('online_users', handleOnlineUsers);
  socket.on('message_delivered', handleMessageDelivered);
  socket.on('message_read', handleMessageRead);
  socket.on('user_online', handleUserOnline);
  socket.on('user_offline', handleUserOffline);
  socket.on('user_typing', handleUserTyping);
  socket.on('user_stop_typing', handleUserStopTyping);
  socket.on('conversation_read', handleConversationRead);

  socketListenerRegistry.set(socket, {
    count: 1,
    cleanup: () => {
      unsubscribeReconnect();
      socket.off('receive_message', handleReceiveMessage);
      socket.off('new_conversation', handleNewConversation);
      socket.off('conversation_deleted', handleConversationDeleted);
      socket.off('online_users', handleOnlineUsers);
      socket.off('message_delivered', handleMessageDelivered);
      socket.off('message_read', handleMessageRead);
      socket.off('user_online', handleUserOnline);
      socket.off('user_offline', handleUserOffline);
      socket.off('user_typing', handleUserTyping);
      socket.off('user_stop_typing', handleUserStopTyping);
      socket.off('conversation_read', handleConversationRead);
    },
  });

  return () => detachListenersForSocket(socket);
};

const detachListenersForSocket = (socket) => {
  const entry = socketListenerRegistry.get(socket);
  if (!entry) return;

  entry.count -= 1;
  if (entry.count <= 0) {
    entry.cleanup();
    socketListenerRegistry.delete(socket);
  }
};

const emitWithAck = (socket, conversationId, text, tempId) => {
  const chatStore = useChatStore.getState();

  if (!socket || !socket.connected) {
    chatStore.markMessageFailed(tempId, 'Not connected. Please retry.');
    return;
  }

  socket.timeout(10000).emit(
    'send_message',
    { conversationId, text, tempId },
    (err, response) => {
      const store = useChatStore.getState();
      if (err) {
        store.markMessageFailed(tempId, 'Message timed out. Tap retry.');
        return;
      }
      if (!response?.ok) {
        store.markMessageFailed(tempId, response?.error || 'Failed to send message');
        return;
      }
      if (response.message) {
        store.replaceOptimisticMessage(tempId, response.message);
      }
    }
  );
};

export const useSocket = () => {
  const [socket, setSocket] = useState(() => getSocket());

  // Stay reactive when socket is created/destroyed (e.g. logout -> login)
  useEffect(() => {
    setSocket(getSocket());
    return subscribeSocket((nextSocket) => {
      setSocket(nextSocket);
    });
  }, []);

  // Register listeners once per socket instance and remove them on cleanup
  useEffect(() => {
    if (!socket) return;
    return attachListenersForSocket(socket);
  }, [socket]);

  // Send message with optimistic state + server ack/failure handling
  const sendMessage = useCallback(
    (conversationId, text) => {
      const currentUserId = useAuthStore.getState().user?._id;
      const trimmed = typeof text === 'string' ? text.trim() : '';
      if (!conversationId || !trimmed) return;

      const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const optimisticMessage = {
        _id: tempId,
        conversationId,
        senderId: currentUserId,
        text: trimmed,
        status: 'sending',
        createdAt: new Date().toISOString(),
        tempId,
        error: null,
      };

      useChatStore.getState().addMessage(optimisticMessage, {
        tempId,
        currentUserId,
      });

      emitWithAck(getSocket(), conversationId, trimmed, tempId);
    },
    []
  );

  // Retry a failed message
  const retryMessage = useCallback((tempId) => {
    const chatStore = useChatStore.getState();
    const target = chatStore.messages.find(
      (msg) => msg.tempId === tempId || msg._id === tempId
    );
    if (!target || target.status !== 'failed') return;

    const retryTempId = target.tempId || target._id;
    chatStore.markMessageSending(retryTempId);
    emitWithAck(getSocket(), target.conversationId, target.text, retryTempId);
  }, []);

  // Send typing indicator
  const sendTyping = useCallback((conversationId) => {
    const activeSocket = getSocket();
    if (!activeSocket || !activeSocket.connected || !conversationId) return;
    activeSocket.emit('typing', { conversationId });
  }, []);

  // Send stop typing
  const sendStopTyping = useCallback((conversationId) => {
    const activeSocket = getSocket();
    if (!activeSocket || !activeSocket.connected || !conversationId) return;
    activeSocket.emit('stop_typing', { conversationId });
  }, []);

  // Mark message as seen
  const markMessageAsSeen = useCallback((messageId, conversationId) => {
    const activeSocket = getSocket();
    if (!activeSocket || !activeSocket.connected || !messageId || !conversationId) return;
    activeSocket.emit('message_seen', { messageId, conversationId });
  }, []);

  // Mark conversation as read
  const markConversationAsReadSocket = useCallback((conversationId) => {
    const activeSocket = getSocket();
    if (!activeSocket || !activeSocket.connected || !conversationId) return;
    activeSocket.emit('conversation_seen', { conversationId });
  }, []);

  // Join conversation (backwards compatible)
  const joinConversation = useCallback((conversationId) => {
    const activeSocket = getSocket();
    if (!activeSocket || !activeSocket.connected || !conversationId) return;
    activeSocket.emit('join_conversation', conversationId);
  }, []);

  // Leave conversation
  const leaveConversation = useCallback((conversationId) => {
    const activeSocket = getSocket();
    if (!activeSocket || !activeSocket.connected || !conversationId) return;
    activeSocket.emit('leave_conversation', conversationId);
  }, []);

  return {
    socket,
    sendMessage,
    retryMessage,
    sendTyping,
    sendStopTyping,
    markMessageAsSeen,
    markConversationAsReadSocket,
    joinConversation,
    leaveConversation,
  };
};

export default useSocket;
