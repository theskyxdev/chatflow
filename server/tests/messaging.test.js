import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Message from '../src/models/Message.js';
import Conversation from '../src/models/Conversation.js';
import { isValidObjectId, emitToParticipants } from '../src/socket/socketHandler.js';
import { createSocketRateLimiter } from '../src/middleware/rateLimiter.js';
import { escapeRegex } from '../src/utils/regex.js';

describe('Messaging, Validation & Security Helpers', () => {
  it('Message schema has no duplicate senderId index', () => {
    const indexes = Message.schema.indexes();
    const senderIndexes = indexes.filter(
      ([fields]) => Object.keys(fields).length === 1 && fields.senderId === 1
    );
    assert.equal(senderIndexes.length, 1);
  });

  it('Conversation schema enforces exactly 2 participants', async () => {
    const invalid = new Conversation({
      participants: ['507f1f77bcf86cd799439011'],
    });
    await assert.rejects(() => invalid.validate().then(() => invalid.save()), /2 participants/);
  });

  it('isValidObjectId accepts 24-hex strings only', () => {
    assert.equal(isValidObjectId('507f1f77bcf86cd799439011'), true);
    assert.equal(isValidObjectId('123456789012'), false);
    assert.equal(isValidObjectId('not-an-id'), false);
    assert.equal(isValidObjectId(''), false);
    assert.equal(isValidObjectId(null), false);
    assert.equal(isValidObjectId({}), false);
  });

  it('emitToParticipants routes to personal user rooms and respects excludeUserId', () => {
    const calls = [];
    const mockIo = {
      to(room) {
        return {
          emit(event, payload) {
            calls.push({ room, event, payload });
          },
        };
      },
    };
    const conversation = {
      participants: [{ _id: 'user-1' }, 'user-2'],
    };

    emitToParticipants(mockIo, conversation, 'receive_message', { message: { text: 'hi' } });
    assert.deepEqual(
      calls.map((c) => c.room),
      ['user-1', 'user-2']
    );

    calls.length = 0;
    emitToParticipants(mockIo, conversation, 'user_typing', { conversationId: 'c1' }, { excludeUserId: 'user-1' });
    assert.deepEqual(
      calls.map((c) => c.room),
      ['user-2']
    );
  });

  it('createSocketRateLimiter limits per user independently', () => {
    const limiter = createSocketRateLimiter({ windowMs: 5000, max: 3 });
    assert.equal(limiter.allow('alice'), true);
    assert.equal(limiter.allow('alice'), true);
    assert.equal(limiter.allow('alice'), true);
    assert.equal(limiter.allow('alice'), false);
    assert.equal(limiter.allow('bob'), true);
    limiter.clear('alice');
    assert.equal(limiter.allow('alice'), true);
  });

  it('escapeRegex prevents regex injection in user search input', () => {
    const dangerous = 'alice.*(test)+$?';
    const re = new RegExp(escapeRegex(dangerous), 'i');
    assert.equal(re.test('alice.*(test)+$?'), true);
    assert.equal(re.test('aliceXXXXtest'), false);
  });
});
