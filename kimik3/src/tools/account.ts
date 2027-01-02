import { z } from 'zod';
import { defineTool } from './define-tool.js';

const GET_ACCOUNT_INFO = '/org.couchers.api.account.Account/GetAccountInfo' as const;

export const getAccountInfoTool = defineTool({
  name: 'couchers_get_account_info',
  title: 'Get account metadata',
  description:
    'Returns account metadata for the authenticated member: username, timezone, ' +
    'verification and profile-completion flags. Email and phone are redacted ' +
    'unless include_contact=true.',
  toolset: 'profiles',
  methods: [GET_ACCOUNT_INFO],
  input: z.object({
    include_contact: z
      .boolean()
      .default(false)
      .describe('Include email address and phone number (off by default for privacy)'),
  }),
  output: z.object({
    account: z.object({
      username: z.string(),
      timezone: z.string(),
      profile_complete: z.boolean(),
      my_home_complete: z.boolean(),
      has_strong_verification: z.boolean(),
      phone_verified: z.boolean(),
      do_not_email: z.boolean(),
      ui_language: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
    }),
  }),
  async handler(input, ctx) {
    const res = await ctx.rpc.call(GET_ACCOUNT_INFO, {});
    return {
      data: {
        account: {
          username: res.username,
          timezone: res.timezone,
          profile_complete: res.profileComplete,
          my_home_complete: res.myHomeComplete,
          has_strong_verification: res.hasStrongVerification,
          phone_verified: res.phoneVerified,
          do_not_email: res.doNotEmail,
          ...(res.uiLanguagePreference ? { ui_language: res.uiLanguagePreference } : {}),
          ...(input.include_contact && res.email ? { email: res.email } : {}),
          ...(input.include_contact && res.displayPhone ? { phone: res.displayPhone } : {}),
        },
      },
    };
  },
});
