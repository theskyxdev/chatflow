import { Server } from 'socket.io';
import mongoose from 'mongoose';
import { verifyAccessToken } from '../utils/jwt.js';
import User from '../models/User.js';
import Message from '../models/Message.js';
import Conversation from '../models/Conversation.js';
import { createSocketRateLimiter } from '../middleware/rateLimiter.js';

// Store active socket connections and typing state
const userSockets = new Map(); // userId -> Set of socketIds
const typingUsers = new Map(); // conversationId -> Map<userId, Set<recipientId>>
const socketMessageLimiter = createSocketRateLimiter({ windowMs: 60 * 1000, max: 30 });

const MAX_MESSAGE_LENGTH = 5000;
const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

export const isValidObjectId = (value) =>
  typeof value === 'string' &&
  OBJECT_ID_REGEX.test(value) &&
  mongoose.Types.ObjectId.isValid(value);

export const isUserOnline = (userId) => userSockets.has(String(userId));

export const emitToParticipants = (io, conversation, event, payload, { excludeUserId = null } = {}) => {
  if (!io || !conversation?.participants) return;
  const excludeStr = excludeUserId ? String(excludeUserId) : null;

  for (const participant of conversation.participants) {
    const participantId = String(participant?._id || participant);
    if (excludeStr && participantId === excludeStr) continue;
    io.to(participantId).emit(event, payload);
  }
};

const assertParticipant = async (conversationId, userId) => {
  if (!isValidObjectId(String(conversationId || ''))) {
    return null;
  }

  return Conversation.findOne({
    _id: conversationId,
    participants: userId,
  });
};

const clearTypingForUser = (io, conversationId, userId) => {
  const convId = String(conversationId);
  const convTyping = typingUsers.get(convId);
  if (!convTyping || !convTyping.has(userId)) return;

  const recipients = convTyping.get(userId);
  convTyping.delete(userId);
  if (convTyping.size === 0) {
    typingUsers.delete(convId);
  }

  for (const recipientId of recipients) {
    io.to(recipientId).emit('user_stop_typing', {
      userId,
      conversationId: convId,
    });
  }
};

