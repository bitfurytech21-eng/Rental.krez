import 'dotenv/config';
import { betterAuth } from 'better-auth';
import { Pool } from 'pg';
import { postgresAdapter } from 'better-auth/adapters/postgres';
import { isNeonConfigured, getNeonPool } from './neonDatabase';

let authInstance: ReturnType<typeof betterAuth> | null = null;
let authPool: Pool | null = null;

/**
 * Better Auth owns customer identity and sessions. Application roles are server-managed;
 * public registration can only create investor accounts.
 */
export function getBetterAuth() {
  if (!isNeonConfigured()) throw new Error('NEON_DATABASE_NOT_CONFIGURED');
  if (!process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error('BETTER_AUTH_SECRET_MISSING_OR_TOO_SHORT');
  }
  if (!authInstance) {
    authPool = getNeonPool();
    authInstance = betterAuth({
      appName: 'Kretz',
      baseURL: process.env.BETTER_AUTH_URL || process.env.PUBLIC_APP_URL || 'http://localhost:3000',
      secret: process.env.BETTER_AUTH_SECRET,
      database: postgresAdapter(authPool, { provider: 'pg' }),
      emailAndPassword: {
        enabled: true,
        requireEmailVerification: true,
        minPasswordLength: 8,
        maxPasswordLength: 128,
        revokeSessionsOnPasswordReset: true,
      },
      emailVerification: {
        sendOnSignUp: true,
        autoSignInAfterVerification: true,
        expiresIn: 60 * 60 * 24,
        sendVerificationEmail: async ({ user, url }) => {
          const { sendEmail } = await import('./emailService');
          await sendEmail({
            templateId: 'welcome',
            recipient: user.email,
            subjectOverride: 'Verify your email address — Kretz',
            bypassAutomationCheck: true,
            data: {
              user_name: user.name || 'Investor',
              user_email: user.email,
              action_url: url,
            },
          });
        },
      },
      user: {
        additionalFields: {
          role: { type: 'string', required: false, defaultValue: 'investor', input: false },
          accountType: { type: 'string', required: false, defaultValue: 'individual_investor', input: true },
        },
      },
      advanced: {
        database: { generateId: 'uuid' },
        cookiePrefix: 'kretz',
        useSecureCookies: process.env.NODE_ENV === 'production',
      },
      trustedOrigins: (process.env.ALLOWED_ORIGINS || '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    });
  }
  return authInstance;
}
