const REQUIRED_ENV_VARS = [
  'MONGODB_URI',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'RESET_PASSWORD_SECRET',
  'CLIENT_URL',
];

const hasValue = (name) => Boolean(process.env[name] && String(process.env[name]).trim() !== '');

export const isCloudinaryConfigured = () =>
  hasValue('CLOUDINARY_CLOUD_NAME') &&
  hasValue('CLOUDINARY_API_KEY') &&
  hasValue('CLOUDINARY_API_SECRET');

export const isEmailConfigured = () =>
  hasValue('EMAIL_USER') && hasValue('EMAIL_PASS');

export const isGoogleOAuthConfigured = () =>
  hasValue('GOOGLE_CLIENT_ID') &&
  hasValue('GOOGLE_CLIENT_SECRET') &&
  hasValue('GOOGLE_CALLBACK_URL');

export const isGitHubOAuthConfigured = () =>
  hasValue('GITHUB_CLIENT_ID') &&
  hasValue('GITHUB_CLIENT_SECRET') &&
  hasValue('GITHUB_CALLBACK_URL');

const OPTIONAL_GROUPS = [
  {
    label: 'Cloudinary (avatar uploads)',
    vars: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
    check: isCloudinaryConfigured,
  },
  {
    label: 'Email (welcome & password reset emails)',
    vars: ['EMAIL_USER', 'EMAIL_PASS'],
    check: isEmailConfigured,
  },
  {
    label: 'Google OAuth',
    vars: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL'],
    check: isGoogleOAuthConfigured,
  },
  {
    label: 'GitHub OAuth',
    vars: ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_CALLBACK_URL'],
    check: isGitHubOAuthConfigured,
  },
];

export const validateEnv = ({ exitOnError = true } = {}) => {
  const missing = REQUIRED_ENV_VARS.filter((name) => !hasValue(name));

  if (missing.length > 0) {
    const message = [
      'Startup failed: missing required environment variable(s):',
      ...missing.map((name) => `  - ${name}`),
      'Check server/.env or your hosting environment configuration (see server/.env.example).',
    ].join('\n');

    console.error(message);

    if (exitOnError) {
      process.exit(1);
    }

    const error = new Error(message);
    error.missing = missing;
    throw error;
  }

  for (const group of OPTIONAL_GROUPS) {
    const present = group.vars.filter(hasValue);
    if (present.length === 0) {
      console.warn(`[env] Optional ${group.label} not configured — feature disabled.`);
    } else if (present.length < group.vars.length) {
      const missingInGroup = group.vars.filter((name) => !hasValue(name));
      console.warn(
        `[env] Optional ${group.label} is partially configured (missing: ${missingInGroup.join(', ')}) — feature disabled.`
      );
    }
  }

  return {
    valid: true,
    optional: {
      cloudinary: isCloudinaryConfigured(),
      email: isEmailConfigured(),
      googleOAuth: isGoogleOAuthConfigured(),
      githubOAuth: isGitHubOAuthConfigured(),
    },
  };
};

export { REQUIRED_ENV_VARS };
