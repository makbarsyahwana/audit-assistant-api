export default () => ({
  port: parseInt(process.env.PORT || '8000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  database: {
    url: process.env.DATABASE_URL,
  },

  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },

  jwt: {
    secret: process.env.JWT_SECRET || 'change-me-in-production',
    expiration: parseInt(process.env.JWT_EXPIRATION || '3600', 10),
    refreshExpiration: parseInt(
      process.env.JWT_REFRESH_EXPIRATION || '604800',
      10,
    ),
  },

  ragEngine: {
    url: process.env.RAG_ENGINE_URL || 'http://localhost:8001',
    // Must equal the engine's SERVICE_AUTH_TOKEN (ASI03). Empty = engine auth off.
    serviceToken: process.env.RAG_ENGINE_SERVICE_TOKEN || '',
  },

  // Research agent (engine /agent). In the engine's "subscription" auth mode
  // it runs on the Claude Code sign-in of the engine's machine, which
  // Anthropic's terms allow only for that person: only these emails may use it.
  agent: {
    ownerEmails: (process.env.AGENT_OWNER_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  },

  openai: {
    apiKey: process.env.OPENAI_API_KEY,
  },

  // Model tier routing (🟢 small / 🟡 mid / 🔴 frontier)
  modelTiers: {
    small: {
      modelName: process.env.SMALL_MODEL_NAME || 'gpt-4o-mini',
      baseUrl: process.env.SMALL_MODEL_BASE_URL || '',
      apiKey: process.env.SMALL_MODEL_API_KEY || '',
    },
    mid: {
      modelName: process.env.MID_MODEL_NAME || 'gpt-4o-mini',
      baseUrl: process.env.MID_MODEL_BASE_URL || '',
      apiKey: process.env.MID_MODEL_API_KEY || '',
    },
    frontier: {
      modelName: process.env.FRONTIER_MODEL_NAME || 'gpt-4o-mini',
      baseUrl: process.env.FRONTIER_MODEL_BASE_URL || '',
      apiKey: process.env.FRONTIER_MODEL_API_KEY || '',
    },
  },

  // Phase 3: SSO / OIDC
  oidc: {
    enabled: process.env.OIDC_ENABLED === 'true',
    issuer: process.env.OIDC_ISSUER || '',
    clientId: process.env.OIDC_CLIENT_ID || '',
    clientSecret: process.env.OIDC_CLIENT_SECRET || '',
    callbackUrl:
      process.env.OIDC_CALLBACK_URL ||
      'http://localhost:8000/auth/oidc/callback',
    scope: process.env.OIDC_SCOPE || 'openid profile email',
    rolesClaim: process.env.OIDC_ROLES_CLAIM || 'roles',
    groupsClaim: process.env.OIDC_GROUPS_CLAIM || 'groups',
  },

  // Phase 3: Rate limiting
  throttle: {
    ttl: parseInt(process.env.THROTTLE_TTL || '60', 10),
    limit: parseInt(process.env.THROTTLE_LIMIT || '60', 10),
    loginTtl: parseInt(process.env.THROTTLE_LOGIN_TTL || '60', 10),
    loginLimit: parseInt(process.env.THROTTLE_LOGIN_LIMIT || '5', 10),
  },

  // Phase 3: Secrets management
  secrets: {
    encryptionKey: process.env.SECRETS_ENCRYPTION_KEY || '',
    rotationIntervalDays: parseInt(
      process.env.SECRETS_ROTATION_INTERVAL_DAYS || '90',
      10,
    ),
  },
});