export const initializeSocket = (server) => {
  const io = new Server(server, {
    cors: {
      origin: process.env.CLIENT_URL || 'http://localhost:5173',
      credentials: true,
    },
  });

  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;

      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      const decoded = verifyAccessToken(token);

      if (!decoded) {
        return next(new Error('Authentication error: Invalid token'));
      }

      const user = await User.findById(decoded.userId);

      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.userId = user._id.toString();
      socket.user = user;
      next();
    } catch (error) {
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.userId;

    // Add socket to user's active connections
    const wasOnline = userSockets.has(userId);
    if (!wasOnline) {
      userSockets.set(userId, new Set());
    }
    userSockets.get(userId).add(socket.id);

    // Join user's personal room (used for all real-time delivery)
    socket.join(userId);

    // Send current online user IDs to the newly connected socket
    socket.emit('online_users', {
      userIds: Array.from(userSockets.keys()),
    });

    // Update DB & notify others only on first active socket
    if (!wasOnline) {
      await User.findByIdAndUpdate(userId, {
        isOnline: true,
        lastSeen: new Date(),
      });

      io.emit('user_online', {
        userId,
        isOnline: true,
      });
    }

    // Backwards-compatible room join (membership checked)
    socket.on('join_conversation', async (conversationId) => {
      try {
        const conversation = await assertParticipant(conversationId, userId);
        if (conversation) {
          socket.join(String(conversationId));
        }
      } catch (error) {
        console.error('Join conversation error:', error);
      }
    });

    // Handle leaving a conversation room (personal room remains joined)
    socket.on('leave_conversation', (conversationId) => {
      if (conversationId) {
        socket.leave(String(conversationId));
        clearTypingForUser(io, conversationId, userId);
      }
    });

    // Handle sending a message with payload validation and ack callback
    socket.on('send_message', async (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};

      try {
        if (!data || typeof data !== 'object') {
          const error = 'Invalid message payload';
          socket.emit('error', { message: error });
          return reply({ ok: false, error });
        }

        if (!socketMessageLimiter.allow(userId)) {
          const error = 'You are sending messages too quickly, please slow down';
          socket.emit('error', { message: error });
          return reply({ ok: false, error });
        }

        const { conversationId, text, tempId } = data;

        if (!isValidObjectId(String(conversationId || ''))) {
          const error = 'Invalid conversation ID';
          socket.emit('error', { message: error });
          return reply({ ok: false, error });
        }

        if (typeof text !== 'string') {
          const error = 'Message text must be a string';
          socket.emit('error', { message: error });
          return reply({ ok: false, error });
        }

        const trimmedText = text.trim();
        if (!trimmedText) {
          const error = 'Message cannot be empty';
          socket.emit('error', { message: error });
          return reply({ ok: false, error });
        }

        if (trimmedText.length > MAX_MESSAGE_LENGTH) {
          const error = `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`;
          socket.emit('error', { message: error });
          return reply({ ok: false, error });
        }

        // Verify user is a participant
        const conversation = await assertParticipant(conversationId, userId);
        if (!conversation) {
          const error = 'Conversation not found';
          socket.emit('error', { message: error });
          return reply({ ok: false, error });
        }

        // Create message
        const message = await Message.create({
          conversationId,
          senderId: userId,
          text: trimmedText,
          status: 'sent',
        });

        // Update conversation metadata
        conversation.lastMessage = message._id;
        conversation.updatedAt = new Date();
        await conversation.save();

        // Mark as delivered if recipient has an active socket
        const recipientId = conversation.participants.find(
          (p) => String(p) !== userId
        );

        const recipientOnline = recipientId && userSockets.has(String(recipientId));
        if (recipientOnline) {
          message.status = 'delivered';
          await message.save();
        }

        // Populate sender info
        await message.populate('senderId', 'name username avatarUrl');
        const messageObj = message.toJSON();

        // Emit to each participant's personal room
        // Sender receives tempId so their optimistic message is replaced;
        // recipient receives no tempId.
        const safeTempId = typeof tempId === 'string' ? tempId : null;
        io.to(userId).emit('receive_message', {
          message: messageObj,
          tempId: safeTempId,
        });

        if (recipientId) {
          io.to(String(recipientId)).emit('receive_message', {
            message: messageObj,
          });
        }

        // Acknowledge sender immediately
        reply({ ok: true, message: messageObj, tempId: safeTempId });

        // Clear typing indicator for sender in this conversation
        clearTypingForUser(io, conversationId, userId);
      } catch (error) {
        console.error('Send message error:', error);
        const message = 'Failed to send message';
        socket.emit('error', { message });
        reply({ ok: false, error: message });
      }
    });

    // Handle typing indicator (emitted to other participant's personal room)
    socket.on('typing', async (data) => {
      try {
        const conversationId = data?.conversationId;
        const conversation = await assertParticipant(conversationId, userId);
        if (!conversation) return;

        const convId = String(conversation._id);
        const recipients = conversation.participants
          .map((p) => String(p))
          .filter((pId) => pId !== userId);

        if (!typingUsers.has(convId)) {
          typingUsers.set(convId, new Map());
        }
        typingUsers.get(convId).set(userId, new Set(recipients));

        for (const recipientId of recipients) {
          io.to(recipientId).emit('user_typing', {
            userId,
            conversationId: convId,
          });
        }
      } catch (error) {
        console.error('Typing error:', error);
      }
    });

    // Handle stop typing
    socket.on('stop_typing', async (data) => {
      try {
        const conversationId = data?.conversationId;
        const conversation = await assertParticipant(conversationId, userId);
        if (!conversation) return;

        const convId = String(conversation._id);
        typingUsers.get(convId)?.delete(userId);
        if (typingUsers.get(convId)?.size === 0) {
          typingUsers.delete(convId);
        }

        emitToParticipants(
          io,
          conversation,
          'user_stop_typing',
          { userId, conversationId: convId },
          { excludeUserId: userId }
        );
      } catch (error) {
        console.error('Stop typing error:', error);
      }
    });

    // Handle single message seen (only other user's message, only participants)
    socket.on('message_seen', async (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};

      try {
        const { messageId, conversationId } = data || {};
        if (!isValidObjectId(String(messageId || '')) || !isValidObjectId(String(conversationId || ''))) {
          return reply({ ok: false, error: 'Invalid ID' });
        }

        const conversation = await assertParticipant(conversationId, userId);
        if (!conversation) {
          return reply({ ok: false, error: 'Not authorized' });
        }

        const message = await Message.findOne({
          _id: messageId,
          conversationId: conversation._id,
        });

        if (!message) {
          return reply({ ok: false, error: 'Message not found' });
        }

        // Reject marking own message as seen
        if (String(message.senderId) === userId) {
          return reply({ ok: false, error: 'Cannot mark own message as seen' });
        }

        const seenAt = new Date();
        let changed = false;

        if (message.status !== 'seen') {
          message.status = 'seen';
          changed = true;
        }

        const alreadySeen = message.seenBy.some(
          (s) => String(s.userId) === userId
        );
        if (!alreadySeen) {
          message.seenBy.push({ userId, seenAt });
          changed = true;
        }

        if (changed) {
          await message.save();
          emitToParticipants(io, conversation, 'message_read', {
            messageId: String(message._id),
            conversationId: String(conversation._id),
            userId,
            seenAt,
          });
        }

        reply({ ok: true });
      } catch (error) {
        console.error('Message seen error:', error);
        reply({ ok: false, error: 'Failed to mark message as seen' });
      }
    });

    // Handle marking all unseen messages from the other user in a conversation as seen
    socket.on('conversation_seen', async (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};

      try {
        const conversationId = data?.conversationId;
        const conversation = await assertParticipant(conversationId, userId);
        if (!conversation) {
          return reply({ ok: false, error: 'Not authorized' });
        }

        const seenAt = new Date();
        const result = await Message.updateMany(
          {
            conversationId: conversation._id,
            senderId: { $ne: userId },
            status: { $ne: 'seen' },
          },
          {
            $set: { status: 'seen' },
            $push: {
              seenBy: { userId, seenAt },
            },
          }
        );

        if (result.modifiedCount > 0) {
          emitToParticipants(io, conversation, 'conversation_read', {
            conversationId: String(conversation._id),
            userId,
            seenAt,
          });
        }

        reply({ ok: true, modifiedCount: result.modifiedCount });
      } catch (error) {
        console.error('Conversation seen error:', error);
        reply({ ok: false, error: 'Failed to mark conversation as seen' });
      }
    });

    // Handle disconnect
    socket.on('disconnect', async () => {
      // Remove socket from user's active connections
      if (userSockets.has(userId)) {
        userSockets.get(userId).delete(socket.id);

        if (userSockets.get(userId).size === 0) {
          userSockets.delete(userId);

          const lastSeen = new Date();
          await User.findByIdAndUpdate(userId, {
            isOnline: false,
            lastSeen,
          });

          io.emit('user_offline', {
            userId,
            isOnline: false,
            lastSeen,
          });
        }
      }

      // Clear typing indicators for this user across conversations
      for (const conversationId of Array.from(typingUsers.keys())) {
        clearTypingForUser(io, conversationId, userId);
      }
    });
  });

  return io;
};

export default initializeSocket;
