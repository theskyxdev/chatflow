import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import User, { MAX_REFRESH_TOKENS, REFRESH_TOKEN_TTL_MS } from '../src/models/User.js';
import { validateEnv, REQUIRED_ENV_VARS } from '../src/config/env.js';
import { normalizeEmailAddress, normalizeIdentifier } from '../src/utils/emailNormalize.js';
import {
  generateAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  generatePasswordResetToken,
  verifyPasswordResetToken,
} from '../src/utils/jwt.js';
import { oauthSuccess, exchangeOAuthCode, getAuthProviders } from '../src/controllers/authController.js';
import { getUserById } from '../src/controllers/userController.js';

const createMockRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    redirectUrl: null,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
    redirect(url) {
      res.redirectUrl = url;
      return res;
    },
  };
  return res;
};

describe('Auth & Startup', () => {
  let savedEnv;

  beforeEach(() => {
    savedEnv = { ...process.env };
    process.env.MONGODB_URI = 'mongodb://localhost:27017/chatflow_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-value-at-least-32-chars';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-value-at-least-32-chars';
    process.env.RESET_PASSWORD_SECRET = 'test-reset-secret-value-at-least-32-chars';
    process.env.CLIENT_URL = 'http://localhost:5173';
  });

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
  });

  it('validateEnv throws listing every missing required variable', () => {
    for (const k of REQUIRED_ENV_VARS) delete process.env[k];
    assert.throws(
      () => validateEnv({ exitOnError: false }),
      (err) => {
        assert.deepEqual(err.missing, REQUIRED_ENV_VARS);
        return true;
      }
    );
  });

  it('validateEnv passes when required vars are set even without optional vars', () => {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.EMAIL_USER;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GITHUB_CLIENT_ID;

    const result = validateEnv({ exitOnError: false });
    assert.equal(result.valid, true);
    assert.equal(result.optional.cloudinary, false);
    assert.equal(result.optional.email, false);
  });

  it('User schema has no TTL index and no duplicate email/username indexes', () => {
    const indexes = User.schema.indexes();
    for (const [fields, options] of indexes) {
      assert.equal(
        options?.expireAfterSeconds,
        undefined,
        `Unexpected TTL index on ${JSON.stringify(fields)}`
      );
    }
    assert.equal(
      User.schema.path('refreshTokens').schema.path('createdAt').options.expires,
      undefined
    );
    assert.equal(
      indexes.filter(([fields]) => Object.keys(fields).length === 1 && fields.email === 1).length,
      1
    );
    assert.equal(
      indexes.filter(([fields]) => Object.keys(fields).length === 1 && fields.username === 1).length,
      1
    );
  });

  it('pruneRefreshTokens and addRefreshToken remove expired tokens and cap count', () => {
    const now = Date.now();
    const user = new User({
      name: 'Alice Example',
      username: 'alice_test',
      email: 'alice@example.com',
      passwordHash: 'Password123',
      refreshTokens: [
        { token: 'expired', createdAt: new Date(now - REFRESH_TOKEN_TTL_MS - 1000) },
        { token: 'bad_date', createdAt: new Date('invalid') },
        { token: 't1', createdAt: new Date(now - 5000) },
        { token: 't2', createdAt: new Date(now - 4000) },
        { token: 't3', createdAt: new Date(now - 3000) },
        { token: 't4', createdAt: new Date(now - 2000) },
        { token: 't5', createdAt: new Date(now - 1000) },
        { token: 't6', createdAt: new Date(now - 500) },
      ],
    });

    assert.equal(user.pruneRefreshTokens(), true);
    assert.equal(user.refreshTokens.length, MAX_REFRESH_TOKENS);
    assert.deepEqual(
      user.refreshTokens.map((entry) => entry.token),
      ['t2', 't3', 't4', 't5', 't6']
    );

    user.addRefreshToken('t7');
    assert.deepEqual(
      user.refreshTokens.map((entry) => entry.token),
      ['t3', 't4', 't5', 't6', 't7']
    );
  });

  it('normalizes Gmail dots and plus aliases identically across email helpers', () => {
    assert.equal(normalizeEmailAddress('Alice.Smith+work@Gmail.com'), 'alicesmith@gmail.com');
    assert.equal(normalizeEmailAddress('Bob.J@googlemail.com'), 'bobj@gmail.com');
    assert.equal(normalizeEmailAddress('User.Name@Outlook.com'), 'user.name@outlook.com');
    assert.equal(normalizeIdentifier(' Alice.Smith+work@Gmail.com '), 'alicesmith@gmail.com');
    assert.equal(normalizeIdentifier(' Alice_User '), 'alice_user');
  });

  it('signs and verifies access, refresh, and password-reset JWTs', () => {
    const access = generateAccessToken('507f1f77bcf86cd799439011');
    const refresh = generateRefreshToken('507f1f77bcf86cd799439011');
    const reset = generatePasswordResetToken('507f1f77bcf86cd799439011');

    assert.equal(verifyAccessToken(access)?.userId, '507f1f77bcf86cd799439011');
    assert.equal(verifyRefreshToken(refresh)?.userId, '507f1f77bcf86cd799439011');
    assert.equal(verifyPasswordResetToken(reset)?.userId, '507f1f77bcf86cd799439011');
    assert.equal(verifyAccessToken(refresh), null);
    assert.equal(verifyPasswordResetToken(access), null);
  });

  it('oauthSuccess redirects with a one-time code (never tokens) and blocks replay', async () => {
    const fakeUser = new User({
      name: 'OAuth User',
      username: 'oauth_user',
      email: 'oauth@example.com',
      oauthProviders: [{ provider: 'google', providerId: 'g-123' }],
    });
    fakeUser.save = async () => fakeUser;

    const redirectRes = createMockRes();
    await oauthSuccess({ user: fakeUser }, redirectRes);

    assert.ok(redirectRes.redirectUrl, 'Expected redirect URL');
    const parsed = new URL(redirectRes.redirectUrl);
    assert.equal(parsed.pathname, '/auth/callback');
    assert.equal(parsed.searchParams.has('accessToken'), false);
    assert.equal(parsed.searchParams.has('refreshToken'), false);

    const code = parsed.searchParams.get('code');
    assert.ok(code && code.length >= 32, 'Expected random one-time code');

    // First exchange succeeds
    const exchangeRes1 = createMockRes();
    exchangeOAuthCode({ body: { code } }, exchangeRes1);
    assert.equal(exchangeRes1.statusCode, 200);
    assert.ok(exchangeRes1.body.accessToken);
    assert.ok(exchangeRes1.body.refreshToken);
    assert.equal(exchangeRes1.body.user.email, 'oauth@example.com');

    // Replay must fail
    const exchangeRes2 = createMockRes();
    exchangeOAuthCode({ body: { code } }, exchangeRes2);
    assert.equal(exchangeRes2.statusCode, 400);
  });

  it('getAuthProviders reflects configured OAuth providers', () => {
    delete process.env.GOOGLE_CLIENT_ID;
    process.env.GITHUB_CLIENT_ID = 'id';
    process.env.GITHUB_CLIENT_SECRET = 'secret';
    process.env.GITHUB_CALLBACK_URL = 'http://localhost:5000/api/auth/github/callback';

    const res = createMockRes();
    getAuthProviders({}, res);
    assert.deepEqual(res.body, { google: false, github: true });
  });

  it('GET /users/:id uses public projection for other users and hides OAuth providerId', async () => {
    const origFindById = User.findById;
    const projections = [];
    User.findById = () => ({
      select(proj) {
        projections.push(proj);
        return Promise.resolve({ _id: 'other', username: 'bob' });
      },
    });

    try {
      const otherRes = createMockRes();
      await getUserById({ params: { id: '507f1f77bcf86cd799439022' }, userId: '507f1f77bcf86cd799439011' }, otherRes);
      assert.equal(projections[0], 'name username avatarUrl bio isOnline lastSeen createdAt');

      const selfRes = createMockRes();
      await getUserById({ params: { id: '507f1f77bcf86cd799439011' }, userId: '507f1f77bcf86cd799439011' }, selfRes);
      assert.ok(projections[1].includes('-oauthProviders.providerId'));
    } finally {
      User.findById = origFindById;
    }
  });
});
