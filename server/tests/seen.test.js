import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validationResult } from 'express-validator';
import { conversationIdValidator } from '../src/middleware/validators.js';
import { markMessageAsSeen } from '../src/controllers/messageController.js';
import Message from '../src/models/Message.js';
import Conversation from '../src/models/Conversation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '..');

const runValidators = async (validators, req) => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
  };

  for (const middleware of validators) {
    let nextCalled = false;
    await new Promise((resolve) => {
      const done = () => {
        nextCalled = true;
        resolve();
      };
      const maybePromise = middleware(req, res, done);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(() => {
          if (!nextCalled) resolve();
        });
      } else if (res.body !== null) {
        resolve();
      }
    });
    if (res.body !== null) break;
  }

  return res;
};

describe('Seen Status & Route Validators', () => {
  it('conversationIdValidator accepts valid Mongo ID and rejects invalid ones', async () => {
    const validReq = { params: { conversationId: '507f1f77bcf86cd799439011' } };
    const validRes = await runValidators(conversationIdValidator, validReq);
    assert.equal(validRes.statusCode, 200);
    assert.equal(validationResult(validReq).isEmpty(), true);

    const invalidReq = { params: { conversationId: 'bad-id' } };
    const invalidRes = await runValidators(conversationIdValidator, invalidReq);
    assert.equal(invalidRes.statusCode, 400);
    assert.equal(invalidRes.body.errors[0].field, 'conversationId');
  });

  it('PUT /messages/conversation/:conversationId/seen uses conversationIdValidator', () => {
    const routeSrc = fs.readFileSync(path.join(serverRoot, 'src/routes/messageRoutes.js'), 'utf8');
    assert.ok(
      routeSrc.includes("router.put('/conversation/:conversationId/seen', conversationIdValidator, markConversationAsSeen)")
    );
  });

  it('markMessageAsSeen rejects marking own message and non-participants', async () => {
    const origFindMsg = Message.findById;
    const origFindConv = Conversation.findOne;

    try {
      // Own message case
      Message.findById = async () => ({
        _id: '507f1f77bcf86cd799439099',
        conversationId: '507f1f77bcf86cd799439011',
        senderId: '507f1f77bcf86cd799439001',
        status: 'sent',
        seenBy: [],
      });
      const ownRes = {
        statusCode: 200,
        body: null,
        status(c) {
          this.statusCode = c;
          return this;
        },
        json(d) {
          this.body = d;
          return this;
        },
      };
      await markMessageAsSeen(
        { params: { id: '507f1f77bcf86cd799439099' }, userId: '507f1f77bcf86cd799439001', app: { get: () => null } },
        ownRes
      );
      assert.equal(ownRes.statusCode, 400);

      // Non-participant case
      Message.findById = async () => ({
        _id: '507f1f77bcf86cd799439099',
        conversationId: '507f1f77bcf86cd799439011',
        senderId: '507f1f77bcf86cd799439002',
        status: 'sent',
        seenBy: [],
      });
      Conversation.findOne = async () => null;
      const nonMemberRes = {
        statusCode: 200,
        body: null,
        status(c) {
          this.statusCode = c;
          return this;
        },
        json(d) {
          this.body = d;
          return this;
        },
      };
      await markMessageAsSeen(
        { params: { id: '507f1f77bcf86cd799439099' }, userId: '507f1f77bcf86cd799439003', app: { get: () => null } },
        nonMemberRes
      );
      assert.equal(nonMemberRes.statusCode, 403);
    } finally {
      Message.findById = origFindMsg;
      Conversation.findOne = origFindConv;
    }
  });

  it('socketHandler enforces membership and rejects own message on seen events', () => {
    const src = fs.readFileSync(path.join(serverRoot, 'src/socket/socketHandler.js'), 'utf8');
    const seenIdx = src.indexOf("socket.on('message_seen'");
    const seenBlock = src.slice(seenIdx, seenIdx + 1800);
    assert.ok(seenBlock.includes('assertParticipant('));
    assert.ok(seenBlock.includes('Cannot mark own message as seen'));

    const convSeenIdx = src.indexOf("socket.on('conversation_seen'");
    const convSeenBlock = src.slice(convSeenIdx, convSeenIdx + 1200);
    assert.ok(convSeenBlock.includes('assertParticipant('));
    assert.ok(convSeenBlock.includes('senderId: { $ne: userId }'));
  });
});
